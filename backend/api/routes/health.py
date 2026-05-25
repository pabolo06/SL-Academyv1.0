"""
Health check endpoints for Railway worker and cron services.
"""

import logging

from fastapi import APIRouter, HTTPException

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Health"])


@router.get("/healthz/worker")
async def worker_health():
    try:
        from core.celery_app import celery_app

        inspector = celery_app.control.inspect(timeout=2)
        active = inspector.active()
        if active is None:
            raise HTTPException(status_code=503, detail="Worker unavailable")
        return {"status": "ok", "workers": list(active.keys())}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Worker health check failed: {e}", exc_info=True)
        raise HTTPException(status_code=503, detail="Worker health check failed")
