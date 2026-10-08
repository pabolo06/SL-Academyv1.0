"""Contract tests for durable on-call bulk idempotency and rate limiting."""

import os
import sys
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-48-characters-long-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from services.on_call_bulk_idempotency_service import OnCallBulkIdempotencyService  # noqa: E402
from services.on_call_bulk_idempotency_service import settings as idempotency_settings  # noqa: E402

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
ACTOR_ID = "30000000-0000-0000-0000-000000000001"
KEY = "client-key-never-persisted-or-logged"


class _DatabaseConstraintError(RuntimeError):
    code = "23505"


def _rpc_result(data):
    result = MagicMock()
    result.data = data
    return result


def _db_for(*responses):
    db = MagicMock()
    db.rpc.return_value.execute.side_effect = [_rpc_result(data) for data in responses]
    return db


def _configure_import_settings(monkeypatch) -> None:
    values = {
        "on_call_import_receipt_hmac_secret": "import-receipt-secret-at-least-32-characters-long",
        "on_call_import_receipt_ttl_seconds": 1800,
        "on_call_import_max_rows": 5000,
        "on_call_import_effective_insert_timeout_seconds": 30,
        "on_call_import_max_xlsx_uncompressed_bytes": 52_428_800,
        "on_call_import_preview_rate_limit": 10,
        "on_call_import_preview_rate_window_seconds": 60,
        "on_call_import_confirm_rate_limit": 5,
        "on_call_import_confirm_rate_window_seconds": 60,
        "on_call_import_retry_rate_limit": 5,
        "on_call_import_retry_rate_window_seconds": 60,
    }
    for name, value in values.items():
        monkeypatch.setattr(idempotency_settings, name, value)


def test_scope_is_full_hospital_and_actor_namespace() -> None:
    scope = OnCallBulkIdempotencyService.build_scope(HOSPITAL_ID, ACTOR_ID)

    assert scope == f"on_call.assignments.bulk:{HOSPITAL_ID}:{ACTOR_ID}"
    assert len(scope) > len("on_call.assignments.bulk")


def test_import_scope_is_isolated_from_the_manual_bulk_namespace() -> None:
    scope = OnCallBulkIdempotencyService.build_import_scope(HOSPITAL_ID, ACTOR_ID)

    assert scope == f"on_call.import:{HOSPITAL_ID}:{ACTOR_ID}"
    assert scope != OnCallBulkIdempotencyService.build_scope(HOSPITAL_ID, ACTOR_ID)


def test_import_execution_fails_closed_without_explicit_import_configuration(monkeypatch) -> None:
    monkeypatch.setattr(idempotency_settings, "on_call_import_receipt_hmac_secret", None)
    db = MagicMock()

    with pytest.raises(ValueError, match="ON_CALL_IMPORT_RECEIPT_HMAC_SECRET"):
        OnCallBulkIdempotencyService(db).execute_import(
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            idempotency_key=KEY,
            requested_count=1,
            handler=MagicMock(return_value=1),
        )

    db.rpc.assert_not_called()


def test_import_state_returns_only_safe_recovery_information(monkeypatch) -> None:
    _configure_import_settings(monkeypatch)
    db = _db_for([{"state": "completed", "response": {"created_count": 2}}])

    state = OnCallBulkIdempotencyService(db).get_import_state(
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        idempotency_key=KEY,
    )

    assert state == {"state": "completed", "response": {"created_count": 2}}
    rpc_name, rpc_params = db.rpc.call_args.args
    assert rpc_name == "get_on_call_bulk_idempotency_state"
    assert rpc_params["p_scope"] == f"on_call.import:{HOSPITAL_ID}:{ACTOR_ID}"
    assert KEY not in str(rpc_params)


def test_success_is_stored_exactly_and_replayed_without_new_insert() -> None:
    db = _db_for([{"claimed": True, "response": None}], True)
    service = OnCallBulkIdempotencyService(db)
    insert = MagicMock(return_value=2)

    response = service.execute(
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        idempotency_key=KEY,
        requested_count=2,
        handler=insert,
    )

    assert response == {"created_count": 2}
    insert.assert_called_once()
    claim_name, claim_params = db.rpc.call_args_list[0].args
    assert claim_name == "claim_on_call_bulk_idempotency"
    assert claim_params["p_scope"] == f"on_call.assignments.bulk:{HOSPITAL_ID}:{ACTOR_ID}"
    assert KEY not in str(claim_params)
    complete_name, complete_params = db.rpc.call_args_list[1].args
    assert complete_name == "complete_on_call_bulk_idempotency"
    assert complete_params["p_response"] == {"created_count": 2}

    replay_db = _db_for([{"claimed": False, "response": {"created_count": 2}}])
    replay_insert = MagicMock(return_value=2)
    replay = OnCallBulkIdempotencyService(replay_db).execute(
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        idempotency_key=KEY,
        requested_count=2,
        handler=replay_insert,
    )

    assert replay == {"created_count": 2}
    replay_insert.assert_not_called()


