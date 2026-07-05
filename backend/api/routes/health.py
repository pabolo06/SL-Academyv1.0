"""
Health check endpoints for Railway worker and cron services.
"""

import logging
import socket
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException

from core.config import settings

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Health"])


def _is_celery_broker_reachable(broker_url: str) -> bool:
    parsed = urlparse(broker_url)
    if parsed.scheme not in {"redis", "rediss"}:
        return True

    host = parsed.hostname or "localhost"
    port = parsed.port or 6379
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except OSError:
        return False


@router.get("/healthz/worker")
async def worker_health():
    try:
        if not _is_celery_broker_reachable(settings.celery_broker_url):
            raise HTTPException(status_code=503, detail="Worker broker unavailable")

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
