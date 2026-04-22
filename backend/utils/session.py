"""
SL Academy Platform - Session Management
Iron-session style encrypted cookie management for FastAPI
"""

from fastapi import Request, Response, HTTPException, status
from datetime import datetime, timedelta
from typing import Optional
import json
import base64
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from core.config import settings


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
        hospital_name: str | None = None,
        display_name: str | None = None,
        is_focal_point: bool | None = None,
    ) -> None:
        """Create encrypted session cookie"""
        now = datetime.utcnow()
        session_data = {
            "user_id": user_id,
            "email": email,
            "hospital_id": hospital_id,
            "role": role,
            "access_token": access_token,
            "hospital_name": hospital_name,
            "display_name": display_name,
            "is_focal_point": is_focal_point,
            "created_at": now.isoformat(),
            "last_activity": now.isoformat()
        }
        
        # Encrypt session data
        json_data = json.dumps(session_data)
        encrypted = self.cipher.encrypt(json_data.encode())
        cookie_value = base64.urlsafe_b64encode(encrypted).decode()
        
        # SameSite=None is required for cross-origin cookie delivery
        # (Vercel frontend → Railway backend). Must be paired with Secure=True.
        is_prod = settings.environment == "production"
        response.set_cookie(
            key=self.SESSION_COOKIE_NAME,
            value=cookie_value,
            max_age=self.SESSION_MAX_AGE,
            httponly=True,
            secure=is_prod,
            samesite="none" if is_prod else "lax",
            path="/"
        )
    
    def get_session(self, request: Request) -> Optional[dict]:
        """Get and decrypt session data from cookie"""
        cookie_value = request.cookies.get(self.SESSION_COOKIE_NAME)
        
        if not cookie_value:
            return None
        
        try:
            # Decrypt session data
            encrypted = base64.urlsafe_b64decode(cookie_value.encode())
            decrypted = self.cipher.decrypt(encrypted)
            session_data = json.loads(decrypted.decode())
            
            # Check session expiration
            created_at = datetime.fromisoformat(session_data["created_at"])
            if datetime.utcnow() - created_at >= timedelta(seconds=self.SESSION_MAX_AGE):
                return None
            
            return session_data
        except Exception:
            return None
    
    def refresh_session(self, request: Request, response: Response) -> bool:
        """Refresh session activity timestamp"""
        session = self.get_session(request)
        
        if not session:
            return False
        
        # Update last activity
        session["last_activity"] = datetime.utcnow().isoformat()
        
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
            path="/"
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


def get_session_safe(request: Request) -> dict | None:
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
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated"
        )

    return session
