"""
SL Academy Platform - Session Management
Iron-session style encrypted cookie management for FastAPI
"""

import base64
import json
import logging
import secrets
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeoutError
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from fastapi import HTTPException, Request, Response, status

from core.config import settings
from core.monitoring import metrics, security_dependency_unavailable_alert

logger = logging.getLogger(__name__)
SESSION_TOKEN_TTL_SECONDS = 60 * 60
# Precisa acompanhar a janela da sessão: se o refresh token sumisse antes, a
# sessão morreria no Redis mesmo com o cookie ainda válido.
SESSION_REFRESH_TOKEN_TTL_SECONDS = settings.session_max_age
SESSION_STORAGE_TIMEOUT_SECONDS = 2.0


class SessionDependencyUnavailable(RuntimeError):
    """Raised when a required session security dependency cannot be consulted."""


class SessionStorageUnavailable(RuntimeError):
    """Raised when server-side token storage cannot persist session credentials."""


def _session_token_key(session_id: str) -> str:
    return f"session_token:{session_id}:access"


def _session_refresh_token_key(session_id: str) -> str:
    return f"session_token:{session_id}:refresh"


def _user_session_index_key(user_id: str) -> str:
    return f"user_sessions:{user_id}"


def _parse_datetime(value: str) -> datetime:
    normalized = str(value).replace("Z", "+00:00")
    parsed = datetime.fromisoformat(normalized)
    if parsed.tzinfo is not None:
        return parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed


def _extract_jti(token: str) -> Optional[str]:
    """Extract the token identifier used to correlate revocations.

    Supabase access tokens commonly expose ``session_id`` without a ``jti``.
    Treat that stable auth-session identifier as the revocation correlation
    value so a logout of the encrypted application session also invalidates a
    copied Bearer token for the same Supabase session.
    """
    if not token:
        return None
    try:
        payload_segment = token.split(".")[1]
        payload_segment += "=" * (-len(payload_segment) % 4)
        payload = json.loads(base64.urlsafe_b64decode(payload_segment.encode("ascii")))
        identifier = (
            payload.get("jti") or payload.get("session_id") or payload.get("sid")
        )
        return str(identifier) if identifier else None
    except (IndexError, TypeError, ValueError, json.JSONDecodeError):
        return None


def _run_with_timeout(
    operation: Callable[[], Any], timeout: float = SESSION_STORAGE_TIMEOUT_SECONDS
):
    executor = ThreadPoolExecutor(max_workers=1)
    future = executor.submit(operation)
    try:
        return future.result(timeout=timeout)
    except FutureTimeoutError as exc:
        future.cancel()
        raise SessionDependencyUnavailable("Session storage timed out") from exc
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


def _is_unique_violation(exc: Exception) -> bool:
    """Recognize a concurrent idempotent insert without hiding other failures."""
    if getattr(exc, "code", None) == "23505":
        return True
    response = getattr(exc, "response", None)
    return getattr(response, "code", None) == "23505"


def _redis_client_or_raise():
    try:
        from core.cache import get_sync_redis_client  # noqa: PLC0415

        client = get_sync_redis_client()
    except Exception as exc:
        metrics.increment("session_storage_failure")
        raise SessionStorageUnavailable("Session storage unavailable") from exc
    if client is None:
        metrics.increment("session_storage_failure")
        raise SessionStorageUnavailable("Session storage unavailable")
    return client


def store_session_access_token(session_id: str, access_token: str) -> bool:
    """Store the Supabase access token server-side with a short TTL."""
    if not session_id or not access_token:
        return False
    try:
        client = _redis_client_or_raise()
        _run_with_timeout(
            lambda: client.setex(
                _session_token_key(session_id), SESSION_TOKEN_TTL_SECONDS, access_token
            )
        )
        return True
    except Exception as exc:
        if isinstance(exc, (SessionStorageUnavailable, SessionDependencyUnavailable)):
            raise
        metrics.increment("session_storage_failure")
        raise SessionStorageUnavailable("Session storage unavailable") from exc


