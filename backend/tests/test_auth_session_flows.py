"""Focused contracts for server-side authentication sessions."""

import base64
import json
import os
import sys
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException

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

from utils.session import (  # noqa: E402
    SessionDependencyUnavailable,
    SessionManager,
    get_current_user,
)


def _session(session_id: str, jti: str | None = None) -> dict:
    created_at = datetime.utcnow().isoformat()
    value = {
        "session_id": session_id,
        "user_id": "user-1",
        "hospital_id": "hospital-1",
        "role": "doctor",
        "created_at": created_at,
    }
    if jti:
        value["jti"] = jti
    return value


def _revocation_db(rows: list[dict]) -> MagicMock:
    db = MagicMock()
    chain = (
        db.table.return_value.select.return_value.eq.return_value.order.return_value.limit
    )
    chain.return_value.execute.return_value = SimpleNamespace(data=rows)
    return db


def _request_with_cookie(manager: SessionManager, cookie: str) -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/auth/me",
            "headers": [
                (
                    b"cookie",
                    f"{manager.SESSION_COOKIE_NAME}={cookie}".encode("latin-1"),
                )
            ],
            "client": ("127.0.0.1", 1234),
        }
    )


def test_device_revocation_does_not_invalidate_another_session() -> None:
    manager = SessionManager()
    first = _session("session-1", "jti-1")
    second = _session("session-2", "jti-2")
    db = _revocation_db(
        [
            {
                "revoked_at": (datetime.utcnow() + timedelta(seconds=1)).isoformat(),
                "session_id": "session-1",
                "jti": "jti-1",
            }
        ]
    )

    with patch("core.database.Database") as database:
        database.get_client.return_value = db
        assert manager.is_session_revoked(first) is True
        assert manager.is_session_revoked(second) is False


def test_revoke_session_persists_before_removing_redis_tokens() -> None:
    manager = SessionManager()
    session = _session("session-1", "jti-1")
    db = MagicMock()
    redis_client = MagicMock()
    events: list[str] = []
    db.table.return_value.insert.return_value.execute.side_effect = (
        lambda: events.append("db")
    )
    redis_client.delete.side_effect = lambda *keys: events.append("redis")

    with (
        patch("core.database.Database") as database,
        patch("core.cache.get_sync_redis_client", return_value=redis_client),
    ):
        database.get_client.return_value = db
        manager.revoke_session(session)

    assert events == ["db", "redis"]
    redis_client.delete.assert_called_once_with(
        "session_token:session-1:access",
        "session_token:session-1:refresh",
    )


def test_session_validation_fails_closed_when_revocation_source_is_unavailable() -> (
    None
):
    manager = SessionManager()
    response = MagicMock()
    redis_client = MagicMock()
    redis_client.get.return_value = "access-token"
    with patch("core.cache.get_sync_redis_client", return_value=redis_client):
        manager.create_session(
            response=response,
            user_id="user-1",
            email="doctor@example.com",
            hospital_id="hospital-1",
            role="doctor",
            access_token="access-token",
        )
    cookie = response.set_cookie.call_args.kwargs["value"]
    request = _request_with_cookie(manager, cookie)
    broken_db = _revocation_db([])
    broken_query = (
        broken_db.table.return_value.select.return_value.eq.return_value.order.return_value.limit()
    )
    broken_query.execute.side_effect = RuntimeError("database unavailable")

    with (
        patch("core.cache.get_sync_redis_client", return_value=redis_client),
        patch("core.database.Database") as database,
    ):
        database.get_client.return_value = broken_db
        with pytest.raises(SessionDependencyUnavailable):
            manager.get_session(request)


