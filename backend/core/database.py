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
        """Get or create Supabase client using service key (JWT format) or anon key as fallback."""
        if cls._client is None:
            key = settings.supabase_service_key
            if not _is_valid_jwt_key(key):
                # New sb_secret_ format not supported by this supabase-py version — fall back to anon key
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
    Falls back to the shared service client if no user token is present.
    """
    auth_header = request.headers.get("Authorization") or request.headers.get("authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:]
        if token:
            client = Database.get_anon_client()
            client.postgrest.auth(token)
            return client
    return Database.get_client()
