"""
ADMIN SUPABASE CLIENT — BYPASSES ROW LEVEL SECURITY.
Only use inside routes protected by require_role('manager').
Never expose this client to user-facing data queries.
"""

from supabase import Client, create_client

from core.config import settings


def get_admin_supabase() -> Client:
    return create_client(settings.supabase_url, settings.supabase_service_key)
