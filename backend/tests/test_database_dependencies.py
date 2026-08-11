import os
import sys
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException
from starlette.requests import Request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _k, _v in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
}.items():
    os.environ.setdefault(_k, _v)

from core.database import Database, get_admin_db, get_db  # noqa: E402


def _request(headers: list[tuple[bytes, bytes]] | None = None) -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/protected",
            "headers": headers or [],
        }
    )


def test_get_db_without_bearer_or_session_returns_401_without_service_role():
    request = _request()

    with patch.object(Database, "get_client") as get_client:
        with pytest.raises(HTTPException) as exc_info:
            get_db(request)

    assert exc_info.value.status_code == 401
    assert exc_info.value.detail == "Not authenticated"
    get_client.assert_not_called()


def test_get_db_uses_bearer_token_with_anon_client():
    request = _request(headers=[(b"authorization", b"Bearer user-jwt")])
    client = MagicMock()

    with patch.object(Database, "get_anon_client", return_value=client):
        result = get_db(request)

    assert result is client
    client.postgrest.auth.assert_called_once_with("user-jwt")


def test_get_db_uses_session_access_token_with_anon_client():
    request = _request()
    request.state.session = {"session_id": "session-1", "has_access_token": True}
    client = MagicMock()

    with patch.object(Database, "get_anon_client", return_value=client), patch(
        "core.database.get_session_access_token", return_value="session-jwt"
    ):
        result = get_db(request)

    assert result is client
    client.postgrest.auth.assert_called_once_with("session-jwt")


def test_get_admin_db_returns_explicit_service_role_client():
    service_client = MagicMock()

    with patch.object(
        Database, "get_client", return_value=service_client
    ) as get_client:
        result = get_admin_db()

    assert result is service_client
    get_client.assert_called_once_with()