def test_revocation_timeout_emits_metric_and_safe_alert() -> None:
    manager = SessionManager()
    session = _session("session-1", "jti-1")

    with (
        patch(
            "utils.session._run_with_timeout",
            side_effect=SessionDependencyUnavailable("timeout"),
        ),
        patch("utils.session.metrics.increment") as increment,
        patch("utils.session.security_dependency_unavailable_alert") as alert,
        patch("utils.session.logger.warning") as warning,
    ):
        with pytest.raises(SessionDependencyUnavailable):
            manager.is_session_revoked(session)

    increment.assert_called_once_with("session_revocation_failure")
    alert.assert_called_once()
    assert alert.call_args.args[0] == "session_revocation"
    assert alert.call_args.args[1].args[0] == "timeout"
    warning.assert_called_once()
    assert warning.call_args.kwargs["extra"] == {
        "error_type": "SessionDependencyUnavailable"
    }


def test_current_user_maps_revocation_dependency_failure_to_503() -> None:
    request = Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/auth/me",
            "headers": [],
            "client": ("127.0.0.1", 1234),
        }
    )

    with patch(
        "utils.session.session_manager.get_session",
        side_effect=SessionDependencyUnavailable("database unavailable"),
    ):
        with pytest.raises(HTTPException) as error:
            get_current_user(request)

    assert error.value.status_code == 503
    assert error.value.detail == "AUTH_SESSION_REVOCATION_UNAVAILABLE"
    assert error.value.headers["Retry-After"]


def test_logout_revocation_failure_does_not_delete_server_tokens() -> None:
    manager = SessionManager()
    session = _session("session-1", "jti-1")
    db = MagicMock()
    redis_client = MagicMock()
    redis_client.delete.side_effect = RuntimeError("redis unavailable")

    with (
        patch("core.database.Database") as database,
        patch("core.cache.get_sync_redis_client", return_value=redis_client),
    ):
        database.get_client.return_value = db
        with pytest.raises(SessionDependencyUnavailable):
            manager.revoke_session(session)

    db.table.return_value.insert.return_value.execute.assert_called_once()
    redis_client.delete.assert_called_once()


def test_signed_cookie_with_unsupported_role_is_not_authenticated() -> None:
    manager = SessionManager()
    response = MagicMock()
    session = manager.create_session(
        response=response,
        user_id="user-1",
        email="user@example.com",
        hospital_id="hospital-1",
        role="admin",
    )
    assert session["role"] == "admin"
    cookie = response.set_cookie.call_args.kwargs["value"]

    assert manager.get_session(_request_with_cookie(manager, cookie)) is None


def test_signed_cookie_with_invalid_identity_field_types_is_not_authenticated() -> None:
    manager = SessionManager()
    response = MagicMock()
    session = manager.create_session(
        response=response,
        user_id="user-1",
        email="user@example.com",
        hospital_id="hospital-1",
        role="doctor",
    )
    session["hospital_id"] = {"unexpected": "object"}
    cookie = manager.cipher.encrypt(json.dumps(session).encode())
    encoded_cookie = base64.urlsafe_b64encode(cookie).decode()

    assert manager.get_session(_request_with_cookie(manager, encoded_cookie)) is None


def test_signed_cookie_with_incomplete_identity_is_not_authenticated() -> None:
    manager = SessionManager()
    response = MagicMock()
    session = manager.create_session(
        response=response,
        user_id="user-1",
        email="user@example.com",
        hospital_id="hospital-1",
        role="doctor",
    )
    session.pop("email")
    cookie = manager.cipher.encrypt(json.dumps(session).encode())
    encoded_cookie = base64.urlsafe_b64encode(cookie).decode()

    assert manager.get_session(_request_with_cookie(manager, encoded_cookie)) is None


def test_signed_cookie_with_non_boolean_token_flags_is_not_authenticated() -> None:
    manager = SessionManager()
    response = MagicMock()
    session = manager.create_session(
        response=response,
        user_id="user-1",
        email="user@example.com",
        hospital_id="hospital-1",
        role="doctor",
    )
    session["has_access_token"] = "false"
    cookie = manager.cipher.encrypt(json.dumps(session).encode())
    encoded_cookie = base64.urlsafe_b64encode(cookie).decode()

    assert manager.get_session(_request_with_cookie(manager, encoded_cookie)) is None
