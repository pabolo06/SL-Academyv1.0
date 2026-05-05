"""
Health check endpoints for Railway worker and cron services.
"""

from fastapi import APIRouter, HTTPException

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
        raise HTTPException(status_code=503, detail=str(e))
