"""
SL Academy Platform - Database Connection
Manages Supabase client connection
"""

from fastapi import Request
from supabase import Client, create_client

from .config import settings


def _is_valid_jwt_key(key: str) -> bool:
    """Check if a key is in the JWT format expected by supabase-py (header.payload.signature)."""
    import re

    if not key:
        return False
    return bool(re.match(r"^[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=]+\.?[A-Za-z0-9-_.+/=]*$", key))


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
    1. Authorization: Bearer header (direct API / mobile callers)
    2. Iron Session cookie's access_token (primary web app path via SessionValidationMiddleware)
    3. Service-role client fallback (health checks, unauthenticated routes that reached here)
    """
    # 1. Authorization header
    auth_header = request.headers.get("Authorization") or request.headers.get("authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:]
        if token:
            client = Database.get_anon_client()
            client.postgrest.auth(token)
            return client

    # 2. Session cookie (Iron Session stores access_token from Supabase login)
    session = getattr(request.state, "session", None)
    if session:
        token = session.get("access_token", "")
        if token:
            client = Database.get_anon_client()
            client.postgrest.auth(token)
            return client

    # 3. Service-role fallback — RLS does not apply; use only for admin/system routes
    return Database.get_client()
