"""
SL Academy Platform - Authentication Middleware
Validates sessions on protected routes and handles automatic refresh
"""

import asyncio
import base64
import json
import logging
import os
import time
from datetime import datetime, timedelta
from typing import Optional
from uuid import uuid4

import httpx
from fastapi import HTTPException, Request, Response, status
import jwt as jose_jwt
from starlette.middleware.base import BaseHTTPMiddleware

from core.cache import get_sync_redis_client
from core.config import settings
from core.database import Database
from core.secrets import JWT_SECRET_RESOLVED
from core.monitoring import metrics, security_dependency_unavailable_alert
from middleware.error_handler import normalize_error_code
from utils.csrf import CSRFDependencyUnavailable, validate_mutation_source
from utils.session import (
    SessionDependencyUnavailable,
    get_session_access_token,
    get_session_refresh_token,
    session_manager,
)

logger = logging.getLogger(__name__)


def _jwt_expires_soon(token: str, leeway_seconds: int = 60) -> bool:
    """Return whether a JWT is invalid or expires inside the safety window."""
    try:
        payload_segment = token.split(".")[1]
        payload_segment += "=" * (-len(payload_segment) % 4)
        payload = json.loads(base64.urlsafe_b64decode(payload_segment))
        return int(payload["exp"]) <= int(time.time()) + leeway_seconds
    except (IndexError, KeyError, TypeError, ValueError, json.JSONDecodeError):
        return True


# ─────────────────────────────────────────────────────────────────────────────
# Module-level DI helpers (Sprint 002)
# ─────────────────────────────────────────────────────────────────────────────


def _decode_jwt_local_result(token: str, secret: str) -> tuple[Optional[dict], str]:
    """Decode a Supabase JWT with one strict, local validation path."""
    if not token or not secret or not settings.supabase_jwt_issuer:
        logger.debug(
            "jwt_local rejected: missing configuration",
            extra={"phase": "jwt_local", "error_code": "AUTH_JWT_CONFIG_INVALID"},
        )
        return None, "AUTH_JWT_CONFIG_INVALID"
    if settings.supabase_jwt_audience != "authenticated":
        logger.debug(
            "jwt_local rejected: unsupported audience configuration",
            extra={"phase": "jwt_local", "error_code": "AUTH_JWT_CONFIG_INVALID"},
        )
        return None, "AUTH_JWT_CONFIG_INVALID"

    try:
        header = jose_jwt.get_unverified_header(token)
        if header.get("alg") != "HS256":
            raise ValueError("unsupported algorithm")
        payload = jose_jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            audience="authenticated",
            issuer=settings.supabase_jwt_issuer,
            leeway=settings.jwt_clock_skew_seconds,
            options={
                "require": ["exp", "iat", "sub", "aud", "iss"],
                "verify_signature": True,
                "verify_exp": True,
                "verify_iat": True,
                "verify_nbf": True,
            },
        )
        audience = payload.get("aud")
        if isinstance(audience, list):
            if "authenticated" not in audience:
                raise ValueError("authenticated audience missing")
        elif audience != "authenticated":
            raise ValueError("authenticated audience missing")
        now = time.time()
        if float(payload["iat"]) > now + settings.jwt_clock_skew_seconds:
            raise ValueError("iat is in the future")
        if (
            "nbf" in payload
            and float(payload["nbf"]) > now + settings.jwt_clock_skew_seconds
        ):
            raise ValueError("nbf is in the future")
        logger.debug("jwt_local decode success", extra={"phase": "jwt_local"})
        return payload, ""
    except Exception as exc:
        error_code = "AUTH_JWT_INVALID"
        if isinstance(exc, jose_jwt.ExpiredSignatureError):
            error_code = "AUTH_JWT_EXPIRED"
        elif isinstance(exc, jose_jwt.MissingRequiredClaimError):
            error_code = "AUTH_JWT_CLAIMS_INVALID"
        elif isinstance(
            exc,
            (
                jose_jwt.InvalidIssuerError,
                jose_jwt.InvalidAudienceError,
                jose_jwt.ImmatureSignatureError,
                jose_jwt.InvalidIssuedAtError,
            ),
        ):
            error_code = "AUTH_JWT_CLAIMS_INVALID"
        logger.debug(
            "jwt_local decode rejected",
            extra={
                "phase": "jwt_local",
                "error_code": error_code,
                "error_type": type(exc).__name__,
            },
        )
        if error_code == "AUTH_JWT_CLAIMS_INVALID":
            metrics.increment("jwt_claim_rejected")
        return None, error_code


