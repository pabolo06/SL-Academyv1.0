"""Focused tests for durable, non-blocking manager AI queue contracts."""

import asyncio
import os
import sys
import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException
from pydantic import BaseModel

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from api.routes.ai import (  # noqa: E402
    _queue_manager_ai_task,
    _require_idempotency_key,
    _run_with_timeout,
)
from middleware.error_handler import _detail_parts  # noqa: E402
from services.ai_task_operation_service import (  # noqa: E402
    AITaskOperationNotFound,
    AITaskOperationService,
)
from utils.celery_status import _public_status  # noqa: E402


class _FakeDb:
    def __init__(self, data):
        self.data = data
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=self.data))


def test_payload_hash_is_stable_for_object_key_order() -> None:
    first = AITaskOperationService.payload_hash(
        {"source_type": "cockpit", "factors": []}
    )
    second = AITaskOperationService.payload_hash(
        {"factors": [], "source_type": "cockpit"}
    )

    assert first == second


def test_claim_operation_passes_scoped_idempotency_metadata() -> None:
    db = _FakeDb(
        {
            "operation_id": "operation-1",
            "operation_status": "CREATED",
            "operation_task_id": "task-1",
            "idempotency_conflict": False,
        }
    )
    service = AITaskOperationService(db=db)

    result = service.claim_operation(
        operation_id="operation-1",
        task_id="task-1",
        user_id="user-1",
        hospital_id="hospital-1",
        endpoint="/api/ai/manager/intervention-suggestions",
        task_type="manager_intervention_suggestion",
        idempotency_key="request-1",
        payload={"source_type": "cockpit", "factors": []},
    )

    assert result["operation_task_id"] == "task-1"
    name, params = db.calls[0]
    assert name == "claim_ai_task_operation"
    assert params["p_user_id"] == "user-1"
    assert params["p_hospital_id"] == "hospital-1"
    assert params["p_idempotency_key"] == "request-1"


def test_canonical_status_maps_processing_and_retry_to_started() -> None:
    metadata = {"status_contract": "canonical"}

    assert _public_status("PENDING", metadata) == "PENDING"
    assert _public_status("PROCESSING", metadata) == "STARTED"
    assert _public_status("RETRY", metadata) == "STARTED"
    assert _public_status("SUCCESS", metadata) == "SUCCESS"
    assert _public_status("REVOKED", metadata) == "REVOKED"


def test_legacy_status_contract_remains_unchanged() -> None:
    assert _public_status("PROCESSING", {"task_scope": "manager_ai"}) == "PROCESSING"


def test_validation_timeout_returns_408_without_blocking_event_loop() -> None:
    async def slow_operation() -> None:
        await _run_with_timeout(
            lambda: asyncio.run(asyncio.sleep(0.2)),
            0.01,
            "ai_validation_timeout",
        )

    with pytest.raises(HTTPException) as error:
        asyncio.run(slow_operation())

    assert error.value.status_code == 408
    assert error.value.detail["code"] == "ai_validation_timeout"


def test_metadata_service_transition_is_explicitly_rpc_backed() -> None:
    db = _FakeDb(
        {
            "operation_id": "operation-1",
            "operation_status": "QUEUED",
            "operation_task_id": "task-1",
            "updated": True,
        }
    )
    result = AITaskOperationService(db=db).mark_queued("operation-1", "task-1")

    assert result["updated"] is True
    assert db.calls[0][0] == "transition_ai_task_operation"


def test_processing_retry_releases_operation_to_queue() -> None:
    db = _FakeDb(
        {
            "operation_id": "operation-1",
            "operation_status": "QUEUED",
            "operation_task_id": "task-1",
            "updated": True,
        }
    )

    result = AITaskOperationService(db=db).requeue_processing("operation-1", "task-1")

    assert result["operation_status"] == "QUEUED"
    assert db.calls[0][1]["p_expected_status"] == "STARTED"
    assert db.calls[0][1]["p_next_status"] == "QUEUED"


def test_missing_processing_claim_is_a_permanent_tenant_mismatch() -> None:
    db = _FakeDb(None)

    with pytest.raises(AITaskOperationNotFound):
        AITaskOperationService(db=db).claim_processing(
            operation_id="operation-1",
            task_id="task-1",
            hospital_id="hospital-2",
        )