def store_session_refresh_token(session_id: str, refresh_token: str) -> bool:
    """Store the Supabase refresh token for the lifetime of the app session."""
    if not session_id or not refresh_token:
        return False
    try:
        client = _redis_client_or_raise()
        _run_with_timeout(
            lambda: client.setex(
                _session_refresh_token_key(session_id),
                SESSION_REFRESH_TOKEN_TTL_SECONDS,
                refresh_token,
            )
        )
        return True
    except Exception as exc:
        if isinstance(exc, (SessionStorageUnavailable, SessionDependencyUnavailable)):
            raise
        metrics.increment("session_storage_failure")
        raise SessionStorageUnavailable("Session storage unavailable") from exc


def get_session_access_token(session_data: Optional[dict]) -> str:
    """Resolve the Supabase access token from the session-scoped Redis key."""
    if not session_data:
        return ""

    session_id = str(session_data.get("session_id") or "")
    if not session_id or not session_data.get("has_access_token"):
        return ""
    try:
        client = _redis_client_or_raise()
        token = _run_with_timeout(lambda: client.get(_session_token_key(session_id)))
    except Exception as exc:
        if isinstance(exc, SessionDependencyUnavailable):
            raise
        metrics.increment("session_storage_failure")
        raise SessionDependencyUnavailable("Session storage unavailable") from exc
    if isinstance(token, bytes):
        return token.decode("utf-8")
    return str(token) if token else ""


def get_session_refresh_token(session_data: Optional[dict]) -> str:
    """Resolve the Supabase refresh token from the session-scoped Redis key."""
    if not session_data:
        return ""

    session_id = str(session_data.get("session_id") or "")
    if not session_id or not session_data.get("has_refresh_token"):
        return ""
    try:
        client = _redis_client_or_raise()
        token = _run_with_timeout(
            lambda: client.get(_session_refresh_token_key(session_id))
        )
    except Exception as exc:
        if isinstance(exc, SessionDependencyUnavailable):
            raise
        metrics.increment("session_storage_failure")
        raise SessionDependencyUnavailable("Session storage unavailable") from exc
    if isinstance(token, bytes):
        return token.decode("utf-8")
    return str(token) if token else ""


