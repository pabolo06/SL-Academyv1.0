"""Focused security and contract tests for the destructive purge aliases."""

import inspect
import os
import sys
from unittest.mock import AsyncMock, MagicMock, patch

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
}.items():
    os.environ.setdefault(_key, _value)

from api.routes import admin  # noqa: E402
from utils.csrf import validate_mutation_source  # noqa: E402


HOSPITAL_ID = "aaaaaaaa-0000-0000-0000-000000000001"
MANAGER = {
    "user_id": "a9e0aaaa-0000-0000-0000-000000000001",
    "hospital_id": HOSPITAL_ID,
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


def test_purge_request_is_strict_and_rejects_client_fields() -> None:
    with pytest.raises(ValidationError):
        admin.PurgeRequest(confirm=1)

    with pytest.raises(ValidationError):
        admin.PurgeRequest(confirm=True, hospital_id=HOSPITAL_ID)


def test_dry_run_allows_empty_or_false_confirmation() -> None:
    admin._require_purge_confirmation(True, None)
    admin._require_purge_confirmation(True, admin.PurgeRequest(confirm=False))


@pytest.mark.parametrize("body", [None, admin.PurgeRequest(confirm=False)])
def test_destructive_run_requires_true_confirmation(body) -> None:
    with pytest.raises(HTTPException) as error:
        admin._require_purge_confirmation(False, body)

    assert error.value.status_code == 422


def test_purge_requires_a_valid_session_tenant() -> None:
    with pytest.raises(HTTPException) as error:
        admin._get_purge_hospital_id({"role": "manager", "hospital_id": "not-a-uuid"})

    assert error.value.status_code == 403


def test_origin_and_csrf_are_required_for_purge_mutations() -> None:
    with pytest.raises(HTTPException) as missing_origin:
        validate_mutation_source(_request({}), MANAGER, require_token=True)
    assert missing_origin.value.status_code == 403

    with pytest.raises(HTTPException) as external_origin:
        validate_mutation_source(
            _request({"Origin": "https://attacker.example"}), MANAGER, require_token=True
        )
    assert external_origin.value.status_code == 403

    with patch(
        "utils.csrf.validate_csrf_token",
        side_effect=HTTPException(status_code=403, detail="CSRF token is required"),
    ):
        with pytest.raises(HTTPException) as missing_token:
            validate_mutation_source(
                _request({"Origin": "http://localhost:3000"}),
                MANAGER,
                require_token=True,
            )
    assert missing_token.value.status_code == 403

    with patch("utils.csrf.validate_csrf_token") as csrf_validator:
        validate_mutation_source(
            _request(
                {
                    "Origin": "http://localhost:3000",
                    "X-CSRF-Token": "csrf-test-token",
                }
            ),
            MANAGER,
            require_token=True,
        )
    csrf_validator.assert_called_once_with(MANAGER, "csrf-test-token")


def test_purge_handler_requires_manager_role() -> None:
    dependency = inspect.signature(admin.purge_deleted_records).parameters[
        "current_user"
    ].default.dependency
    request = _request({"Origin": "http://localhost:3000"})
    request.state.session = {**MANAGER, "role": "doctor"}
    request.state.session_source = "bearer"

    with pytest.raises(HTTPException) as error:
        dependency(request)

    assert error.value.status_code == 403


def test_both_aliases_use_the_same_protected_handler_and_response_contract() -> None:
    purge_routes = {
        route.path: route
        for route in admin.router.routes
        if route.path in {"/purge", "/purge-deleted"}
    }

    assert set(purge_routes) == {"/purge", "/purge-deleted"}
    assert purge_routes["/purge"].endpoint is purge_routes["/purge-deleted"].endpoint
    assert purge_routes["/purge"].response_model is admin.PurgeResponse
    assert purge_routes["/purge-deleted"].response_model is admin.PurgeResponse


@pytest.mark.asyncio
async def test_success_response_contains_only_the_purge_contract_fields() -> None:
    result = {
        "dry_run": False,
        "total_purged": 2,
        "purged_by_table": {"profiles": 2},
        "tables_processed": 7,
        "results": [],
        "errors": [],
    }
    with (
        patch("api.routes.admin.validate_mutation_source"),
        patch(
            "api.routes.admin.purge_service.purge_all_tables",
            new=AsyncMock(return_value=result),
        ),
        patch("utils.audit_logger.audit_logger.log_event", new=AsyncMock()),
    ):
        response = await admin.purge_deleted_records(
            request=_request({"Origin": "http://localhost:3000"}),
            body=admin.PurgeRequest(confirm=True),
            dry_run=False,
            current_user=MANAGER,
            db=MagicMock(),
        )

    assert response.model_dump() == {
        "dry_run": False,
        "total_purged": 2,
        "purged_by_table": {"profiles": 2},
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["/api/admin/purge", "/api/admin/purge-deleted"])
async def test_preview_for_both_aliases_passes_session_tenant_and_does_not_confirm_delete(
    path: str,
) -> None:
    result = {
        "dry_run": True,
        "total_purged": 3,
        "purged_by_table": {"profiles": 3},
        "tables_processed": 7,
        "results": [],
        "errors": [],
    }
    request = _request({"Origin": "http://localhost:3000"})
    request.scope["path"] = path
    db = MagicMock()

    with (
        patch("api.routes.admin.validate_mutation_source"),
        patch(
            "api.routes.admin.purge_service.purge_all_tables",
            new=AsyncMock(return_value=result),
        ) as purge_all_tables,
        patch("utils.audit_logger.audit_logger.log_event", new=AsyncMock()),
    ):
        response = await admin.purge_deleted_records(
            request=request,
            body=None,
            dry_run=True,
            current_user=MANAGER,
            db=db,
        )

    assert response.dry_run is True
    purge_all_tables.assert_awaited_once_with(
        db=db,
        hospital_id=HOSPITAL_ID,
        dry_run=True,
    )


@pytest.mark.asyncio
async def test_purge_dependency_failure_happens_before_audit_write() -> None:
    request = _request({"Origin": "http://localhost:3000"})
    audit = AsyncMock()

    with (
        patch("api.routes.admin.validate_mutation_source"),
        patch(
            "api.routes.admin.purge_service.purge_all_tables",
            new=AsyncMock(side_effect=RuntimeError("storage unavailable")),
        ),
        patch("utils.audit_logger.audit_logger.log_event", new=audit),
    ):
        with pytest.raises(HTTPException) as error:
            await admin.purge_deleted_records(
                request=request,
                body=admin.PurgeRequest(confirm=True),
                dry_run=False,
                current_user=MANAGER,
                db=MagicMock(),
            )

    assert error.value.status_code == 503
    audit.assert_not_awaited()