@pytest.mark.asyncio
async def test_blocking_validation_adapter_does_not_block_another_coroutine() -> None:
    heartbeat = asyncio.Event()

    async def other_request() -> None:
        await asyncio.sleep(0.01)
        heartbeat.set()

    await asyncio.gather(
        _run_with_timeout(lambda: time.sleep(0.08), 1, "ai_validation_timeout"),
        other_request(),
    )

    assert heartbeat.is_set()


def test_idempotency_key_is_required_and_bounded() -> None:
    with pytest.raises(HTTPException) as missing:
        _require_idempotency_key(None)
    assert missing.value.status_code == 400
    assert missing.value.detail["code"] == "REQUEST_VALIDATION_ERROR"

    with pytest.raises(HTTPException) as oversized:
        _require_idempotency_key("x" * 256)
    assert oversized.value.status_code == 422
    assert oversized.value.detail["code"] == "REQUEST_VALIDATION_ERROR"


def test_validation_and_enqueue_timeout_codes_are_distinct() -> None:
    with pytest.raises(HTTPException) as validation:
        asyncio.run(
            _run_with_timeout(lambda: time.sleep(0.05), 0.001, "ai_validation_timeout")
        )
    assert validation.value.status_code == 408
    assert validation.value.detail["code"] == "ai_validation_timeout"

    with pytest.raises(HTTPException) as enqueue:
        asyncio.run(
            _run_with_timeout(lambda: time.sleep(0.05), 0.001, "ai_queue_timeout")
        )
    assert enqueue.value.status_code == 503
    assert enqueue.value.detail["code"] == "ai_queue_timeout"


def test_error_handler_preserves_controlled_ai_timeout_codes() -> None:
    assert _detail_parts(400, {"code": "IDEMPOTENCY_KEY_REQUIRED"})[0] == (
        "REQUEST_VALIDATION_ERROR"
    )
    assert _detail_parts(422, {"code": "IDEMPOTENCY_KEY_TOO_LONG"})[0] == (
        "REQUEST_VALIDATION_ERROR"
    )
    assert _detail_parts(503, {"code": "ai_queue_timeout"})[0] == "ai_queue_timeout"
    assert _detail_parts(503, {"code": "ai_metadata_timeout"})[0] == "ai_queue_timeout"
    assert (
        _detail_parts(503, {"code": "ai_status_timeout"})[0] == "AI_QUEUE_UNAVAILABLE"
    )
    assert _detail_parts(408, {"code": "ai_validation_timeout"})[0] == (
        "ai_validation_timeout"
    )


def test_reconciliation_reuses_the_fixed_task_id() -> None:
    db = _FakeDb(
        {
            "operation_id": "operation-1",
            "operation_status": "QUEUED",
            "operation_task_id": "task-fixed",
            "updated": True,
        }
    )

    result = AITaskOperationService(db=db).reconcile_created_operation(
        "operation-1", "task-fixed"
    )

    assert result["operation_task_id"] == "task-fixed"
    assert db.calls[0][1]["p_task_id"] == "task-fixed"


class _SuggestionPayload(BaseModel):
    source_type: str = "cockpit"


def test_idempotency_conflict_is_returned_before_enqueue() -> None:
    operation_service = MagicMock()
    operation_service.claim_operation.return_value = {
        "operation_id": "operation-1",
        "operation_task_id": "task-1",
        "operation_status": "CREATED",
        "idempotency_conflict": True,
    }
    task = MagicMock()

    def validate() -> None:
        return None

    with patch("api.routes.ai.AITaskOperationService", return_value=operation_service):
        with pytest.raises(HTTPException) as error:
            asyncio.run(
                _queue_manager_ai_task(
                    request_data=_SuggestionPayload(),
                    current_user={"user_id": "user-1", "hospital_id": "hospital-1"},
                    task_type="manager_intervention_suggestion",
                    endpoint="/api/ai/manager/intervention-suggestions",
                    idempotency_key="idem-1",
                    task=task,
                    validate=validate,
                )
            )

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "IDEMPOTENCY_KEY_REUSED"
    task.apply_async.assert_not_called()