def _decode_jwt_local(token: str, secret: str) -> Optional[dict]:
    """Compatibility wrapper returning only the decoded payload."""
    payload, _error_code = _decode_jwt_local_result(token, secret)
    return payload


def _fetch_remote_user(
    token: str,
    url: str,
    anon_key: str,
    http_client: httpx.Client,
) -> Optional[dict]:
    """Fetch the authenticated user from the Supabase remote auth endpoint.

    Uses the injected ``http_client`` (``httpx.Client``) — never ``urllib``.
    Measures round-trip latency via ``time.perf_counter()``.
    Never logs the token, email or user_id. Never propagates exceptions.

    Args:
        token: Bearer JWT token.
        url: Supabase project base URL (e.g. ``https://xyz.supabase.co``).
        anon_key: Supabase anon/public key for the ``apikey`` header.
        http_client: Injected ``httpx.Client`` instance.

    Returns:
        ``{'id': str, 'email': str}`` on success (status 200, non-empty id),
        ``None`` on any failure.
    """
    try:
        t0 = time.perf_counter()
        response = http_client.get(
            f"{url}/auth/v1/user",
            headers={
                "Authorization": f"Bearer {token}",
                "apikey": anon_key,
            },
        )
        duration_ms = (time.perf_counter() - t0) * 1000

        if response.status_code != 200:
            logger.debug(
                "remote_supabase fetch: non-200 response",
                extra={
                    "phase": "remote_supabase",
                    "status_code": response.status_code,
                },
            )
            return None

        data = response.json()
        user_id_val = data.get("id") or None
        if not user_id_val:
            logger.debug(
                "remote_supabase fetch: empty id in response",
                extra={"phase": "remote_supabase"},
            )
            return None

        logger.debug(
            "remote_supabase fetch success",
            extra={
                "phase": "remote_supabase",
                "duration_ms": round(duration_ms, 2),
            },
        )
        return {"id": str(user_id_val), "email": str(data.get("email") or "")}

    except Exception as e:
        logger.debug(
            "remote_supabase fetch error",
            extra={"phase": "remote_supabase", "error_type": type(e).__name__},
        )
        return None


