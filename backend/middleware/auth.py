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

import httpx
from fastapi import HTTPException, Request, Response, status
import jwt as jose_jwt
from starlette.middleware.base import BaseHTTPMiddleware

from core.cache import get_sync_redis_client
from core.config import settings
from core.database import Database
from core.secrets import JWT_SECRET_RESOLVED
from utils.session import session_manager

logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────────────────────────────
# Module-level DI helpers (Sprint 002)
# ─────────────────────────────────────────────────────────────────────────────


def _decode_jwt_local(token: str, secret: str) -> Optional[dict]:
    """Decode a Supabase HS256 JWT locally without any network call.

    Attempts exactly two decode strategies in order:
      1. ``audience='authenticated'`` — strict Supabase default.
      2. ``options={'verify_aud': False}`` — flexible audience check.

    Token expiry is always enforced — expired tokens always return ``None``.
    Never propagates exceptions.

    Args:
        token: Raw JWT string to decode.
        secret: HS256 signing secret (pre-resolved by ``core.secrets``).

    Returns:
        Decoded payload dict on success, ``None`` on any failure.
    """
    attempts = [
        {"audience": "authenticated"},
        {"options": {"verify_aud": False}},
    ]
    last_error_type: str = "UnknownError"

    for attempt_opts in attempts:
        try:
            payload = jose_jwt.decode(token, secret, algorithms=["HS256"], **attempt_opts)
            logger.debug("jwt_local decode success", extra={"phase": "jwt_local"})
            return payload
        except Exception as e:  # noqa: BLE001 — contract: never propagates
            last_error_type = type(e).__name__

    logger.debug(
        "jwt_local decode failed after all attempts",
        extra={"phase": "jwt_local", "error_type": last_error_type},
    )
    return None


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

    def _cors_error(self, request: Request, status_code: int, detail: str) -> Response:
        """Return an error response with CORS headers so the browser can read it."""
        origin = request.headers.get("origin", "")
        headers = {"content-type": "application/json"}
        if origin and origin in settings.cors_origins_list:
            headers["access-control-allow-origin"] = origin
            headers["access-control-allow-credentials"] = "true"
        return Response(
            content=f'{{"detail":"{detail}"}}',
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
            session = await loop.run_in_executor(None, session_manager.get_session, request)

            # 2. Fallback: validate Supabase JWT from Authorization header
            if not session:
                session = await self._get_session_from_bearer(request)

            if not session:
                logger.warning(f"Unauthorized access attempt to {request.url.path}")
                return self._cors_error(request, status.HTTP_401_UNAUTHORIZED, "Not authenticated")

            # Inject into request.state so get_current_user / require_role can use it
            request.state.session = session

            # Check if session needs refresh (activity within last 5 minutes)
            try:
                last_activity = datetime.fromisoformat(session["last_activity"])
                if datetime.utcnow() - last_activity > timedelta(hours=3):
                    request.state.refresh_session = True
            except Exception:
                pass

            # Process request
            response = await call_next(request)

            # Refresh session cookie if needed (no-op when session came from Bearer)
            if hasattr(request.state, "refresh_session") and request.state.refresh_session:
                session_manager.refresh_session(request, response)

            return response

        except Exception as e:
            logger.error(
                f"Unhandled exception in SessionValidationMiddleware: {type(e).__name__}: {e}",
                exc_info=True,
            )
            return self._cors_error(
                request, status.HTTP_500_INTERNAL_SERVER_ERROR, "Internal server error"
            )

    async def _get_session_from_bearer(self, request: Request) -> Optional[dict]:
        """Validate a Supabase JWT from the Authorization header.

        Primary path: local JWT decode with PyJWT (instant, no network).
        Fallback: remote Supabase get_user() when JWT secret is not configured.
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

            jwt_alg = "HS256"
            try:
                header_b64 = token.split(".")[0]
                header_b64 += "=" * (-len(header_b64) % 4)
                jwt_alg = json.loads(base64.urlsafe_b64decode(header_b64)).get("alg", "HS256")
            except Exception:
                pass

            user_id, user_email = None, ""
            if JWT_SECRET_RESOLVED and jwt_alg == "HS256":
                payload = _decode_jwt_local(token, JWT_SECRET_RESOLVED)
                if payload is None:
                    logger.warning(
                        "Local JWT decode TOTAL FAIL — falling back to remote validation"
                    )
                else:
                    user_id = payload.get("sub")
                    user_email = payload.get("email", "")
                    if not user_id:
                        return None

            if not user_id:
                remote_user = _fetch_remote_user(
                    token, settings.supabase_url, _anon_key, self._http_client
                )
                if remote_user is None:
                    return None
                user_id, user_email = remote_user["id"], remote_user["email"]

            return _resolve_profile(
                user_id, user_email, token, get_sync_redis_client(), Database.get_anon_client()
            )

        try:
            return await asyncio.wait_for(
                asyncio.get_running_loop().run_in_executor(None, _validate_sync),
                timeout=8.0,
            )
        except asyncio.TimeoutError:
            logger.warning("Bearer token validation timed out after 8s")
            return None
        except Exception as e:
            logger.warning(f"Bearer token validation error: {type(e).__name__}")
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
        session = getattr(request.state, "session", None) or session_manager.get_session(request)

        if not session:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated"
            )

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
