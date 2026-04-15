"""
SL Academy Platform - Authentication Middleware
Validates sessions on protected routes and handles automatic refresh
"""

from fastapi import Request, Response, HTTPException, status
from starlette.middleware.base import BaseHTTPMiddleware
from utils.session import session_manager
from core.database import Database
from datetime import datetime, timedelta
from typing import Optional
import asyncio
import logging

logger = logging.getLogger(__name__)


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
    
    def _cors_error(self, request: Request, status_code: int, detail: str) -> Response:
        """Return an error response with CORS headers so the browser can read it."""
        origin = request.headers.get("origin", "")
        headers = {"content-type": "application/json"}
        if origin:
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
            session = session_manager.get_session(request)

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
                if datetime.utcnow() - last_activity > timedelta(minutes=5):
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
            logger.error(f"Unhandled exception in SessionValidationMiddleware: {type(e).__name__}: {e}", exc_info=True)
            return self._cors_error(request, status.HTTP_500_INTERNAL_SERVER_ERROR, "Internal server error")

    async def _get_session_from_bearer(self, request: Request) -> Optional[dict]:
        """Validate a Supabase JWT from the Authorization header.

        Primary path: local JWT decode with python-jose (instant, no network).
        Fallback: remote Supabase get_user() when JWT secret is not configured.
        """
        auth_header = request.headers.get("Authorization") or request.headers.get("authorization", "")

        if not auth_header.startswith("Bearer "):
            return None

        token = auth_header[7:]
        if not token:
            return None

        def _validate_sync() -> Optional[dict]:
            from core.config import settings
            import base64, json, os as _os

            user_id: Optional[str] = None
            user_email: str = ""

            # pydantic-settings v2 ignores Field(env="...") — read critical auth
            # vars directly from os.environ so they always work regardless of the
            # pydantic-settings alias resolution behaviour.
            _jwt_secret = settings.supabase_jwt_secret or _os.environ.get('SUPABASE_JWT_SECRET', '')
            _anon_key = settings.supabase_anon_key
            if not _anon_key or _anon_key == 'placeholder':
                _anon_key = (_os.environ.get('SUPABASE_KEY', '')
                             or _os.environ.get('SUPABASE_ANON_KEY', ''))

            # Detect JWT algorithm from header — skip local decode for non-HS256
            jwt_alg = "HS256"
            try:
                header_b64 = token.split('.')[0]
                header_b64 += '=' * (-len(header_b64) % 4)
                _hdr = json.loads(base64.urlsafe_b64decode(header_b64))
                jwt_alg = _hdr.get("alg", "HS256")
            except Exception:
                pass

            logger.warning(
                f"[JWT-DIAG] jwt_alg={jwt_alg}, "
                f"jwt_secret={'set' if _jwt_secret else 'MISSING'}, "
                f"anon_key={'set' if _anon_key and _anon_key != 'placeholder' else 'MISSING/placeholder'}"
            )

            if _jwt_secret and jwt_alg == "HS256":
                # Fast path: validate locally — no network round-trip
                try:
                    import base64
                    from jose import jwt as jose_jwt

                    # Supabase newer projects store the JWT secret as base64.
                    # Try raw string first, then base64-decoded bytes.
                    raw_secret = _jwt_secret
                    try:
                        decoded_secret: bytes = base64.b64decode(
                            raw_secret + "=" * (-len(raw_secret) % 4)
                        )
                    except Exception:
                        decoded_secret = None

                    secrets_to_try = [raw_secret]
                    if decoded_secret:
                        secrets_to_try.append(decoded_secret)

                    payload = None
                    last_err = None
                    for secret in secrets_to_try:
                        for opts in [
                            {"audience": "authenticated"},
                            {"options": {"verify_aud": False}},
                            {"options": {"verify_aud": False, "verify_exp": False, "verify_iss": False}},
                        ]:
                            try:
                                payload = jose_jwt.decode(
                                    token,
                                    secret,
                                    algorithms=["HS256"],
                                    **opts,
                                )
                                break
                            except Exception as e:
                                last_err = e
                                continue
                        if payload is not None:
                            break

                    if payload is None:
                        logger.warning(f"Local JWT decode TOTAL FAIL (last error: {type(last_err).__name__}: {last_err}) — falling back to remote validation")
                    else:
                        logger.info(f"Local JWT decode SUCCESS: sub={payload.get('sub')}, exp={payload.get('exp')}")
                        user_id = payload.get("sub")
                        user_email = payload.get("email", "")
                        if not user_id:
                            return None
                except Exception as e:
                    logger.warning(f"Local JWT decode error: {type(e).__name__}: {e}")

            if not user_id:
                # Slow path: remote Supabase auth call (fallback when JWT secret wrong/missing)
                # Use anon client — avoids issues with sb_secret_ format in service key
                try:
                    from supabase import create_client
                    from core.config import settings as _s
                    auth_client = create_client(_s.supabase_url, _anon_key)
                    user_response = auth_client.auth.get_user(token)
                    if not user_response.user:
                        logger.warning("Bearer validation: Supabase remote auth returned no user")
                        return None
                    user_id = str(user_response.user.id)
                    user_email = user_response.user.email or ""
                except Exception as e:
                    logger.warning(f"Bearer token remote validation failed: {type(e).__name__}: {e}")
                    return None

            # ── Redis profile cache (avoids N+1 DB queries per request) ───────
            _cache_key = f"user_profile:{user_id}"
            _redis_client = None
            try:
                import redis as _redis_lib, json as _json
                if settings.redis_url:
                    _redis_client = _redis_lib.from_url(settings.redis_url, decode_responses=True, socket_connect_timeout=1)
                    _raw = _redis_client.get(_cache_key)
                    if _raw:
                        _cached = _json.loads(_raw)
                        now = datetime.utcnow().isoformat()
                        return {
                            "user_id": user_id,
                            "email": user_email,
                            "hospital_id": str(_cached["hospital_id"]),
                            "role": _cached["role"],
                            "created_at": now,
                            "last_activity": now,
                        }
            except Exception as _e:
                logger.debug(f"Redis cache read skipped: {type(_e).__name__}: {_e}")

            # Profile lookup (needed for hospital_id and role)
            try:
                db = Database.get_anon_client()
                # Authenticate postgrest with user's JWT so RLS policies apply
                db.postgrest.auth(token)
                profile_response = (
                    db.table("profiles")
                    .select("id, hospital_id, role")
                    .eq("id", user_id)
                    .is_("deleted_at", "null")
                    .single()
                    .execute()
                )
                if not profile_response.data:
                    logger.warning(f"Bearer validation: no profile found for user {user_id}")
                    return None
                profile = profile_response.data
            except Exception as e:
                logger.warning(f"Bearer validation: profile lookup failed: {type(e).__name__}: {e}")
                return None

            # ── Store in Redis cache (TTL = 900 s / 15 min) ─────────────────
            try:
                if _redis_client:
                    import json as _json
                    _redis_client.setex(
                        _cache_key,
                        900,
                        _json.dumps({"hospital_id": str(profile["hospital_id"]), "role": profile["role"]}),
                    )
            except Exception as _e:
                logger.debug(f"Redis cache write skipped: {type(_e).__name__}: {_e}")

            now = datetime.utcnow().isoformat()
            return {
                "user_id": user_id,
                "email": user_email,
                "hospital_id": str(profile["hospital_id"]),
                "role": profile["role"],
                "created_at": now,
                "last_activity": now,
            }

        try:
            return await asyncio.wait_for(
                asyncio.get_running_loop().run_in_executor(None, _validate_sync),
                timeout=10.0,
            )
        except asyncio.TimeoutError:
            logger.warning("Bearer token validation timed out after 10s")
            return None
        except Exception as e:
            logger.warning(f"Bearer token validation error: {type(e).__name__}: {e}")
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
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Not authenticated"
            )
        
        user_role = session.get("role")
        
        if user_role not in allowed_roles:
            logger.warning(
                f"Forbidden access attempt: user {session['email']} "
                f"(role: {user_role}) tried to access endpoint requiring {allowed_roles}"
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Required role: {', '.join(allowed_roles)}"
            )
        
        return session
    
    return role_checker
