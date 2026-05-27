"""
SL Academy Platform - Session Management
Iron-session style encrypted cookie management for FastAPI
"""

import base64
import json
import logging
from datetime import datetime, timedelta
from typing import Optional

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from fastapi import HTTPException, Request, Response, status

from core.config import settings

logger = logging.getLogger(__name__)
SESSION_TOKEN_TTL_SECONDS = 60 * 60


def _session_token_key(user_id: str) -> str:
    return f"session_token:{user_id}"


def store_session_access_token(user_id: str, access_token: str) -> bool:
    """Store the Supabase access token server-side with a short TTL."""
    if not user_id or not access_token:
        return False

    try:
        from core.cache import get_sync_redis_client  # noqa: PLC0415

        client = get_sync_redis_client()
        if client is None:
            logger.warning(
                "Redis unavailable while storing session access token.",
                extra={"user_ref": user_id[:8] if user_id else ""},
            )
            return False
        client.setex(_session_token_key(user_id), SESSION_TOKEN_TTL_SECONDS, access_token)
        return True
    except Exception as exc:
        logger.warning(
            "Failed to store session access token.",
            extra={
                "user_ref": user_id[:8] if user_id else "",
                "error_type": type(exc).__name__,
            },
        )
        return False


def get_session_access_token(session_data: Optional[dict]) -> str:
    """Resolve the Supabase access token from Redis, falling back to legacy cookies."""
    if not session_data:
        return ""

    user_id = session_data.get("user_id", "")
    if user_id:
        try:
            from core.cache import get_sync_redis_client  # noqa: PLC0415

            client = get_sync_redis_client()
            if client is not None:
                token = client.get(_session_token_key(user_id))
                if isinstance(token, bytes):
                    return token.decode("utf-8")
                if token:
                    return str(token)
        except Exception as exc:
            logger.warning(
                "Failed to read session access token.",
                extra={
                    "user_ref": user_id[:8] if user_id else "",
                    "error_type": type(exc).__name__,
                },
            )

    legacy_token = session_data.get("access_token", "")
    if legacy_token and user_id:
        store_session_access_token(user_id, legacy_token)
    return legacy_token


class SessionManager:
    """Manages encrypted session cookies"""

    SESSION_COOKIE_NAME = "sl_academy_session"
    SESSION_MAX_AGE = 60 * 60 * 4  # 4h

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
        hospital_name: Optional[str] = None,
        display_name: Optional[str] = None,
        is_focal_point: Optional[bool] = None,
    ) -> None:
        """Create encrypted session cookie"""
        now = datetime.utcnow()
        session_data = {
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
        }
        token_stored = False
        if access_token:
            token_stored = store_session_access_token(user_id, access_token)
            if not token_stored:
                session_data["access_token"] = access_token

        # Encrypt session data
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

    def get_session(self, request: Request) -> Optional[dict]:
        """Get and decrypt session data from cookie.

        Validation order:
          1. Cookie presence check.
          2. Decryption and JSON parse.
          3. Expiry check (``expires_at`` or legacy ``created_at`` + MAX_AGE).
          4. Revocation check — queries ``session_revocations`` table for any
             entry whose ``revoked_at`` is *after* the session's ``created_at``.
             The DB import is deferred (lazy) so tests can patch
             ``core.database.Database`` without special import-order tricks.
             This step is fault-tolerant: a DB error never blocks a session.
        """
        cookie_value = request.cookies.get(self.SESSION_COOKIE_NAME)

        if not cookie_value:
            return None

        try:
            # Decrypt session data
            encrypted = base64.urlsafe_b64decode(cookie_value.encode())
            decrypted = self.cipher.decrypt(encrypted)
            session_data = json.loads(decrypted.decode())

            # Check session expiration (sliding window — use expires_at if present,
            # fall back to legacy created_at + SESSION_MAX_AGE for old sessions)
            if "expires_at" in session_data:
                expires_at = datetime.fromisoformat(session_data["expires_at"])
                if datetime.utcnow() >= expires_at:
                    return None
            else:
                created_at = datetime.fromisoformat(session_data["created_at"])
                if datetime.utcnow() - created_at >= timedelta(seconds=self.SESSION_MAX_AGE):
                    return None

            legacy_token = session_data.get("access_token", "")
            if legacy_token:
                store_session_access_token(session_data.get("user_id", ""), legacy_token)
        except Exception:
            return None

        # ── Revocation check (fault-tolerant) ─────────────────────────────────
        # Lazy import so ``patch("core.database.Database")`` works in tests.
        try:
            from core.database import Database  # noqa: PLC0415

            db_client = Database.get_client()
            user_id = session_data.get("user_id", "")
            created_at_str = session_data.get("created_at", "")
            if user_id and created_at_str:
                revoc = (
                    db_client.table("session_revocations")
                    .select("revoked_at")
                    .eq("user_id", user_id)
                    .order("revoked_at", desc=True)
                    .limit(1)
                    .execute()
                )
                if revoc.data:
                    revoked_at = datetime.fromisoformat(revoc.data[0]["revoked_at"].rstrip("Z"))
                    if revoked_at > datetime.fromisoformat(created_at_str):
                        return None
        except Exception:
            pass  # Fault-tolerant: DB unreachable must not block all sessions

        return session_data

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
        legacy_token = session.get("access_token", "")
        if legacy_token and store_session_access_token(session.get("user_id", ""), legacy_token):
            session.pop("access_token", None)
        session["last_activity"] = datetime.utcnow().isoformat()
        session["expires_at"] = (
            datetime.utcnow() + timedelta(seconds=self.SESSION_MAX_AGE)
        ).isoformat()

        # Re-encrypt and set cookie
        json_data = json.dumps(session)
        encrypted = self.cipher.encrypt(json_data.encode())
        cookie_value = base64.urlsafe_b64encode(encrypted).decode()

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

        return True

    def destroy_session(self, response: Response) -> None:
        """Destroy session cookie"""
        is_prod = settings.environment == "production"
        response.delete_cookie(
            key=self.SESSION_COOKIE_NAME,
            path="/",
            secure=is_prod,
            samesite="none" if is_prod else "lax",
        )


# Global session manager instance
session_manager = SessionManager()


def get_session_safe(request: Request) -> Optional[dict]:
    try:
        return getattr(request.state, "session", None) or session_manager.get_session(request)
    except Exception:
        return None


def get_current_user(request: Request) -> dict:
    """Dependency to get current authenticated user.

    Reads from request.state.session (set by SessionValidationMiddleware),
    which supports both cookie-based sessions and Supabase JWT Bearer tokens.
    Falls back to reading the cookie directly for cases where the middleware
    is not in the stack.
    """
    session = getattr(request.state, "session", None) or session_manager.get_session(request)

    if not session:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")

    return session
