"""
SL Academy Platform - Shared Celery Task Status Polling
Centralises AsyncResult polling so ai.py and cdss.py don't duplicate logic.
"""

import logging
from typing import Any, Dict, Optional

from fastapi import HTTPException, status

logger = logging.getLogger(__name__)

_TASK_REGISTRY_PREFIX = "celery_task_owner:"
_LOCAL_TASK_OWNERS: Dict[str, str] = {}


def register_task(task_id: str, owner_user_id: str, ttl_seconds: int = 3600) -> None:
    """Register a queued task owner for status polling and unknown-task detection.

    Redis is used when available so API processes share the same registry. The
    in-memory fallback keeps local tests and development functional when Redis
    is not configured.

    Args:
        task_id: Celery task identifier returned by ``delay``/``apply_async``.
        owner_user_id: Authenticated user that queued the task.
        ttl_seconds: Registry lifetime, aligned with Celery ``result_expires``.
    """
    _LOCAL_TASK_OWNERS[task_id] = owner_user_id

    try:
        from core.cache import get_sync_redis_client

        redis_client = get_sync_redis_client()
        if redis_client is not None:
            redis_client.setex(
                f"{_TASK_REGISTRY_PREFIX}{task_id}",
                ttl_seconds,
                owner_user_id,
            )
    except Exception as exc:
        logger.debug(
            "task registry write skipped",
            extra={"task_id": task_id, "error_type": type(exc).__name__},
        )


def _get_registered_owner(task_id: str) -> Optional[str]:
    """Return the registered owner for a queued task, if known."""
    try:
        from core.cache import get_sync_redis_client

        redis_client = get_sync_redis_client()
        if redis_client is not None:
            owner = redis_client.get(f"{_TASK_REGISTRY_PREFIX}{task_id}")
            if owner:
                return str(owner)
    except Exception as exc:
        logger.debug(
            "task registry read skipped",
            extra={"task_id": task_id, "error_type": type(exc).__name__},
        )

    return _LOCAL_TASK_OWNERS.get(task_id)


def poll_task(
    task_id: str,
    owner_user_id: str,
    *,
    require_registered: bool = False,
) -> Dict[str, Any]:
    """
    Poll the status of a Celery background task and return a consistent shape.

    Ownership check: if the task result contains a ``user_id`` key in its
    metadata, it must match *owner_user_id*.  Tasks that do not embed a
    ``user_id`` (e.g. embedding tasks queued by managers) skip the check.

    Returns:
        {
            "task_id": str,
            "status": str,      # PENDING | PROCESSING | SUCCESS | FAILURE | RETRY
            "result": Any,      # populated on SUCCESS / PROCESSING
            "error": str | None # populated on FAILURE
        }

    Raises:
        HTTPException 403 — ownership mismatch.
        HTTPException 500 — unexpected error reading task state.
    """
    from celery.result import AsyncResult

    from core.celery_app import celery_app

    try:
        registered_owner = _get_registered_owner(task_id)
        if registered_owner and registered_owner != owner_user_id:
            logger.warning(
                f"Ownership mismatch for task {task_id}: "
                f"owner={owner_user_id}, registered_owner={registered_owner}"
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: task belongs to another user.",
            )

        result = AsyncResult(task_id, app=celery_app)

        if require_registered and not registered_owner and result.status == "PENDING":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Task not found",
            )

        response: Dict[str, Any] = {
            "task_id": task_id,
            "status": result.status,
            "result": None,
            "error": None,
        }

        if result.ready():
            if result.successful():
                task_result = result.result

                # Ownership check — only when the result carries user metadata.
                if isinstance(task_result, dict) and "user_id" in task_result:
                    if task_result["user_id"] != owner_user_id:
                        logger.warning(
                            f"Ownership mismatch for task {task_id}: "
                            f"owner={owner_user_id}, result.user_id={task_result['user_id']}"
                        )
                        raise HTTPException(
                            status_code=status.HTTP_403_FORBIDDEN,
                            detail="Access denied: task belongs to another user.",
                        )

                response["result"] = task_result
            else:
                try:
                    response["error"] = str(result.result)
                except Exception:
                    response["error"] = "Unknown error occurred."

        elif result.status == "PROCESSING":
            # Custom state set by update_state() inside the task
            response["result"] = result.info if isinstance(result.info, dict) else None

        return response

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error polling task {task_id}: {type(e).__name__}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve task status",
        )
