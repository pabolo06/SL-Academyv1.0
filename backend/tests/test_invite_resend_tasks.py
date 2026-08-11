"""Contracts for the scheduled invite resend maintenance task."""

from unittest.mock import AsyncMock, patch

from core.celery_app import celery_app
from tasks.invite_resend_tasks import cleanup_invite_resend_operations


def test_cleanup_task_is_registered_without_watcher_schedule() -> None:
    assert "tasks.invite_resend_tasks" in celery_app.conf.include
    assert "invite-resend-operational-cleanup" in celery_app.conf.beat_schedule
    assert "tasks.watcher_tasks.weekly_watcher" not in {
        item["task"] for item in celery_app.conf.beat_schedule.values()
    }


def test_cleanup_task_calls_only_persisted_operational_cleanup() -> None:
    result = {
        "released_count": 1,
        "completed_count": 1,
        "operations_deleted_count": 2,
        "idempotency_deleted_count": 2,
    }
    with patch(
        "tasks.invite_resend_tasks.invite_resend_service.run_operational_cleanup",
        new=AsyncMock(return_value=result),
    ) as cleanup:
        assert cleanup_invite_resend_operations.run() == result

    cleanup.assert_awaited_once_with()
