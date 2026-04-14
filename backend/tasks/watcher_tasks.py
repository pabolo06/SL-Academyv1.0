"""
SL Academy Platform - Watcher Celery Tasks
Periodic system-level sweep that checks all tracks for clinical guideline updates.
Replaces the former APScheduler job that was blocking the FastAPI event loop.

Schedule: configured in core/celery_app.py as a Celery Beat periodic task (weekly).
"""

import asyncio
import logging

from core.celery_app import celery_app

logger = logging.getLogger(__name__)


@celery_app.task(name="tasks.watcher_tasks.weekly_watcher", bind=True, max_retries=2)
def weekly_watcher(self):
    """
    Scans all tracks across all hospitals for clinical guideline updates.
    Capped at 10 tracks per run to respect external API rate limits.
    Individual hospital checks are still available on-demand via /api/watcher.
    """
    from services.scrapling_watcher import scrapling_watcher
    from core.database import Database

    try:
        db = Database.get_client()
        tracks_resp = (
            db.table("tracks")
            .select("id, title, hospital_id")
            .is_("deleted_at", "null")
            .execute()
        )
        tracks = tracks_resp.data or []
        if not tracks:
            logger.info("weekly_watcher: no tracks to scan")
            return {"scanned": 0}

        async def _scan_all():
            for track in tracks[:10]:
                await scrapling_watcher.check_track_updates(
                    track_id=track["id"],
                    search_term=track["title"],
                    hospital_id=track["hospital_id"],
                )

        asyncio.run(_scan_all())
        scanned = min(len(tracks), 10)
        logger.info(f"weekly_watcher: completed — scanned {scanned} tracks")
        return {"scanned": scanned}

    except Exception as exc:
        logger.error(f"weekly_watcher error: {exc}")
        raise self.retry(exc=exc, countdown=3600)  # retry in 1 hour on failure