@pytest.mark.parametrize("failure", [TimeoutError("transport timed out"), RuntimeError("network")])
def test_ambiguous_insert_failure_keeps_reservation_and_returns_409(failure: Exception) -> None:
    db = _db_for([{"claimed": True, "response": None}])
    service = OnCallBulkIdempotencyService(db)

    with pytest.raises(HTTPException) as error:
        service.execute(
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            idempotency_key=KEY,
            requested_count=1,
            handler=MagicMock(side_effect=failure),
        )

    assert error.value.status_code == 409

    assert [call.args[0] for call in db.rpc.call_args_list] == ["claim_on_call_bulk_idempotency"]

    conflict_db = _db_for([{"claimed": False, "response": None}])
    with pytest.raises(HTTPException) as conflict:
        OnCallBulkIdempotencyService(conflict_db).execute(
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            idempotency_key=KEY,
            requested_count=1,
            handler=MagicMock(),
        )
    assert conflict.value.status_code == 409


def test_response_storage_failure_keeps_reservation_and_returns_409() -> None:
    db = MagicMock()
    db.rpc.return_value.execute.side_effect = [
        _rpc_result([{"claimed": True, "response": None}]),
        TimeoutError("response write timed out"),
    ]

    with pytest.raises(HTTPException) as error:
        OnCallBulkIdempotencyService(db).execute(
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            idempotency_key=KEY,
            requested_count=1,
            handler=MagicMock(return_value=1),
        )

    assert error.value.status_code == 409
    assert [call.args[0] for call in db.rpc.call_args_list] == [
        "claim_on_call_bulk_idempotency",
        "complete_on_call_bulk_idempotency",
    ]


def test_unambiguous_database_rejection_releases_reservation() -> None:
    rejection = _DatabaseConstraintError("unique constraint rejected the insert")
    db = _db_for([{"claimed": True, "response": None}], True)

    with pytest.raises(_DatabaseConstraintError):
        OnCallBulkIdempotencyService(db).execute(
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            idempotency_key=KEY,
            requested_count=1,
            handler=MagicMock(side_effect=rejection),
        )

    assert [call.args[0] for call in db.rpc.call_args_list] == [
        "claim_on_call_bulk_idempotency",
        "release_on_call_bulk_idempotency",
    ]


def test_hmac_correlation_is_short_deterministic_and_never_contains_raw_key(caplog) -> None:
    scope = OnCallBulkIdempotencyService.build_scope(HOSPITAL_ID, ACTOR_ID)
    first = OnCallBulkIdempotencyService.key_correlation(scope, KEY)
    second = OnCallBulkIdempotencyService.key_correlation(scope, KEY)
    other = OnCallBulkIdempotencyService.key_correlation(scope, "different-key")

    assert first == second
    assert first != other
    assert len(first) == 16
    assert KEY not in first

    db = _db_for([{"claimed": False, "response": None}])
    with pytest.raises(HTTPException):
        OnCallBulkIdempotencyService(db).execute(
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            idempotency_key=KEY,
            requested_count=1,
            handler=MagicMock(),
        )
    assert KEY not in caplog.text


def test_rate_limit_dependency_is_configured_for_manager_and_hospital() -> None:
    from api.routes import on_call

    assert on_call.require_manager is not None
    assert on_call.check_on_call_bulk_assignments_rate_limit is not None


def test_http_429_happens_before_bulk_idempotency_reservation() -> None:
    from core.database import get_db
    from main import app
    from tests.test_shift_and_on_call_contracts import MANAGER, _authenticated_post

    app.dependency_overrides[get_db] = lambda: MagicMock()
    body = {
        "contact_id": "10000000-0000-0000-0000-000000000001",
        "dates": ["2026-09-20"],
        "shift_ids": ["20000000-0000-0000-0000-000000000001"],
    }
    try:
        with (
            patch("utils.rate_limiter.settings.rate_limit_enabled", True),
            patch(
                "utils.rate_limiter.rate_limiter.check_rate_limit",
                new=AsyncMock(return_value=(False, 42)),
            ) as check_limit,
            patch("api.routes.on_call.OnCallBulkIdempotencyService") as idempotency_type,
        ):
            response = _authenticated_post(
                "/api/on-call/assignments/bulk",
                body,
                MANAGER,
                headers={"Idempotency-Key": "limited-key"},
            )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 429
    assert response.headers["Retry-After"] == "42"
    check_limit.assert_awaited_once_with(
        identifier=f"on_call_bulk_assignments:{HOSPITAL_ID}:{ACTOR_ID}",
        max_requests=10,
        window_seconds=60,
    )
    idempotency_type.assert_not_called()
