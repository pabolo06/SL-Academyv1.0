"""
SL Academy — Occupational Health Cron Job
Runs weekly (0 23 * * 5) via Railway Cron Service.
Scans all active hospitals for burnout and micro-learning tasks.
"""

import asyncio
import logging
import os
import sys

# Ensure the backend root is on the path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [CRON] %(levelname)s %(message)s",
    stream=sys.stdout,
)
logger = logging.getLogger("occupational_cron")


async def main() -> None:
    from core.database import get_admin_db
    from services.burnout_analyzer import burnout_analyzer
    from services.micro_learning_service import micro_learning_service

    db = get_admin_db()

    # 1. Fetch all active hospitals (without deleted_at)
    resp = db.table("hospitals").select("id, name").is_("deleted_at", "null").execute()
    hospitals = resp.data or []

    if not hospitals:
        logger.warning("No active hospitals found. Aborting.")
        return

    logger.info(f"Starting occupational scan for {len(hospitals)} hospitals.")

    total_burnout_alerts = 0
    total_ml_tasks = 0

    for hospital in hospitals:
        h_id = hospital["id"]
        h_name = hospital.get("name", h_id)

        # ── Burnout Scan ──────────────────────────────────────────────
        try:
            results = await burnout_analyzer.analyze_hospital(h_id)
            alerts_created = sum(1 for r in results if r.get("alert_created"))
            total_burnout_alerts += alerts_created
            logger.info(
                f"[{h_name}] Burnout scan: {len(results)} doctors analysed, "
                f"{alerts_created} alerts created."
            )
        except Exception as exc:
            logger.error(f"[{h_name}] Burnout scan failed: {exc}", exc_info=True)

        # ── Micro-Learning Scan ───────────────────────────────────────
        try:
            ml_result = await micro_learning_service.generate_tasks(h_id)
            tasks_created = ml_result.get("tasks_created", 0)
            total_ml_tasks += tasks_created
            logger.info(
                f"[{h_name}] Micro-learning scan: {tasks_created} tasks generated."
            )
        except Exception as exc:
            logger.error(f"[{h_name}] Micro-learning scan failed: {exc}", exc_info=True)

    logger.info(
        f"Cron complete. "
        f"Total burnout alerts: {total_burnout_alerts} | "
        f"Total ML tasks: {total_ml_tasks}."
    )


if __name__ == "__main__":
    asyncio.run(main())
