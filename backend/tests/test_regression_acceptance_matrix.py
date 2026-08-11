"""Acceptance matrix for the backend regression sprint security boundaries."""

import inspect
import json
import os
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SUPABASE_SERVICE_KEY": "test-service-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from api.routes import admin  # noqa: E402
from models.ai import (  # noqa: E402
    ManagerAIInterventionSuggestionRequest,
    ManagerAIPatternSummaryRequest,
)
from utils.csrf import _now, _token_hash  # noqa: E402


HOSPITAL_ID = "aaaaaaaa-0000-0000-0000-000000000001"
MANAGER = {
    "user_id": "a9e0aaaa-0000-0000-0000-000000000001",
    "hospital_id": HOSPITAL_ID,
    "role": "manager",
    "session_id": "purge-session-acceptance",
    "jti": "purge-jti-acceptance",
}


def _request(path: str, headers: dict[str, str], body: bytes = b"") -> Request:
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": path,
            "headers": [
                (key.lower().encode(), value.encode()) for key, value in headers.items()
            ],
            "client": ("127.0.0.1", 1234),
        }
    )

    async def receive() -> dict:
        return {"type": "http.request", "body": body, "more_body": False}

    request._receive = receive
    return request


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/api/admin/purge", "/api/admin/purge-deleted"])
async def test_each_purge_alias_treats_absent_body_as_preview_input(path: str) -> None:
    request = _request(path, {"Origin": "http://localhost:3000"})

    body = await admin._parse_purge_body(request, _current_user=MANAGER)

    assert body is None


@pytest.mark.parametrize("path", ["/api/admin/purge", "/api/admin/purge-deleted"])
@pytest.mark.parametrize(
    "headers,expected_code",
    [
        ({}, "CSRF_REJECTED"),
        ({"Origin": "https://attacker.example"}, "CSRF_REJECTED"),
        ({"Origin": "http://localhost:3000"}, "CSRF_REJECTED"),
        (
            {
                "Origin": "http://localhost:3000",
                "X-CSRF-Token": "expired-acceptance-token",
            },
            "CSRF_TOKEN_EXPIRED",
        ),
    ],
)
def test_each_purge_alias_rejects_source_failures_before_mutation(
    path: str, headers: dict[str, str], expected_code: str
) -> None:
    request = _request(path, headers)
    purge = AsyncMock()

    expired_record = {
        "session_id": MANAGER["session_id"],
        "jti": MANAGER["jti"],
        "current_hash": _token_hash("expired-acceptance-token"),
        "current_issued_at": _now() - 3601,
    }

    with (
        patch("api.routes.admin.purge_service.purge_all_tables", new=purge),
        patch("utils.csrf.get_sync_redis_client") as redis_factory,
    ):
        redis_factory.return_value.get.return_value = json.dumps(expired_record)
        with pytest.raises(HTTPException) as error:
            admin._require_purge_access(request, MANAGER)

    assert error.value.status_code == 403
    assert error.value.detail["code"] == expected_code
    purge.assert_not_called()


@pytest.mark.parametrize(
    "model,kwargs",
    [
        (
            ManagerAIInterventionSuggestionRequest,
            {"source_type": "cockpit", "hospital_id": HOSPITAL_ID},
        ),
        (
            ManagerAIPatternSummaryRequest,
            {"source_type": "cockpit", "hospital_id": HOSPITAL_ID},
        ),
        (admin.UpdateUserRequest, {"role": "doctor", "hospital_id": HOSPITAL_ID}),
        (admin.PurgeRequest, {"confirm": True, "hospital_id": HOSPITAL_ID}),
    ],
)
def test_client_cannot_supply_hospital_id_to_regression_payloads(model, kwargs) -> None:
    with pytest.raises(ValidationError):
        model(**kwargs)


def test_security_migrations_keep_sensitive_state_server_only() -> None:
    repository_root = Path(__file__).resolve().parents[2]
    revocations = (
        repository_root / "supabase/migrations/032_session_revocations.sql"
    ).read_text(encoding="utf-8")
    persistence = (
        repository_root / "supabase/migrations/055_security_persistence_foundation.sql"
    ).read_text(encoding="utf-8")
    ai_operations = (
        repository_root / "supabase/migrations/057_ai_task_operations.sql"
    ).read_text(encoding="utf-8")

    assert "ALTER TABLE session_revocations ENABLE ROW LEVEL SECURITY" in revocations
    assert (
        "ALTER TABLE public.account_deletion_operations ENABLE ROW LEVEL SECURITY"
        in persistence
    )
    assert (
        "ALTER TABLE public.ai_task_operations ENABLE ROW LEVEL SECURITY"
        in ai_operations
    )
    assert "USING (false) WITH CHECK (false)" in ai_operations
    assert "REVOKE ALL ON FUNCTION public.claim_ai_task_operation" in ai_operations


def test_purge_ai_and_admin_queries_use_authoritative_hospital_scope() -> None:
    from api.routes.ai import _queue_manager_ai_task
    from utils.purge_deleted import PurgeService

    purge_source = inspect.getsource(PurgeService.purge_table)
    ai_source = inspect.getsource(_queue_manager_ai_task)
    admin_source = inspect.getsource(admin.list_users)

    assert ".eq(hospital_filter_column, str(hospital_id))" in purge_source
    assert 'hospital_id=str(current_user["hospital_id"])' in ai_source
    assert 'args=[operation_id, str(current_user["hospital_id"]), payload]' in ai_source
    assert 'hospital_id = current_user["hospital_id"]' in admin_source
    assert '.eq("hospital_id", hospital_id)' in admin_source
    assert "hospital_id = body" not in inspect.getsource(admin.purge_deleted_records)
