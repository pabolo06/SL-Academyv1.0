"""Weekly micro-learning recertification scan for every active hospital."""

import asyncio
import logging

from core.celery_app import celery_app
from core.database import Database
from core.task_locks import single_run_per_window
from services.micro_learning_service import micro_learning_service

logger = logging.getLogger(__name__)


@celery_app.task(name="tasks.micro_learning_tasks.scan_all_hospitals")
@single_run_per_window(window_seconds=6 * 60 * 60)  # scheduled weekly
def scan_all_hospitals() -> dict:
    """Create and resolve recertification tasks hospital by hospital.

    One hospital failing must not stop the others; the next weekly run retries.
    The scan is idempotent: pending tasks are never duplicated.
    """
    db = Database.get_client()
    hospitals = db.table("hospitals").select("id").is_("deleted_at", "null").execute().data or []

    totals = {"hospitals": len(hospitals), "failed": 0, "tasks_created": 0, "tasks_resolved": 0}
    for hospital in hospitals:
        try:
            result = asyncio.run(micro_learning_service.generate_tasks(str(hospital["id"])))
        except Exception as exc:
            totals["failed"] += 1
            logger.error(
                "Micro-learning scan failed for a hospital",
                extra={"hospital_id": hospital["id"], "error_type": type(exc).__name__},
            )
            continue
        totals["tasks_created"] += result["tasks_created"]
        totals["tasks_resolved"] += result["tasks_resolved"]

    logger.info("Weekly micro-learning scan finished", extra=totals)
    return totals
