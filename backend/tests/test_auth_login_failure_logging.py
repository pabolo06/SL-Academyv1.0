"""
Login failures must record the Supabase error code (OSLO-32).

The code lets us tell wrong password, unconfirmed e-mail and other causes
apart, while the client keeps receiving a generic 401 and no personal data
(e-mail, password, upstream message) reaches logs or audit records.
"""
import logging
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from unittest.mock import AsyncMock, MagicMock, patch  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402

with patch("core.database.Database") as _mD:
    _mD.get_client.return_value = MagicMock()
    _mD.get_anon_client.return_value = MagicMock()
    from fastapi.testclient import TestClient
    from main import app

from api.routes.auth import _supabase_auth_error_code, get_audit_logger  # noqa: E402
from core.database import get_anon_db  # noqa: E402
from utils.audit_logger import AuditLogger  # noqa: E402

EMAIL = "medico.teste@hospital.com"
PASSWORD = "senha-super-secreta"
AUTH_URL = "https://example.supabase.co/auth/v1/token?grant_type=password"

client = TestClient(app, raise_server_exceptions=False)


def _auth_response(status_code, body):
    return httpx.Response(
        status_code, json=body, request=httpx.Request("POST", AUTH_URL)
    )


class _FakeAsyncClient:
    def __init__(self, post_response, get_response=None):
        self.post = AsyncMock(return_value=post_response)
        self.get = AsyncMock(return_value=get_response)
        self.patch = AsyncMock()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


def _login(fake_client, audit):
    app.dependency_overrides[get_anon_db] = lambda: MagicMock()
    app.dependency_overrides[get_audit_logger] = lambda: audit
    try:
        with patch("api.routes.auth.check_login_rate_limit", new=AsyncMock()), patch(
            "api.routes.auth.httpx.AsyncClient", return_value=fake_client
        ):
            return client.post(
                "/api/auth/login/medico",
                json={"email": EMAIL, "password": PASSWORD, "accept_terms": True},
            )
    finally:
        app.dependency_overrides.clear()


def _mock_audit():
    audit = MagicMock()
    audit.log_auth_failure = AsyncMock()
    return audit


def _log_text(caplog):
    return " ".join(
        f"{record.getMessage()} {record.__dict__}" for record in caplog.records
    )


# ── Error code extraction ────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "body, expected",
    [
        (
            {"code": 400, "error_code": "invalid_credentials", "msg": "x"},
            "invalid_credentials",
        ),
        ({"code": 400, "error_code": "email_not_confirmed"}, "email_not_confirmed"),
        ({"error": "invalid_grant", "error_description": "x"}, "invalid_grant"),
        ({"error_code": "over_request_rate_limit"}, "over_request_rate_limit"),
        ({"msg": "Invalid login credentials"}, "unknown"),
        ({"error_code": f"user {EMAIL} not found"}, "unknown"),
        (["unexpected"], "unknown"),
    ],
)
def test_supabase_auth_error_code(body, expected):
    assert _supabase_auth_error_code(_auth_response(400, body)) == expected


def test_supabase_auth_error_code_non_json_body():
    response = httpx.Response(
        400, content=b"<html>bad</html>", request=httpx.Request("POST", AUTH_URL)
    )
    assert _supabase_auth_error_code(response) == "unknown"


# ── Login route ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "error_code", ["invalid_credentials", "email_not_confirmed", "user_banned"]
)
def test_login_failure_logs_upstream_code_and_stays_generic(caplog, error_code):
    audit = _mock_audit()
    fake = _FakeAsyncClient(
        _auth_response(
            400,
            {"code": 400, "error_code": error_code, "msg": f"failed for {EMAIL}"},
        )
    )

    with caplog.at_level(logging.WARNING, logger="api.routes.auth"):
        response = _login(fake, audit)

    assert response.status_code == 401
    assert response.json()["detail"] == {
        "code": "AUTH_SESSION_INVALID",
        "message": "Invalid email or password",
    }

    failure = [r for r in caplog.records if r.getMessage() == "Supabase auth failed"]
    assert len(failure) == 1
    assert failure[0].levelno == logging.WARNING
    assert failure[0].upstream_error_code == error_code
    assert failure[0].status_code == 400

    audit.log_auth_failure.assert_awaited_once()
    assert audit.log_auth_failure.await_args.kwargs["reason"] == "invalid_credentials"
    assert audit.log_auth_failure.await_args.kwargs["upstream_error_code"] == error_code

    text = _log_text(caplog)
    assert EMAIL not in text
    assert PASSWORD not in text


def test_login_upstream_5xx_logs_error_and_returns_503(caplog):
    audit = _mock_audit()
    fake = _FakeAsyncClient(_auth_response(502, {"error_code": "unexpected_failure"}))

    with caplog.at_level(logging.WARNING, logger="api.routes.auth"):
        response = _login(fake, audit)

    assert response.status_code == 503
    failure = [r for r in caplog.records if r.getMessage() == "Supabase auth failed"]
    assert failure[0].levelno == logging.ERROR
    assert failure[0].upstream_error_code == "unexpected_failure"
    audit.log_auth_failure.assert_not_awaited()


def test_login_profile_not_found_is_logged(caplog):
    audit = _mock_audit()
    fake = _FakeAsyncClient(
        _auth_response(
            200,
            {
                "access_token": "access",
                "refresh_token": "refresh",
                "user": {"id": "00000000-0000-0000-0000-0000000000aa", "email": EMAIL},
            },
        ),
        get_response=httpx.Response(
            200, json=[], request=httpx.Request("GET", "https://example.supabase.co")
        ),
    )

    with caplog.at_level(logging.WARNING, logger="api.routes.auth"):
        response = _login(fake, audit)

    assert response.status_code == 401
    rejected = [
        r
        for r in caplog.records
        if r.getMessage() == "Login rejected: profile not found"
    ]
    assert len(rejected) == 1
    assert rejected[0].reason == "profile_not_found"
    assert EMAIL not in _log_text(caplog)


# ── Audit record ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_audit_auth_failure_includes_upstream_code():
    admin = MagicMock()
    with patch("utils.audit_logger.get_admin_db", return_value=admin):
        await AuditLogger.log_auth_failure(
            reason="invalid_credentials", upstream_error_code="email_not_confirmed"
        )

    row = admin.table.return_value.insert.call_args[0][0]
    assert row["details"] == {
        "reason": "invalid_credentials",
        "upstream_error_code": "email_not_confirmed",
    }