class SessionManager:
    """Manages encrypted session cookies"""

    SESSION_COOKIE_NAME = "sl_academy_session"
    SESSION_MAX_AGE = settings.session_max_age

    def __init__(self):
        import hashlib

        # Salt derived from the secret itself — avoids hardcoded value while
        # keeping determinism (same secret always produces the same cipher key)
        salt = hashlib.sha256(settings.session_secret_key.encode()).digest()[:16]
        kdf = PBKDF2HMAC(
            algorithm=hashes.SHA256(),
            length=32,
            salt=salt,
            iterations=100000,
        )
        raw_key = kdf.derive(settings.session_secret_key.encode())
        self.cipher = Fernet(base64.urlsafe_b64encode(raw_key))

    def create_session(
        self,
        response: Response,
        user_id: str,
        email: str,
        hospital_id: str,
        role: str,
        access_token: str = "",
        refresh_token: str = "",
        hospital_name: Optional[str] = None,
        display_name: Optional[str] = None,
        is_focal_point: Optional[bool] = None,
    ) -> dict:
        """Create an encrypted cookie containing only non-secret session metadata."""
        now = datetime.utcnow()
        session_id = secrets.token_urlsafe(32)
        jti = _extract_jti(access_token)
        session_data = {
            "session_id": session_id,
            "user_id": user_id,
            "email": email,
            "hospital_id": hospital_id,
            "role": role,
            "hospital_name": hospital_name,
            "display_name": display_name,
            "is_focal_point": is_focal_point,
            "created_at": now.isoformat(),
            "last_activity": now.isoformat(),
            "expires_at": (now + timedelta(seconds=self.SESSION_MAX_AGE)).isoformat(),
            "has_access_token": bool(access_token),
            "has_refresh_token": bool(refresh_token),
        }
        if jti:
            session_data["jti"] = jti

        try:
            if access_token:
                store_session_access_token(session_id, access_token)
            if refresh_token:
                store_session_refresh_token(session_id, refresh_token)
            if access_token or refresh_token:
                client = _redis_client_or_raise()
                _run_with_timeout(
                    lambda: client.sadd(_user_session_index_key(user_id), session_id)
                )
        except Exception:
            self._delete_session_tokens(session_data, tolerate_missing=True)
            raise

        self.write_session_cookie(response, session_data)
        return session_data

    def write_session_cookie(self, response: Response, session_data: dict) -> None:
        """Encrypt and write the current server-managed session state."""
        json_data = json.dumps(session_data)
        encrypted = self.cipher.encrypt(json_data.encode())
        cookie_value = base64.urlsafe_b64encode(encrypted).decode()

        # Production: cross-site (Vercel → Railway) requires SameSite=None + Secure.
        # Development: localhost:3000 → localhost:8000 share eTLD+1 (localhost), so
        # they are same-site. SameSite=Lax works and Chrome won't reject it for
        # lacking Secure (Chrome silently drops SameSite=None without Secure).
        is_prod = settings.environment == "production"
        response.set_cookie(
            key=self.SESSION_COOKIE_NAME,
            value=cookie_value,
            max_age=self.SESSION_MAX_AGE,
            httponly=True,
            secure=is_prod,
            samesite="none" if is_prod else "lax",
            path="/",
        )

    def update_auth_tokens(
        self,
        session_data: dict,
        access_token: str,
        refresh_token: str,
    ) -> None:
        """Replace rotated Supabase credentials in server-side storage."""
        session_id = str(session_data.get("session_id") or "")
        if not session_id:
            raise SessionDependencyUnavailable("Session identifier is missing")
        store_session_access_token(session_id, access_token)
        if refresh_token:
            store_session_refresh_token(session_id, refresh_token)
        session_data["has_access_token"] = True
        session_data["has_refresh_token"] = bool(refresh_token)
        session_data.pop("access_token", None)
        session_data.pop("refresh_token", None)
        jti = _extract_jti(access_token)
        if jti:
            session_data["jti"] = jti

    def get_session(
        self, request: Request, *, allow_unsupported_role: bool = False
    ) -> Optional[dict]:
        """Get and decrypt session data from cookie.

        Validation order:
          1. Cookie presence check.
          2. Decryption and JSON parse.
          3. Expiry check (``expires_at`` or legacy ``created_at`` + MAX_AGE).
           4. Server-side token presence and revocation checks.

        A missing or expired session is invalid. Database or Redis failures are
        dependency failures and must not be converted into an authenticated
        session.
        """
        cookie_value = request.cookies.get(self.SESSION_COOKIE_NAME)

        if not cookie_value:
            return None

        try:
            # Decrypt session data
            encrypted = base64.urlsafe_b64decode(cookie_value.encode())
            decrypted = self.cipher.decrypt(encrypted)
            session_data = json.loads(decrypted.decode())
            if not isinstance(session_data, dict):
                return None

            # Check session expiration (sliding window).
            if "expires_at" in session_data:
                expires_at = _parse_datetime(str(session_data["expires_at"]))
                if datetime.utcnow() >= expires_at:
                    return None
            else:
                created_at = _parse_datetime(str(session_data["created_at"]))
                if datetime.utcnow() - created_at >= timedelta(
                    seconds=self.SESSION_MAX_AGE
                ):
                    return None

            required_fields = (
                "session_id",
                "user_id",
                "email",
                "hospital_id",
                "role",
                "created_at",
                "last_activity",
                "expires_at",
            )
            if any(
                not isinstance(session_data.get(field), str)
                or not session_data.get(field, "").strip()
                for field in required_fields
            ):
                return None
            if not allow_unsupported_role and session_data.get("role") not in {
                "doctor",
                "manager",
            }:
                return None
            if not isinstance(session_data.get("has_access_token", False), bool):
                return None
            if not isinstance(session_data.get("has_refresh_token", False), bool):
                return None
            if "access_token" in session_data or "refresh_token" in session_data:
                return None
            _parse_datetime(session_data["created_at"])
            if session_data.get("last_activity"):
                _parse_datetime(session_data["last_activity"])
            if session_data.get("expires_at"):
                _parse_datetime(session_data["expires_at"])
        except Exception:
            return None

        try:
            access_token = ""
            refresh_token = ""
            if session_data.get("has_access_token"):
                access_token = get_session_access_token(session_data)
            # Only the presence of *some* server-side token matters here, so the
            # refresh key is read solely when the access key is already missing.
            if not access_token and session_data.get("has_refresh_token"):
                refresh_token = get_session_refresh_token(session_data)
            has_server_token = session_data.get("has_access_token") or session_data.get(
                "has_refresh_token"
            )
            if has_server_token and not (access_token or refresh_token):
                return None
        except SessionDependencyUnavailable:
            raise

        if self.is_session_revoked(session_data):
            return None

        return session_data

    def is_session_revoked(self, session_data: dict) -> bool:
        """Return whether a session has a matching durable revocation record."""
        from core.database import Database  # noqa: PLC0415

        user_id = str(session_data.get("user_id") or "")
        session_id = str(session_data.get("session_id") or "")
        created_at_str = str(session_data.get("created_at") or "")
        if not user_id or not session_id or not created_at_str:
            return False

        try:
            db_client = Database.get_client()
            query = (
                db_client.table("session_revocations")
                .select("revoked_at,session_id,jti")
                .eq("user_id", user_id)
                .order("revoked_at", desc=True)
                .limit(100)
            )
            revocations = _run_with_timeout(query.execute)
            revocation_rows = revocations.data or []
            if len(revocation_rows) >= 100:
                # A global marker must remain visible even when many device
                # revocations push it out of the bounded recent-result set.
                global_query = (
                    db_client.table("session_revocations")
                    .select("revoked_at,session_id,jti")
                    .eq("user_id", user_id)
                    .is_("session_id", "null")
                    .is_("jti", "null")
                    .order("revoked_at", desc=True)
                    .limit(10)
                )
                global_response = _run_with_timeout(global_query.execute)
                revocation_rows = list(revocation_rows) + list(
                    global_response.data or []
                )
            created_at = _parse_datetime(created_at_str)
            for entry in revocation_rows:
                revoked_at = _parse_datetime(entry["revoked_at"])
                entry_session_id = str(entry.get("session_id") or "")
                entry_jti = str(entry.get("jti") or "")
                same_session = bool(entry_session_id) and entry_session_id == session_id
                same_jti = bool(entry_jti) and entry_jti == str(
                    session_data.get("jti") or ""
                )
                is_global = not entry.get("session_id") and not entry.get("jti")
                if same_session or same_jti or (is_global and revoked_at >= created_at):
                    return True
            return False
        except SessionDependencyUnavailable as exc:
            metrics.increment("session_revocation_failure")
            security_dependency_unavailable_alert("session_revocation", exc)
            logger.warning(
                "Session revocation check unavailable.",
                extra={"error_type": type(exc).__name__},
            )
            raise
        except Exception as exc:
            metrics.increment("session_revocation_failure")
            security_dependency_unavailable_alert("session_revocation", exc)
            logger.warning(
                "Session revocation check unavailable.",
                extra={"error_type": type(exc).__name__},
            )
            raise SessionDependencyUnavailable(
                "Session revocation source unavailable"
            ) from exc

    def refresh_session(self, request: Request, response: Response) -> bool:
        """Refresh session activity timestamp.

        No-op when the request does not carry our session cookie (e.g. Bearer-
        only authentication).  This prevents test mocks that patch
        ``get_session`` from accidentally writing a real Fernet-encrypted
        cookie into the response, which would persist across TestClient calls.
        """
        # Guard: only slide the window when the cookie is actually present in
        # the request.  read it directly rather than via get_session() so we
        # are immune to monkey-patching in tests.
        if not request.cookies.get(self.SESSION_COOKIE_NAME):
            return False

        session = self.get_session(request)

        if not session:
            return False

        # Slide the expiry window forward from now
        session["last_activity"] = datetime.utcnow().isoformat()
        session["expires_at"] = (
            datetime.utcnow() + timedelta(seconds=self.SESSION_MAX_AGE)
        ).isoformat()

        self.write_session_cookie(response, session)

        return True

    def get_cookie_session_metadata(self, request: Request) -> Optional[dict]:
        """Read authenticated cookie metadata for idempotent logout only.

        This deliberately skips Redis and revocation checks. It is used only
        after the normal validation path has identified a session as already
        invalid, allowing logout to clear a still-valid encrypted cookie
        without treating an expired or malformed cookie as authenticated.
        """
        cookie_value = request.cookies.get(self.SESSION_COOKIE_NAME)
        if not cookie_value:
            return None
        try:
            encrypted = base64.urlsafe_b64decode(cookie_value.encode())
            decrypted = self.cipher.decrypt(encrypted)
            session_data = json.loads(decrypted.decode())
            expires_at = _parse_datetime(str(session_data.get("expires_at") or ""))
            if datetime.utcnow() >= expires_at:
                return None
            required_fields = (
                "session_id",
                "user_id",
                "email",
                "hospital_id",
                "role",
                "created_at",
                "last_activity",
                "expires_at",
            )
            if any(
                not isinstance(session_data.get(field), str)
                or not session_data.get(field, "").strip()
                for field in required_fields
            ):
                return None
            if not isinstance(session_data.get("has_access_token", False), bool):
                return None
            if not isinstance(session_data.get("has_refresh_token", False), bool):
                return None
            if "access_token" in session_data or "refresh_token" in session_data:
                return None
            if session_data.get("role") not in {"doctor", "manager"}:
                return None
            return session_data
        except Exception:
            return None

    def _delete_session_tokens(
        self, session_data: dict, tolerate_missing: bool = False
    ) -> None:
        session_id = str(session_data.get("session_id") or "")
        if not session_id:
            return
        user_id = str(session_data.get("user_id") or "")
        try:
            client = _redis_client_or_raise()
            keys = [
                _session_token_key(session_id),
                _session_refresh_token_key(session_id),
            ]

            def delete_tokens() -> None:
                client.delete(*keys)
                if user_id:
                    client.srem(_user_session_index_key(user_id), session_id)

            _run_with_timeout(delete_tokens)
        except Exception as exc:
            if tolerate_missing:
                metrics.increment("session_storage_cleanup_failure")
                logger.warning(
                    "Session token cleanup unavailable.",
                    extra={"error_type": type(exc).__name__},
                )
                return
            if isinstance(exc, SessionDependencyUnavailable):
                raise
            metrics.increment("session_storage_failure")
            raise SessionDependencyUnavailable("Session storage unavailable") from exc

    def revoke_user_sessions(
        self, user_id: str, reason: str = "account_deleted"
    ) -> None:
        """Revoke every session for a user before any destructive operation."""
        normalized_user_id = str(user_id or "")
        if not normalized_user_id:
            raise ValueError("User identifier is required")

        try:
            from core.database import Database  # noqa: PLC0415

            db_client = Database.get_client()
            payload = {
                "user_id": normalized_user_id,
                "session_id": None,
                "jti": None,
                "reason": reason,
            }
            existing = None
            if reason == "account_deleted":
                existing = _run_with_timeout(
                    lambda: db_client.table("session_revocations")
                    .select("id")
                    .eq("user_id", normalized_user_id)
                    .is_("session_id", "null")
                    .is_("jti", "null")
                    .eq("reason", reason)
                    .limit(1)
                    .execute()
                )
            if reason != "account_deleted" or not existing.data:
                try:
                    _run_with_timeout(
                        lambda: db_client.table("session_revocations")
                        .insert(payload)
                        .execute()
                    )
                except Exception as exc:
                    # Two deletion requests can observe no marker before one
                    # of them inserts it. The unique constraint makes the
                    # second insert safe; unrelated database failures remain
                    # fatal and fail closed.
                    if not (reason == "account_deleted" and _is_unique_violation(exc)):
                        raise

            redis_client = _redis_client_or_raise()
            index_key = _user_session_index_key(normalized_user_id)
            raw_session_ids = (
                _run_with_timeout(lambda: redis_client.smembers(index_key)) or set()
            )
            session_ids = {
                item.decode("utf-8") if isinstance(item, bytes) else str(item)
                for item in raw_session_ids
            }
            token_keys = [
                token_key
                for session_id in session_ids
                for token_key in (
                    _session_token_key(session_id),
                    _session_refresh_token_key(session_id),
                )
            ]
            if token_keys:
                _run_with_timeout(lambda: redis_client.delete(*token_keys))
            _run_with_timeout(lambda: redis_client.delete(index_key))
        except Exception as exc:
            metrics.increment("session_revocation_failure")
            security_dependency_unavailable_alert("session_revocation", exc)
            if isinstance(
                exc, (SessionDependencyUnavailable, SessionStorageUnavailable)
            ):
                raise
            logger.warning(
                "Global session revocation unavailable.",
                extra={"error_type": type(exc).__name__},
            )
            raise SessionDependencyUnavailable(
                "Global session revocation unavailable"
            ) from exc

    def revoke_session(self, session_data: dict) -> None:
        """Persist a device-scoped revocation and remove its Redis credentials."""
        user_id = str(session_data.get("user_id") or "")
        session_id = str(session_data.get("session_id") or "")
        if not user_id or not session_id:
            raise ValueError("Session cannot be revoked without identifiers")
        try:
            from core.database import Database  # noqa: PLC0415

            payload = {
                "user_id": user_id,
                "session_id": session_id,
                "jti": session_data.get("jti"),
                "reason": "logout",
            }
            db_client = Database.get_client()
            _run_with_timeout(
                lambda: db_client.table("session_revocations").insert(payload).execute()
            )
            self._delete_session_tokens(session_data)
        except Exception as exc:
            metrics.increment("session_revocation_failure")
            security_dependency_unavailable_alert("session_revocation", exc)
            if isinstance(
                exc, (SessionDependencyUnavailable, SessionStorageUnavailable)
            ):
                raise
            logger.warning(
                "Session revocation unavailable.",
                extra={"error_type": type(exc).__name__},
            )
            raise SessionDependencyUnavailable(
                "Session revocation unavailable"
            ) from exc

    def destroy_session(
        self,
        response: Response,
        session_data: Optional[dict] = None,
        *,
        already_revoked: bool = False,
    ) -> None:
        """Revoke or clean an identified session, then destroy its cookies."""
        if session_data is not None:
            if already_revoked:
                self._delete_session_tokens(session_data)
            else:
                self.revoke_session(session_data)
        is_prod = settings.environment == "production"
        response.delete_cookie(
            key=self.SESSION_COOKIE_NAME,
            path="/",
            secure=is_prod,
            samesite="none" if is_prod else "lax",
        )
        response.delete_cookie(
            key="sl_academy_csrf",
            path="/",
            secure=is_prod,
            samesite="none" if is_prod else "lax",
        )


# Global session manager instance
session_manager = SessionManager()


def get_session_safe(request: Request) -> Optional[dict]:
    try:
        return getattr(request.state, "session", None) or session_manager.get_session(
            request
        )
    except SessionDependencyUnavailable:
        raise
    except Exception as exc:
        metrics.increment("session_revocation_failure")
        logger.warning(
            "Session validation unavailable.",
            extra={"error_type": type(exc).__name__},
        )
        raise SessionDependencyUnavailable("Session validation unavailable") from exc


def get_current_user(request: Request) -> dict:
    """Dependency to get current authenticated user.

    Reads from request.state.session (set by SessionValidationMiddleware),
    which supports both cookie-based sessions and Supabase JWT Bearer tokens.
    Falls back to reading the cookie directly for cases where the middleware
    is not in the stack.
    """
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
                    int(settings.rate_limit_unavailable_retry_after_seconds)
                )
            },
        ) from exc

    if not session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated"
        )

    return session
