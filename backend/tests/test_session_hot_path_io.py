"""Regression guard for Redis round-trips on the authenticated hot path.

Every authenticated request runs ``get_session`` and then
``_ensure_session_access_token``. Both used to read the access *and* refresh
keys unconditionally, so a healthy session paid four Redis reads before the
route did any work. These tests pin the reduced counts so the redundant reads
cannot silently come back.
"""

import asyncio
import base64
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SUPABASE_SERVICE_KEY": "test-service-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from starlette.requests import Request  # noqa: E402

from middleware.auth import SessionValidationMiddleware  # noqa: E402
from utils.session import session_manager  # noqa: E402


def _b64url(payload: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(payload).encode()).rstrip(b"=").decode()


def _access_token(expires_in_hours: int) -> str:
    exp = int(
        (datetime.now(timezone.utc) + timedelta(hours=expires_in_hours)).timestamp()
    )
    header = _b64url({"alg": "HS256", "typ": "JWT"})
    body = _b64url({"exp": exp, "sub": "user-1", "session_id": "jti-1"})
    return f"{header}.{body}.signature"


def _session_cookie() -> str:
    now = datetime.utcnow()
    session_data = {
        "session_id": "sess-hot-path",
        "user_id": "user-1",
        "email": "doctor@example.test",
        "hospital_id": "hospital-1",
        "role": "manager",
        "created_at": now.isoformat(),
        "last_activity": now.isoformat(),
        "expires_at": (now + timedelta(hours=4)).isoformat(),
        "has_access_token": True,
        "has_refresh_token": True,
    }
    encrypted = session_manager.cipher.encrypt(json.dumps(session_data).encode())
    return base64.urlsafe_b64encode(encrypted).decode()


def _request(cookie: str) -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/manager/teams",
            "headers": [(b"cookie", f"sl_academy_session={cookie}".encode())],
            "client": ("127.0.0.1", 1234),
            "state": {},
        }
    )


class _CountingRedis:
    """Redis double that records every key read."""

    def __init__(self, token: str) -> None:
        self.token = token
        self.reads: list[str] = []

    def get(self, key):
        self.reads.append(key)
        return self.token


class _NoRevocations:
    def table(self, _name):
        return self

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def is_(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def execute(self):
        return MagicMock(data=[])


def test_get_session_does_not_read_the_refresh_key_when_access_key_exists() -> None:
    redis_client = _CountingRedis(_access_token(3))

    with (
        patch("core.cache.get_sync_redis_client", return_value=redis_client),
        patch("core.database.Database.get_client", return_value=_NoRevocations()),
    ):
        session = session_manager.get_session(_request(_session_cookie()))

    assert session is not None
    # Presence of the access key already proves a server-side token exists.
    assert len(redis_client.reads) == 1
    assert not any("refresh" in key for key in redis_client.reads)


def test_healthy_access_token_skips_the_refresh_key_read() -> None:
    redis_client = _CountingRedis(_access_token(3))
    middleware = SessionValidationMiddleware(app=MagicMock())
    session = {
        "session_id": "sess-hot-path",
        "user_id": "user-1",
        "has_access_token": True,
        "has_refresh_token": True,
    }

    with patch("core.cache.get_sync_redis_client", return_value=redis_client):
        result, updated = asyncio.run(middleware._ensure_session_access_token(session))

    assert result is session
    assert updated is False
    assert len(redis_client.reads) == 1
    assert not any("refresh" in key for key in redis_client.reads)


class _AccessOnlyRedis(_CountingRedis):
    """Serves the access key but reports the refresh key as missing."""

    def get(self, key):
        self.reads.append(key)
        return "" if "refresh" in key else self.token


def test_expiring_access_token_still_reads_the_refresh_key() -> None:
    # The saved round-trip must not cost the refresh path its token: an expiring
    # access token with no refresh token has to invalidate the session.
    redis_client = _AccessOnlyRedis(_access_token(0))
    middleware = SessionValidationMiddleware(app=MagicMock())
    session = {
        "session_id": "sess-hot-path",
        "user_id": "user-1",
        "has_access_token": True,
        "has_refresh_token": True,
    }

    with patch("core.cache.get_sync_redis_client", return_value=redis_client):
        result, updated = asyncio.run(middleware._ensure_session_access_token(session))

    assert result is None
    assert updated is False
    assert any("refresh" in key for key in redis_client.reads)
