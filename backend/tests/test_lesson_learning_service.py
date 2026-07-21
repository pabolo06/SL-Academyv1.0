"""Unit tests for the lesson learning service RPC boundary."""

from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID

from supabase import Client

from models.mandatory_campaigns import LessonCompletionCreate
from services.lesson_learning_service import LessonLearningService


LESSON_ID = UUID("44444444-4444-4444-8444-444444444444")
ATTEMPT_ID = UUID("55555555-5555-4555-8555-555555555555")


class _RpcCall:
    def __init__(self, result: dict[str, Any]) -> None:
        self.result = result

    def execute(self) -> SimpleNamespace:
        return SimpleNamespace(data=self.result)


class _Database:
    def __init__(self, result: dict[str, Any]) -> None:
        self.result = result
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def rpc(self, name: str, params: dict[str, Any]) -> _RpcCall:
        self.calls.append((name, params))
        return _RpcCall(self.result)


def _audit() -> dict[str, Any]:
    return {
        "event_type": "lesson.completed",
        "resource_type": "lesson",
        "resource_id": str(LESSON_ID),
        "created_at": "2026-07-19T12:00:00",
        "signature": "signature",
    }


def test_completion_service_uses_session_scope_and_atomic_rpc() -> None:
    db = _Database(
        {
            "replayed": False,
            "response": {
                "id": str(LESSON_ID),
                "hospital_id": "33333333-3333-4333-8333-333333333333",
                "doctor_id": "66666666-6666-4666-8666-666666666666",
                "lesson_id": str(LESSON_ID),
                "completion_method": "post_test",
                "test_attempt_id": str(ATTEMPT_ID),
                "completed_at": "2026-07-19T12:00:00Z",
                "created_at": "2026-07-19T12:00:00Z",
            },
        }
    )
    service = LessonLearningService(db=cast(Client, db))
    payload = LessonCompletionCreate.model_validate(
        {
            "lesson_id": str(LESSON_ID),
            "completion_method": "post_test",
            "test_attempt_id": str(ATTEMPT_ID),
        }
    )

    result = service.complete_lesson(
        payload=payload,
        hospital_id="33333333-3333-4333-8333-333333333333",
        doctor_id="66666666-6666-4666-8666-666666666666",
        idempotency_key="completion-key",
        endpoint="lessons:completion",
        audit=_audit(),
    )

    assert result["replayed"] is False
    name, params = db.calls[0]
    assert name == "complete_lesson_atomic"
    assert params["p_doctor_id"] == "66666666-6666-4666-8666-666666666666"
    assert params["p_hospital_id"] == "33333333-3333-4333-8333-333333333333"
    assert params["p_idempotency_key"] == "completion-key"


def test_next_lesson_service_does_not_accept_client_scope() -> None:
    db = _Database({"lesson": None})
    service = LessonLearningService(db=cast(Client, db))

    assert service.get_next_lesson(
        hospital_id="33333333-3333-4333-8333-333333333333",
        doctor_id="66666666-6666-4666-8666-666666666666",
    ) == {"lesson": None}
    name, params = db.calls[0]
    assert name == "get_mandatory_campaign_next_lesson"
    assert set(params) == {"p_hospital_id", "p_doctor_id"}
