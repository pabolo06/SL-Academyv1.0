"""Regression tests for server-side CSRF token storage and validation."""

import json
import os
import sys
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException
from starlette.requests import Request
from starlette.responses import Response

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SUPABASE_SERVICE_KEY": "test-service-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from core.config import settings  # noqa: E402
from utils.csrf import (  # noqa: E402
    _now,
    _token_hash,
    issue_csrf_token,
    validate_csrf_token,
    validate_mutation_source,
)


SESSION = {
    "session_id": "session-csrf-1",
    "jti": "jti-csrf-1",
    "user_id": "user-1",
    "hospital_id": "hospital-1",
    "role": "manager",
}


def _request(headers: dict[str, str]) -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/admin/purge",
            "headers": [(key.lower().encode(), value.encode()) for key, value in headers.items()],
            "client": ("127.0.0.1", 1234),
        }
    )


def test_issue_csrf_token_stores_only_a_hash_and_validates_current_token() -> None:
    redis_client = MagicMock()
    redis_client.get.return_value = None
    response = Response()

    with patch("utils.csrf.get_sync_redis_client", return_value=redis_client):
        token = issue_csrf_token(SESSION, response)
        record = json.loads(redis_client.setex.call_args.args[2])
        redis_client.get.return_value = json.dumps(record)
        validate_csrf_token(SESSION, token)

    assert token not in json.dumps(record)
    assert record["current_hash"] == _token_hash(token)
    assert record["session_id"] == SESSION["session_id"]
    assert "sl_academy_csrf=" in response.headers["set-cookie"]


def test_missing_csrf_token_is_rejected_before_mutation() -> None:
    redis_client = MagicMock()
    redis_client.get.return_value = json.dumps(
        {
            "session_id": SESSION["session_id"],
            "jti": SESSION["jti"],
            "current_hash": _token_hash("valid-token"),
            "current_issued_at": _now(),
        }
    )

    with patch("utils.csrf.get_sync_redis_client", return_value=redis_client):
        with pytest.raises(HTTPException) as error:
            validate_mutation_source(
                _request({"Origin": "http://localhost:3000"}),
                SESSION,
                require_token=True,
            )

    assert error.value.status_code == 403
    assert error.value.detail["code"] == "CSRF_REJECTED"


def test_previous_csrf_token_expires_after_grace_period() -> None:
    redis_client = MagicMock()
    redis_client.get.return_value = json.dumps(
        {
            "session_id": SESSION["session_id"],
            "jti": SESSION["jti"],
            "current_hash": _token_hash("new-token"),
            "previous_hash": _token_hash("old-token"),
            "previous_issued_at": _now() - settings.csrf_previous_token_grace_seconds - 1,
        }
    )

    with patch("utils.csrf.get_sync_redis_client", return_value=redis_client):
        with pytest.raises(HTTPException) as error:
            validate_csrf_token(SESSION, "old-token")

    assert error.value.status_code == 403
    assert error.value.detail["code"] == "CSRF_TOKEN_EXPIRED"


def test_csrf_store_failure_is_exposed_as_503_for_mutation_source() -> None:
    with patch("utils.csrf.get_sync_redis_client", return_value=None):
        with pytest.raises(HTTPException) as error:
            validate_mutation_source(
                _request(
                    {
                        "Origin": "http://localhost:3000",
                        "X-CSRF-Token": "csrf-token",
                    }
                ),
                SESSION,
                require_token=True,
            )

    assert error.value.status_code == 503
    assert error.value.detail["code"] == "DEPENDENCY_UNAVAILABLE"
