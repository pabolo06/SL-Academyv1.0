"""
SL Academy Platform - Database Connection
Manages Supabase client connection
"""

from fastapi import HTTPException, Request, status
from supabase import Client, create_client

from .config import settings
from utils.session import get_session_access_token


def _is_valid_jwt_key(key: str) -> bool:
    """Check if a key is in the JWT format expected by supabase-py (header.payload.signature)."""
    import re

    if not key:
        return False
    return bool(
        re.match(r"^[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=]+\.?[A-Za-z0-9-_.+/=]*$", key)
    )


class Database:
    """Supabase database client wrapper"""

    _client: Client = None

    @classmethod
    def get_client(cls) -> Client:
        """Get or create Supabase client using service key (bypasses RLS) or anon key fallback."""
        if cls._client is None:
            key = settings.supabase_service_key
            # Accept both legacy JWT format and new sb_secret_ format.
            # Only fall back to anon when the key is missing or still the default placeholder.
            if not key or key == "placeholder":
                key = settings.supabase_anon_key
            cls._client = create_client(settings.supabase_url, key)
        return cls._client

    @classmethod
    def get_anon_client(cls) -> Client:
        """Get Supabase client with anon key (for public operations)."""
        return create_client(settings.supabase_url, settings.supabase_anon_key)


def get_db(request: Request) -> Client:
    """
    FastAPI dependency: returns a Supabase client authenticated with the
    current user's JWT so RLS policies apply correctly.

    Checks, in priority order:
    1. Session already validated by SessionValidationMiddleware.
    2. Authorization: Bearer header (direct API / mobile callers).
    Raises HTTP 401 when no authenticated JWT is available. Service-role
    access must be requested explicitly with get_admin_db().
    """
    # 1. Session token (Redis for new sessions, cookie field only for legacy sessions).
    # The middleware chooses the effective authenticated user before route
    # execution. Reusing that session first prevents stale browser-side Supabase
    # tokens from overriding the httpOnly backend session.
    session = getattr(request.state, "session", None)
    if session:
        token = get_session_access_token(session)
        if token:
            client = Database.get_anon_client()
            client.postgrest.auth(token)
            return client

    # 2. Authorization header
    auth_header = request.headers.get("Authorization") or request.headers.get(
        "authorization", ""
    )
    if auth_header.startswith("Bearer "):
        token = auth_header[7:]
        if token:
            client = Database.get_anon_client()
            client.postgrest.auth(token)
            return client

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
    )


def get_anon_db() -> Client:
    """FastAPI dependency: return an unauthenticated Supabase anon client."""
    return Database.get_anon_client()


def get_admin_db() -> Client:
    """
    Return the Supabase service-role client.

    This bypasses Row Level Security. Use only in explicitly administrative
    routes or trusted system tasks where tenancy and authorization checks are
    enforced by application code before querying or mutating data.
    """
    return Database.get_client()
