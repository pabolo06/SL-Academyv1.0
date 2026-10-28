"""Feedback authorization must hold even when the writer bypasses RLS."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import UUID

import pytest
from fastapi import HTTPException

from api.routes.lessons import FeedbackCreate, submit_lesson_feedback


LESSON_ID = UUID("44444444-4444-4444-8444-444444444444")
USER = {
    "user_id": "11111111-1111-4111-8111-111111111111",
    "hospital_id": "22222222-2222-4222-8222-222222222222",
    "role": "doctor",
}
OTHER_HOSPITAL = "33333333-3333-4333-8333-333333333333"


def admin_client(
    *,
    hospital_id=USER["hospital_id"],
    missing=False,
    deleted=False,
    track_deleted=False,
    lookup_error=False
):
    admin = MagicMock()
    query = MagicMock()
    feedback = MagicMock()
    filters = {}
    selection = []
    events = []
    row = {
        "id": str(LESSON_ID),
        "tracks.hospital_id": hospital_id,
        "deleted_at": "2026-10-01" if deleted else None,
        "tracks.deleted_at": "2026-10-01" if track_deleted else None,
    }

    def select(columns):
        selection.append(columns)
        return query

    def eq(field, value):
        filters[field] = value
        return query

    def is_null(field, value):
        assert value == "null"
        filters[field] = None
        return query

    def execute():
        events.append("lookup")
        if lookup_error:
            raise RuntimeError("database unavailable")
        found = not missing and all(row.get(k) == v for k, v in filters.items())
        return SimpleNamespace(data=[{"id": str(LESSON_ID)}] if found else [])

    def upsert(*args, **kwargs):
        events.append("write")
        return feedback

    query.select.side_effect = select
    query.eq.side_effect = eq
    query.is_.side_effect = is_null
    query.limit.return_value = query
    query.execute.side_effect = execute
    feedback.upsert.side_effect = upsert
    feedback.execute.return_value = SimpleNamespace(data=[{"id": "feedback-id"}])
    admin.table.side_effect = lambda name: {
        "lessons": query,
        "lesson_feedbacks": feedback,
    }[name]
    return SimpleNamespace(
        db=admin, feedback=feedback, filters=filters, selection=selection, events=events
    )


async def submit(admin, user=None):
    with patch("api.routes.lessons.Database.get_client", return_value=admin.db):
        return await submit_lesson_feedback(
            LESSON_ID,
            FeedbackCreate(rating=4, comment="Useful lesson"),
            current_user=USER if user is None else user,
        )


@pytest.mark.asyncio
async def test_same_hospital_feedback_uses_session_identity_after_tenant_lookup():
    admin = admin_client()
    assert await submit(admin) == {"id": "feedback-id", "rating": 4}
    assert admin.events == ["lookup", "write"]
    assert "tracks!inner(hospital_id)" in admin.selection[0]
    assert admin.filters["tracks.hospital_id"] == USER["hospital_id"]
    assert admin.filters["id"] == str(LESSON_ID)
    admin.feedback.upsert.assert_called_once_with(
        {
            "lesson_id": str(LESSON_ID),
            "user_id": USER["user_id"],
            "rating": 4,
            "comment": "Useful lesson",
        },
        on_conflict="lesson_id,user_id",
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "case", ["other_hospital", "missing", "deleted", "track_deleted"]
)
async def test_unavailable_lessons_have_same_404_without_any_feedback_write(case):
    admin = admin_client(
        hospital_id=OTHER_HOSPITAL if case == "other_hospital" else USER["hospital_id"],
        missing=case == "missing",
        deleted=case == "deleted",
        track_deleted=case == "track_deleted",
    )
    with pytest.raises(HTTPException) as error:
        await submit(admin)
    assert (error.value.status_code, error.value.detail) == (404, "Lesson not found")
    admin.feedback.upsert.assert_not_called()


@pytest.mark.asyncio
async def test_lookup_failure_does_not_allow_feedback_write():
    admin = admin_client(lookup_error=True)
    with pytest.raises(HTTPException) as error:
        await submit(admin)
    assert error.value.status_code == 500
    admin.feedback.upsert.assert_not_called()


@pytest.mark.asyncio
async def test_missing_session_hospital_cannot_use_administrative_writer():
    admin = admin_client()
    with pytest.raises(HTTPException) as error:
        await submit(admin, {"user_id": USER["user_id"], "role": "doctor"})
    assert error.value.status_code == 403
    admin.db.table.assert_not_called()
