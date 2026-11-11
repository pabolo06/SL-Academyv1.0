"""Deliver durable deletion audit events independently from the deletion request."""

import logging

from core.celery_app import celery_app
from core.database import get_admin_db

logger = logging.getLogger(__name__)


@celery_app.task(name="tasks.account_deletion_tasks.deliver_audits")
def deliver_audits():
    # Database row locks coordinate overlapping beats and workers.
    result = (
        get_admin_db()
        .rpc("deliver_account_deletion_audits", {"p_limit": 100})
        .execute()
        .data[0]
    )
    log = logger.warning if result["failed_count"] else logger.info
    log("Account deletion audit delivery.", extra=result)
    return result