def _resolve_profile(
    user_id: str,
    user_email: str,
    token: str,
    redis_client,
    db_client,
) -> Optional[dict]:
    """Resolve a user profile dict from Redis cache or DB.

    Dependency-injected: ``redis_client`` and ``db_client`` are always
    received as parameters — this function **never** creates a Redis client
    internally.

    Cache strategy:
      - Cache hit  → return immediately, no DB query.
      - Cache miss → query DB, then write result to cache (TTL 900 s).
      - ``redis_client=None`` → skip cache, query DB directly (graceful degradation).

    Privacy: WARNING-level logs use ``uid_ref = user_id[:8] + '…'``,
    never the full ``user_id``.  ``str(e)`` is **never** logged.
    Never propagates exceptions.

    Args:
        user_id: Authenticated user UUID.
        user_email: User email address.
        token: JWT used to authenticate postgrest RLS calls.
        redis_client: Synchronous Redis client, or ``None`` to skip cache.
        db_client: Supabase DB client exposing ``.postgrest.auth()``.

    Returns:
        Dict with keys ``user_id``, ``email``, ``hospital_id`` (str), ``role``,
        ``created_at``, ``last_activity``, or ``None`` on failure.
    """
    try:
        uid_ref = (user_id[:8] + "…") if user_id else "None"
        cache_key = f"user_profile:{user_id}"

        # ── Redis cache read ───────────────────────────────────────────────
        if redis_client is not None:
            try:
                raw = redis_client.get(cache_key)
                if raw:
                    cached = json.loads(raw)
                    now = datetime.utcnow().isoformat()
                    logger.debug(
                        "profile cache hit",
                        extra={"phase": "redis_cache"},
                    )
                    return {
                        "user_id": user_id,
                        "email": user_email,
                        "hospital_id": str(cached["hospital_id"]),
                        "role": cached["role"],
                        "created_at": now,
                        "last_activity": now,
                    }
            except Exception as _ce:
                logger.debug(
                    "redis cache read skipped",
                    extra={
                        "phase": "redis_cache",
                        "error_type": type(_ce).__name__,
                    },
                )

        # ── DB profile lookup ──────────────────────────────────────────────
        try:
            db_client.postgrest.auth(token)
            profile_response = (
                db_client.table("profiles")
                .select("id, hospital_id, role")
                .eq("id", user_id)
                .is_("deleted_at", "null")
                .single()
                .execute()
            )
            if not profile_response.data:
                logger.warning(
                    f"no profile found for uid_ref={uid_ref}",
                    extra={"phase": "profile_lookup"},
                )
                return None
            profile = profile_response.data
        except Exception as _de:
            logger.warning(
                f"profile lookup failed uid_ref={uid_ref}: {type(_de).__name__}",
                extra={"phase": "profile_lookup"},
            )
            return None

        logger.debug(
            "profile fetched from db",
            extra={"phase": "profile_lookup"},
        )

        # ── Redis cache write (TTL 900 s) ──────────────────────────────────
        if redis_client is not None:
            try:
                redis_client.setex(
                    cache_key,
                    900,
                    json.dumps(
                        {
                            "hospital_id": str(profile["hospital_id"]),
                            "role": profile["role"],
                        }
                    ),
                )
            except Exception as _we:
                logger.debug(
                    "redis cache write skipped",
                    extra={
                        "phase": "redis_cache",
                        "error_type": type(_we).__name__,
                    },
                )

        now = datetime.utcnow().isoformat()
        return {
            "user_id": user_id,
            "email": user_email,
            "hospital_id": str(profile["hospital_id"]),
            "role": profile["role"],
            "created_at": now,
            "last_activity": now,
        }

    except Exception as _ue:
        logger.debug(
            f"resolve_profile unexpected error: {type(_ue).__name__}",
            extra={"phase": "profile_lookup"},
        )
        return None


# ─────────────────────────────────────────────────────────────────────────────
# Middleware
# ─────────────────────────────────────────────────────────────────────────────


