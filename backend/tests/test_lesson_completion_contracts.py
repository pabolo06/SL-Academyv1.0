"""Contract and migration checks for lesson completion and next lesson."""

from pathlib import Path
from uuid import UUID

import pytest
from pydantic import ValidationError

from models.mandatory_campaigns import (
    LessonCompletionCreate,
    MandatoryNextLessonResponse,
    MandatoryNoNextLessonResponse,
)


LESSON_ID = UUID("44444444-4444-4444-8444-444444444444")
ATTEMPT_ID = UUID("55555555-5555-4555-8555-555555555555")


def test_completion_payload_forbids_client_identity_and_requires_valid_source() -> None:
    completion = LessonCompletionCreate.model_validate(
        {
            "lesson_id": str(LESSON_ID),
            "completion_method": "post_test",
            "test_attempt_id": str(ATTEMPT_ID),
        }
    )

    assert completion.lesson_id == LESSON_ID
    assert "doctor_id" not in completion.model_dump()
    assert "hospital_id" not in completion.model_dump()

    with pytest.raises(ValidationError):
        LessonCompletionCreate.model_validate(
            {
                "lesson_id": str(LESSON_ID),
                "completion_method": "lesson_marker",
                "doctor_id": str(LESSON_ID),
            }
        )


def test_next_lesson_contract_has_explicit_empty_result() -> None:
    empty = MandatoryNoNextLessonResponse.model_validate({"lesson": None})
    assert empty.model_dump() == {"lesson": None}

    response = MandatoryNextLessonResponse.model_validate(
        {
            "lesson": {
                "id": str(LESSON_ID),
                "track_id": str(LESSON_ID),
                "title": "Lesson",
                "video_url": "https://example.test/video",
                "duration_seconds": 120,
                "position": 0,
            },
            "track": {"id": str(LESSON_ID), "title": "Track"},
            "campaign_id": str(LESSON_ID),
            "applicable_due_date": "2026-07-20",
            "activated_at": "2026-07-19T12:00:00Z",
            "is_overdue": False,
            "start_url": f"/lessons/{LESSON_ID}",
        }
    )
    assert response.lesson.id == LESSON_ID
    assert response.start_url == f"/lessons/{LESSON_ID}"


def test_completion_and_next_lesson_migration_are_rpc_only_and_deterministic() -> None:
    migration_path = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "045_lesson_completion_and_next_lesson.sql"
    )
    migration = migration_path.read_text(encoding="utf-8")
    normalized = " ".join(migration.split())

    assert "CREATE OR REPLACE FUNCTION public.complete_lesson_atomic" in migration
    assert "ON CONFLICT (doctor_id, lesson_id) DO NOTHING" in migration
    assert "lesson_completion_post_test_not_approved" in migration
    assert "lesson_marker_requires_lesson_without_post_test" in migration
    assert "REVOKE EXECUTE ON FUNCTION public.complete_lesson_atomic" in migration
    assert "TO service_role" in migration
    assert (
        "CREATE OR REPLACE FUNCTION public.get_mandatory_campaign_next_lesson"
        in migration
    )
    assert "ROW_NUMBER() OVER" in migration
    assert (
        "ORDER BY applicable_due_date ASC, activated_at ASC, campaign_id ASC, lesson_id ASC"
        in normalized
    )
    assert "AND a.exited_scope_at IS NULL" in normalized
    assert "l.deleted_at IS NULL" in normalized
