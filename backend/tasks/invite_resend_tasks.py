"""Operational maintenance for pending invite resend reservations."""

import asyncio
import logging

from celery.exceptions import MaxRetriesExceededError

from core.celery_app import celery_app
from core.task_locks import single_run_per_window
from services.invite_resend_service import InviteResendError, invite_resend_service

logger = logging.getLogger(__name__)


@celery_app.task(
    name="tasks.invite_resend_tasks.cleanup_invite_resend_operations",
    bind=True,
    max_retries=3,
)
@single_run_per_window(window_seconds=10 * 60)  # scheduled every 15 min
def cleanup_invite_resend_operations(self):
    """Recover leases and prune terminal resend data without calling Auth."""
    try:
        result = asyncio.run(invite_resend_service.run_operational_cleanup())
        logger.info(
            "Invite resend operational cleanup completed.",
            extra={
                "released_count": result["released_count"],
                "completed_count": result["completed_count"],
                "operations_deleted_count": result["operations_deleted_count"],
                "idempotency_deleted_count": result["idempotency_deleted_count"],
            },
        )
        return result
    except InviteResendError as exc:
        logger.error(
            "Invite resend operational cleanup failed.",
            extra={"error_code": exc.code},
        )
        try:
            raise self.retry(
                exc=RuntimeError("invite_resend_cleanup_unavailable"), countdown=300
            )
        except MaxRetriesExceededError:
            raise RuntimeError("invite_resend_cleanup_unavailable") from exc
    except Exception as exc:
        logger.error(
            "Invite resend operational cleanup failed unexpectedly.",
            extra={"error_type": type(exc).__name__},
        )
        try:
            raise self.retry(
                exc=RuntimeError("invite_resend_cleanup_failed"), countdown=300
            )
        except MaxRetriesExceededError:
            raise RuntimeError("invite_resend_cleanup_failed") from exc