class SessionValidationMiddleware(BaseHTTPMiddleware):
    """
    Middleware to validate session on protected routes
    Automatically refreshes session on activity
    """

    # Routes that don't require authentication
    PUBLIC_ROUTES = [
        "/",
        "/health",
        "/ping",
        "/docs",
        "/openapi.json",
        "/api/healthz/worker",
        "/api/auth/login",
        "/api/auth/login/medico",
        "/api/auth/login/gestor",
    ]

    # Routes that start with these prefixes are public
    PUBLIC_PREFIXES = [
        "/docs",
        "/redoc",
        "/openapi",
        "/api/youtube",  # YouTube metadata endpoints (public)
    ]

    def __init__(self, app) -> None:
        super().__init__(app)
        self._http_client = httpx.Client(timeout=5.0)
        self._session_refresh_locks: dict[str, asyncio.Lock] = {}

    async def _ensure_session_access_token(
        self,
        session: dict,
    ) -> tuple[Optional[dict], bool]:
        """Refresh an expiring cookie-session JWT before route dependencies run."""
        access_token = get_session_access_token(session)
        # A healthy access token is the dominant case, and it alone decides the
        # outcome. Reading the refresh key first would add a Redis round-trip to
        # every authenticated request just to discard it here.
        if access_token and not _jwt_expires_soon(access_token):
            return session, False
        refresh_token = get_session_refresh_token(session)
        if not access_token and not refresh_token:
            return session, False
        if not refresh_token:
            return None, False

        user_id = str(session.get("user_id") or "")
        lock = self._session_refresh_locks.setdefault(user_id, asyncio.Lock())
        async with lock:
            latest_access_token = get_session_access_token(session)
            if latest_access_token and not _jwt_expires_soon(latest_access_token):
                return session, False

            latest_refresh_token = get_session_refresh_token(session)
            if not latest_refresh_token:
                return None, False

            refresh_url = (
                f"{settings.supabase_url}/auth/v1/token?grant_type=refresh_token"
            )
            try:
                async with httpx.AsyncClient(timeout=8.0) as client:
                    refresh_response = await client.post(
                        refresh_url,
                        headers={
                            "Content-Type": "application/json",
                            "apikey": settings.supabase_anon_key,
                        },
                        json={"refresh_token": latest_refresh_token},
                    )
                if refresh_response.status_code >= 500:
                    logger.warning(
                        "Supabase session refresh dependency unavailable.",
                        extra={"status_code": refresh_response.status_code},
                    )
                    raise SessionDependencyUnavailable(
                        "Session token refresh unavailable"
                    )
                if refresh_response.status_code >= 400:
                    logger.warning(
                        "Supabase session refresh rejected.",
                        extra={"status_code": refresh_response.status_code},
                    )
                    return None, False
                auth_data = refresh_response.json()
            except httpx.HTTPError as exc:
                logger.warning(
                    "Supabase session refresh failed.",
                    extra={"error_type": type(exc).__name__},
                )
                raise SessionDependencyUnavailable(
                    "Session token refresh unavailable"
                ) from exc
            except ValueError as exc:
                logger.warning(
                    "Supabase session refresh returned an invalid response.",
                    extra={"error_type": type(exc).__name__},
                )
                raise SessionDependencyUnavailable(
                    "Session token refresh unavailable"
                ) from exc

            if not isinstance(auth_data, dict):
                raise SessionDependencyUnavailable(
                    "Session token refresh returned invalid data"
                )

            new_access_token = str(auth_data.get("access_token") or "")
            new_refresh_token = str(
                auth_data.get("refresh_token") or latest_refresh_token
            )
            if not new_access_token:
                raise SessionDependencyUnavailable(
                    "Session token refresh returned no access token"
                )

            session_manager.update_auth_tokens(
                session,
                new_access_token,
                new_refresh_token,
            )
            return session, True

    def _cors_error(self, request: Request, status_code: int, detail) -> Response:
        """Return an error response with CORS headers so the browser can read it."""
        origin = request.headers.get("origin", "")
        headers = {"content-type": "application/json"}
        if origin and origin in settings.cors_origins_list:
            headers["access-control-allow-origin"] = origin
            headers["access-control-allow-credentials"] = "true"
        if status_code == status.HTTP_503_SERVICE_UNAVAILABLE:
            headers["Retry-After"] = str(
                settings.rate_limit_unavailable_retry_after_seconds
            )
        request_id = getattr(request.state, "request_id", None) or str(uuid4())
        code = normalize_error_code(status_code, detail)
        messages = {
            status.HTTP_401_UNAUTHORIZED: "Authentication is required",
            status.HTTP_403_FORBIDDEN: "Access denied",
            status.HTTP_503_SERVICE_UNAVAILABLE: "A required service is temporarily unavailable",
        }
        payload = {
            "detail": {
                "code": code,
                "message": messages.get(status_code, "Request failed"),
            },
            "request_id": request_id,
        }
        headers["X-Request-ID"] = request_id
        return Response(
            content=json.dumps(payload),
            status_code=status_code,
            headers=headers,
        )

    async def dispatch(self, request: Request, call_next):
        """Process request and validate session if needed"""
        try:
            # Pass OPTIONS (CORS preflight) without auth check
            if request.method == "OPTIONS":
                return await call_next(request)

            # Check if route is public
            if self._is_public_route(request.url.path):
                return await call_next(request)

            # 1. Try session cookie
            # get_session() executes a synchronous Supabase I/O query (revocation
            # check). Running it directly in dispatch() would block the asyncio
            # event loop, degrading throughput under concurrency.  Moving it to
            # the default ThreadPoolExecutor via run_in_executor() keeps the I/O
            # off the event loop while preserving the existing sync API of
            # SessionManager (used by other sync callers such as require_role).
            loop = asyncio.get_running_loop()
            try:
                session = await loop.run_in_executor(
                    None,
                    lambda: session_manager.get_session(
                        request, allow_unsupported_role=True
                    ),
                )
            except SessionDependencyUnavailable:
                logger.warning(
                    "Session dependency unavailable during cookie validation."
                )
                return self._cors_error(
                    request,
                    status.HTTP_503_SERVICE_UNAVAILABLE,
                    "AUTH_SESSION_REVOCATION_UNAVAILABLE",
                )
            session_tokens_updated = False
            session_source = "cookie" if session else None

            if session:
                try:
                    (
                        session,
                        session_tokens_updated,
                    ) = await self._ensure_session_access_token(session)
                except SessionDependencyUnavailable:
                    logger.warning(
                        "Session dependency unavailable during token validation."
                    )
                    return self._cors_error(
                        request,
                        status.HTTP_503_SERVICE_UNAVAILABLE,
                        "AUTH_SESSION_REVOCATION_UNAVAILABLE",
                    )
                if not session:
                    if request.url.path == "/api/auth/logout" and request.cookies.get(
                        session_manager.SESSION_COOKIE_NAME
                    ):
                        logout_session = session_manager.get_cookie_session_metadata(
                            request
                        )
                        if (
                            logout_session is not None
                            and session_manager.is_session_revoked(logout_session)
                        ):
                            session = logout_session
                            request.state.logout_idempotent = True
                            request.state.session = session
                    if session is None:
                        response = self._cors_error(
                            request,
                            status.HTTP_401_UNAUTHORIZED,
                            "Session expired",
                        )
                        session_manager.destroy_session(response)
                        return response

            # 2. Fallback: validate Supabase JWT from Authorization header
            if not session:
                session = await self._get_session_from_bearer(request)
                session_source = "bearer" if session else None

            if not session:
                logger.warning(f"Unauthorized access attempt to {request.url.path}")
                detail = getattr(request.state, "auth_error_code", "Not authenticated")
                return self._cors_error(request, status.HTTP_401_UNAUTHORIZED, detail)

            # Inject into request.state so get_current_user / require_role can use it
            request.state.session = session
            request.state.session_source = session_source

            # Cookie-authenticated writes must pass origin and CSRF validation
            # before the route handler or any route dependency can mutate data.
            if request.method in {
                "POST",
                "PUT",
                "PATCH",
                "DELETE",
            } and request.cookies.get(session_manager.SESSION_COOKIE_NAME):
                try:
                    validate_mutation_source(request, session)
                    request.state.csrf_validated = True
                except HTTPException as exc:
                    return self._cors_error(request, exc.status_code, exc.detail)
                except CSRFDependencyUnavailable as exc:
                    security_dependency_unavailable_alert("csrf", exc)
                    return self._cors_error(
                        request,
                        status.HTTP_503_SERVICE_UNAVAILABLE,
                        "CSRF_STORAGE_UNAVAILABLE",
                    )

            # Check if session needs refresh (activity within last 5 minutes)
            try:
                last_activity = datetime.fromisoformat(session["last_activity"])
                if datetime.utcnow() - last_activity > timedelta(hours=3):
                    request.state.refresh_session = True
            except (KeyError, TypeError, ValueError) as exc:
                logger.debug(
                    "Session activity timestamp unavailable.",
                    extra={"error_type": type(exc).__name__},
                )

            # Process request
            response = await call_next(request)

            if session_tokens_updated:
                session_manager.write_session_cookie(response, session)

            # Refresh session cookie if needed (no-op when session came from Bearer)
            if (
                not session_tokens_updated
                and hasattr(request.state, "refresh_session")
                and request.state.refresh_session
            ):
                session_manager.refresh_session(request, response)

            return response

        except SessionDependencyUnavailable:
            logger.warning("Session dependency unavailable during request processing.")
            return self._cors_error(
                request,
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "AUTH_SESSION_REVOCATION_UNAVAILABLE",
            )
        except Exception as exc:
            logger.error(
                "Unhandled exception in SessionValidationMiddleware.",
                extra={"error_type": type(exc).__name__},
            )
            return self._cors_error(
                request, status.HTTP_500_INTERNAL_SERVER_ERROR, "Internal server error"
            )

    async def _get_session_from_bearer(self, request: Request) -> Optional[dict]:
        """Validate a Supabase JWT and bind it to server-side session state.

        A valid signature and profile are insufficient on their own: the JWT
        must expose a stable session identifier and its identifiers must pass
        the durable revocation check before it is injected into the request.
        """
        auth_header = request.headers.get("Authorization") or request.headers.get(
            "authorization", ""
        )

        if not auth_header.startswith("Bearer "):
            return None

        token = auth_header[7:]
        if not token:
            return None

        def _validate_sync() -> Optional[dict]:
            _anon_key = settings.supabase_anon_key
            if not _anon_key or _anon_key == "placeholder":
                _anon_key = os.environ.get("SUPABASE_KEY") or os.environ.get(
                    "SUPABASE_ANON_KEY", ""
                )

            jwt_alg = ""
            try:
                header_b64 = token.split(".")[0]
                header_b64 += "=" * (-len(header_b64) % 4)
                jwt_alg = json.loads(base64.urlsafe_b64decode(header_b64)).get(
                    "alg", "HS256"
                )
            except (IndexError, TypeError, ValueError, json.JSONDecodeError):
                request.state.auth_error_code = "AUTH_JWT_INVALID"
                return None

            local_configured = bool(
                JWT_SECRET_RESOLVED
                and settings.supabase_jwt_issuer
                and settings.supabase_jwt_audience
            )
            user_id, user_email = None, ""
            jwt_payload: Optional[dict] = None
            if local_configured:
                if jwt_alg != "HS256":
                    request.state.auth_error_code = "AUTH_JWT_ALGORITHM_INVALID"
                    return None
                payload, jwt_error_code = _decode_jwt_local_result(
                    token, JWT_SECRET_RESOLVED
                )
                if payload is None:
                    request.state.auth_error_code = jwt_error_code or "AUTH_JWT_INVALID"
                    return None
                jwt_payload = payload
                user_id = payload.get("sub")
                user_email = str(payload.get("email") or "")
                if not user_id:
                    metrics.increment("jwt_claim_rejected")
                    request.state.auth_error_code = "AUTH_JWT_CLAIMS_INVALID"
                    return None
            elif (
                settings.environment != "production"
                and settings.allow_remote_jwt_fallback
                and jwt_alg == "HS256"
            ):
                remote_user = _fetch_remote_user(
                    token, settings.supabase_url, _anon_key, self._http_client
                )
                if remote_user is None:
                    return None
                user_id, user_email = remote_user["id"], remote_user["email"]
                try:
                    payload_segment = token.split(".")[1]
                    payload_segment += "=" * (-len(payload_segment) % 4)
                    jwt_payload = json.loads(
                        base64.urlsafe_b64decode(payload_segment.encode("ascii"))
                    )
                except (
                    IndexError,
                    TypeError,
                    ValueError,
                    UnicodeError,
                    json.JSONDecodeError,
                ):
                    metrics.increment("jwt_claim_rejected")
                    request.state.auth_error_code = "AUTH_JWT_CLAIMS_INVALID"
                    return None
            else:
                request.state.auth_error_code = "AUTH_JWT_CONFIG_INVALID"
                return None

            # Remote user lookup does not expose signed session claims. It
            # cannot satisfy the server-side session binding contract.
            if not jwt_payload:
                request.state.auth_error_code = "AUTH_SESSION_INVALID"
                return None

            raw_session_id = jwt_payload.get("session_id") or jwt_payload.get("sid")
            raw_jti = jwt_payload.get("jti")
            if not raw_session_id and not raw_jti:
                metrics.increment("jwt_claim_rejected")
                request.state.auth_error_code = "AUTH_SESSION_INVALID"
                return None

            session_id = str(raw_session_id or raw_jti)
            jti = str(raw_jti or raw_session_id)
            try:
                issued_at = datetime.utcfromtimestamp(
                    float(jwt_payload["iat"])
                ).isoformat()
                expires_at = datetime.utcfromtimestamp(
                    float(jwt_payload["exp"])
                ).isoformat()
            except (KeyError, TypeError, ValueError, OverflowError, OSError):
                metrics.increment("jwt_claim_rejected")
                request.state.auth_error_code = "AUTH_JWT_CLAIMS_INVALID"
                return None

            profile = _resolve_profile(
                user_id,
                user_email,
                token,
                get_sync_redis_client(),
                Database.get_anon_client(),
            )
            if not profile:
                return None

            # Profile data is the tenant and authorization source of truth;
            # never authorize a Bearer token using arbitrary JWT metadata.
            if str(profile.get("user_id") or "") != str(user_id) or not profile.get(
                "hospital_id"
            ):
                request.state.auth_error_code = "AUTH_PROFILE_INVALID"
                return None

            session = {
                **profile,
                "session_id": session_id,
                "jti": jti,
                "created_at": issued_at,
                "last_activity": issued_at,
                "expires_at": expires_at,
            }

            # The revocation source is durable and fail-closed. Its exception
            # is deliberately allowed to reach dispatch so it becomes 503,
            # rather than being mistaken for an invalid user credential.
            if session_manager.is_session_revoked(session):
                request.state.auth_error_code = "AUTH_SESSION_REVOKED"
                return None
            return session

        try:
            return await asyncio.wait_for(
                asyncio.get_running_loop().run_in_executor(None, _validate_sync),
                timeout=settings.jwt_validation_timeout_seconds,
            )
        except asyncio.TimeoutError:
            logger.warning("Bearer token validation timed out.")
            raise SessionDependencyUnavailable("Bearer validation timed out")
        except SessionDependencyUnavailable:
            raise
        except Exception as e:
            logger.warning(
                "Bearer token validation error.", extra={"error_type": type(e).__name__}
            )
            return None

    def _is_public_route(self, path: str) -> bool:
        """Check if route is public"""
        # Exact match
        if path in self.PUBLIC_ROUTES:
            return True

        # Prefix match
        for prefix in self.PUBLIC_PREFIXES:
            if path.startswith(prefix):
                return True

        return False


