"""
Unit tests for sliding session changes in utils/session.py.
Tests SessionManager directly; DB is mocked where needed.

The session module does `from core.database import Database` lazily inside
get_session(), so we patch `core.database.Database` (not `utils.session.Database`).
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import base64  # noqa: E402
import json  # noqa: E402
from datetime import datetime, timedelta  # noqa: E402
from unittest.mock import MagicMock, patch  # noqa: E402

import pytest  # noqa: E402

# ── Helpers ──────────────────────────────────────────────────────────────────


def _make_manager():
    """Return a fresh SessionManager with real crypto, patching only settings."""
    with patch("utils.session.settings") as mock_settings:
        mock_settings.session_secret_key = "test-session-secret-for-sliding-tests"
        mock_settings.environment = "development"
        from utils.session import SessionManager

        return SessionManager()


def _fake_response():
    """Return a minimal mock Response for set_cookie."""
    return MagicMock()


def _fake_request(cookie_value: str, manager):
    """Return a minimal mock Request carrying the given cookie value."""
    req = MagicMock()
    req.cookies = {manager.SESSION_COOKIE_NAME: cookie_value}
    return req


def _call_create_and_get_cookie(manager):
    """Create a session and return the cookie value set on the response."""
    resp = _fake_response()
    manager.create_session(
        response=resp,
        user_id="user-test",
        email="test@test.com",
        hospital_id="hosp-test",
        role="doctor",
    )
    return resp.set_cookie.call_args[1]["value"]


def _decrypt_cookie(manager, cookie_value: str) -> dict:
    """Decrypt and parse session data from a cookie value string."""
    encrypted = base64.urlsafe_b64decode(cookie_value.encode())
    decrypted = manager.cipher.decrypt(encrypted)
    return json.loads(decrypted.decode())


def _encrypt_session(manager, session_data: dict) -> str:
    """Encrypt session data into a cookie value string."""
    json_data = json.dumps(session_data)
    encrypted = manager.cipher.encrypt(json_data.encode())
    return base64.urlsafe_b64encode(encrypted).decode()


def _mock_db_no_revocations():
    """Return a mock DB that returns empty revocations."""
    mock_db = MagicMock()
    (
        mock_db.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value
    ) = MagicMock(data=[])
    return mock_db


# ── Tests ────────────────────────────────────────────────────────────────────


def test_create_session_sets_expires_at():
    """create_session must store an 'expires_at' field in the encrypted cookie."""
    manager = _make_manager()
    cookie_value = _call_create_and_get_cookie(manager)
    session_data = _decrypt_cookie(manager, cookie_value)

    assert "expires_at" in session_data, "expires_at must be present in session data"
    expires_at = datetime.fromisoformat(session_data["expires_at"])
    assert expires_at > datetime.utcnow(), "expires_at must be in the future"


def test_create_session_uses_official_cookie_security_attributes():
    manager = _make_manager()
    response = _fake_response()

    manager.create_session(
        response=response,
        user_id="user-test",
        email="test@test.com",
        hospital_id="hosp-test",
        role="doctor",
    )

    kwargs = response.set_cookie.call_args[1]
    assert kwargs["key"] == "sl_academy_session"
    assert kwargs["httponly"] is True
    assert kwargs["secure"] is False
    assert kwargs["samesite"] == "lax"
    assert kwargs["path"] == "/"


def test_create_session_stores_access_token_in_redis_not_cookie():
    """New encrypted cookies must not serialize the Supabase access token."""
    manager = _make_manager()
    redis_client = MagicMock()
    resp = _fake_response()

    with patch("core.cache.get_sync_redis_client", return_value=redis_client):
        manager.create_session(
            response=resp,
            user_id="user-test",
            email="test@test.com",
            hospital_id="hosp-test",
            role="doctor",
            access_token="supabase-token",
        )

    cookie_value = resp.set_cookie.call_args[1]["value"]
    session_data = _decrypt_cookie(manager, cookie_value)

    assert "access_token" not in session_data
    redis_client.setex.assert_called_once_with(
        f"session_token:{session_data['session_id']}:access",
        60 * 60,
        "supabase-token",
    )


def test_create_session_stores_refresh_token_in_redis_not_cookie():
    """Refresh credentials must be server-side when Redis is available."""
    manager = _make_manager()
    redis_client = MagicMock()
    resp = _fake_response()

    with patch("core.cache.get_sync_redis_client", return_value=redis_client):
        manager.create_session(
            response=resp,
            user_id="user-test",
            email="test@test.com",
            hospital_id="hosp-test",
            role="doctor",
            access_token="supabase-token",
            refresh_token="supabase-refresh-token",
        )

    cookie_value = resp.set_cookie.call_args[1]["value"]
    session_data = _decrypt_cookie(manager, cookie_value)

    assert "access_token" not in session_data
    assert "refresh_token" not in session_data
    redis_client.setex.assert_any_call(
        f"session_token:{session_data['session_id']}:access",
        60 * 60,
        "supabase-token",
    )
    # O TTL do refresh acompanha a janela da sessão (settings.session_max_age),
    # então a asserção lê a constante em vez de congelar o número.
    from utils.session import SESSION_REFRESH_TOKEN_TTL_SECONDS

    redis_client.setex.assert_any_call(
        f"session_token:{session_data['session_id']}:refresh",
        SESSION_REFRESH_TOKEN_TTL_SECONDS,
        "supabase-refresh-token",
    )


def test_create_session_fails_closed_when_redis_is_unavailable():
    """A session is never issued when server-side token storage is unavailable."""
    manager = _make_manager()
    resp = _fake_response()
    from utils.session import SessionStorageUnavailable

    with patch("core.cache.get_sync_redis_client", return_value=None):
        with pytest.raises(SessionStorageUnavailable):
            manager.create_session(
                response=resp,
                user_id="user-test",
                email="test@test.com",
                hospital_id="hosp-test",
                role="doctor",
                access_token="supabase-token",
                refresh_token="supabase-refresh-token",
            )

    resp.set_cookie.assert_not_called()


def test_get_session_rejects_legacy_cookie_tokens():
    """Legacy cookies carrying raw tokens are not accepted as sessions."""
    manager = _make_manager()
    redis_client = MagicMock()
    session_data = {
        "user_id": "user-test",
        "email": "test@test.com",
        "hospital_id": "hosp-test",
        "role": "doctor",
        "access_token": "legacy-token",
        "created_at": datetime.utcnow().isoformat(),
        "last_activity": datetime.utcnow().isoformat(),
        "expires_at": (datetime.utcnow() + timedelta(hours=1)).isoformat(),
    }
    req = _fake_request(_encrypt_session(manager, session_data), manager)

    with patch("core.cache.get_sync_redis_client", return_value=redis_client):
        with patch("core.database.Database") as mD:
            mD.get_client.return_value = _mock_db_no_revocations()
            result = manager.get_session(req)

    assert result is None
    redis_client.setex.assert_not_called()


def test_get_session_respects_expires_at():
    """get_session returns None when expires_at is in the past."""
    manager = _make_manager()
    cookie_value = _call_create_and_get_cookie(manager)
    session_data = _decrypt_cookie(manager, cookie_value)

    # Force expires_at into the past
    past = (datetime.utcnow() - timedelta(hours=1)).isoformat()
    session_data["expires_at"] = past
    expired_cookie = _encrypt_session(manager, session_data)

    req = _fake_request(expired_cookie, manager)

    # The expiry check happens BEFORE the DB revocation check, so we don't
    # strictly need to mock DB here, but do so for safety.
    with patch("core.database.Database") as mD:
        mD.get_client.return_value = _mock_db_no_revocations()
        result = manager.get_session(req)

    assert result is None, "Expired session (expires_at in past) must return None"


def test_refresh_session_extends_expires_at():
    """refresh_session must slide expires_at forward from now."""
    manager = _make_manager()
    cookie_value = _call_create_and_get_cookie(manager)
    original_session = _decrypt_cookie(manager, cookie_value)
    original_expires_at = datetime.fromisoformat(original_session["expires_at"])

    req = _fake_request(cookie_value, manager)
    resp = _fake_response()

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = _mock_db_no_revocations()
        ok = manager.refresh_session(req, resp)

    assert ok is True

    # Extract new cookie value from refresh response
    new_cookie_value = resp.set_cookie.call_args[1]["value"]
    new_session = _decrypt_cookie(manager, new_cookie_value)
    new_expires_at = datetime.fromisoformat(new_session["expires_at"])

    assert (
        new_expires_at >= original_expires_at
    ), f"refresh_session must not reduce expires_at: {new_expires_at} < {original_expires_at}"


def test_session_revocation_check_blocks_old_session():
    """get_session returns None when a revocation entry is AFTER session created_at."""
    manager = _make_manager()
    cookie_value = _call_create_and_get_cookie(manager)
    session_data = _decrypt_cookie(manager, cookie_value)

    created_at = datetime.fromisoformat(session_data["created_at"])
    # Revocation is 1 minute AFTER session creation
    revoked_at_str = (created_at + timedelta(minutes=1)).isoformat() + "Z"

    req = _fake_request(cookie_value, manager)

    with patch("core.database.Database") as mD:
        mock_db = MagicMock()
        (
            mock_db.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value
        ) = MagicMock(data=[{"revoked_at": revoked_at_str}])
        mD.get_client.return_value = mock_db
        result = manager.get_session(req)

    assert result is None, "Session created before a revocation must be blocked"


def test_session_not_blocked_when_revocation_is_older():
    """get_session returns the session when the revocation is BEFORE session created_at."""
    manager = _make_manager()
    cookie_value = _call_create_and_get_cookie(manager)
    session_data = _decrypt_cookie(manager, cookie_value)

    created_at = datetime.fromisoformat(session_data["created_at"])
    # Revocation is 1 hour BEFORE session creation
    revoked_at_str = (created_at - timedelta(hours=1)).isoformat() + "Z"

    req = _fake_request(cookie_value, manager)

    with patch("core.database.Database") as mD:
        mock_db = MagicMock()
        (
            mock_db.table.return_value.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value
        ) = MagicMock(data=[{"revoked_at": revoked_at_str}])
        mD.get_client.return_value = mock_db
        result = manager.get_session(req)

    assert result is not None, "Session created AFTER old revocation must pass"
    assert result["user_id"] == "user-test"