def require_role(*allowed_roles: str):
    """
    Dependency to require specific role(s) for endpoint access

    Usage:
        @router.get("/admin", dependencies=[Depends(require_role("manager"))])
    """

    def role_checker(request: Request):
        # Prefer session injected by middleware (supports both cookie and Bearer)
        try:
            session = getattr(
                request.state, "session", None
            ) or session_manager.get_session(request)
        except SessionDependencyUnavailable as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="AUTH_SESSION_REVOCATION_UNAVAILABLE",
                headers={
                    "Retry-After": str(
                        settings.rate_limit_unavailable_retry_after_seconds
                    )
                },
            ) from exc

        if not session:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated"
            )

        # Cookie sessions contain a signed snapshot for routing, but that
        # snapshot must not be the authorization source of truth. A role can
        # change after the cookie was issued, so re-read the active profile
        # before authorizing privileged routes.
        session_source = getattr(request.state, "session_source", None)
        cookie_session = session_source == "cookie" or (
            session_source is None
            and bool(request.cookies.get(session_manager.SESSION_COOKIE_NAME))
            and not request.headers.get("Authorization", "").startswith("Bearer ")
        )
        if cookie_session:
            try:
                profile_response = (
                    Database.get_client()
                    .table("profiles")
                    .select("id, hospital_id, role")
                    .eq("id", session.get("user_id"))
                    .is_("deleted_at", "null")
                    .maybe_single()
                    .execute()
                )
            except Exception as exc:
                logger.error(
                    "Authoritative profile lookup failed.",
                    extra={"error_type": type(exc).__name__},
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="AUTH_PROFILE_LOOKUP_UNAVAILABLE",
                    headers={
                        "Retry-After": str(
                            settings.rate_limit_unavailable_retry_after_seconds
                        )
                    },
                ) from exc

            profile = getattr(profile_response, "data", None)
            if not isinstance(profile, dict) or not profile.get("hospital_id"):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Not authenticated",
                )

            # These values are also used for tenant scoping by downstream
            # handlers, therefore both must come from the same profile row.
            session = {
                **session,
                "role": profile.get("role"),
                "hospital_id": profile.get("hospital_id"),
            }

        user_role = session.get("role")
        email = session.get("email", "")
        email_ref = (email[:3] + "…@…") if email else "unknown"

        if user_role not in allowed_roles:
            logger.warning(
                "Forbidden access attempt",
                extra={
                    "phase": "require_role",
                    "email_ref": email_ref,
                    "role": user_role,
                    "required_roles": list(allowed_roles),
                },
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Required role: {', '.join(allowed_roles)}",
            )

        return session

    return role_checker
