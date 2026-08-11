"""
SL Academy Platform - Shared Celery Task Status Polling
Centralises AsyncResult polling so ai.py and cdss.py don't duplicate logic.
"""

import json
import logging
from typing import Any, Dict, Optional

from fastapi import HTTPException, status

logger = logging.getLogger(__name__)

_TASK_REGISTRY_PREFIX = "celery_task_owner:"
_TASK_METADATA_PREFIX = "celery_task_metadata:"
_LOCAL_TASK_OWNERS: Dict[str, str] = {}
_LOCAL_TASK_METADATA: Dict[str, Dict[str, str]] = {}


def register_task(
    task_id: str,
    owner_user_id: str,
    ttl_seconds: int = 3600,
    metadata: Optional[Dict[str, str]] = None,
) -> None:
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
    if metadata:
        _LOCAL_TASK_METADATA[task_id] = metadata

    try:
        from core.cache import get_sync_redis_client

        redis_client = get_sync_redis_client()
        if redis_client is not None:
            redis_client.setex(
                f"{_TASK_REGISTRY_PREFIX}{task_id}",
                ttl_seconds,
                owner_user_id,
            )
            if metadata:
                redis_client.setex(
                    f"{_TASK_METADATA_PREFIX}{task_id}",
                    ttl_seconds,
                    json.dumps(metadata),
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
                if isinstance(owner, bytes):
                    owner = owner.decode("utf-8")
                return str(owner)
    except Exception as exc:
        logger.debug(
            "task registry read skipped",
            extra={"task_id": task_id, "error_type": type(exc).__name__},
        )

    return _LOCAL_TASK_OWNERS.get(task_id)


def _get_registered_metadata(task_id: str) -> Dict[str, str]:
    """Return registered task metadata, if available."""
    try:
        from core.cache import get_sync_redis_client

        redis_client = get_sync_redis_client()
        if redis_client is not None:
            raw_metadata = redis_client.get(f"{_TASK_METADATA_PREFIX}{task_id}")
            if raw_metadata:
                if isinstance(raw_metadata, bytes):
                    raw_metadata = raw_metadata.decode("utf-8")
                parsed = json.loads(str(raw_metadata))
                if isinstance(parsed, dict):
                    return {str(key): str(value) for key, value in parsed.items()}
    except Exception as exc:
        logger.debug(
            "task metadata registry read skipped",
            extra={"task_id": task_id, "error_type": type(exc).__name__},
        )

    return _LOCAL_TASK_METADATA.get(task_id, {})


def _public_status(status_value: str, metadata: Dict[str, str]) -> str:
    """Map Celery internals to the public manager AI polling contract."""
    if metadata.get("status_contract") != "canonical":
        return status_value

    return {
        "PENDING": "PENDING",
        "RECEIVED": "PENDING",
        "STARTED": "STARTED",
        "PROCESSING": "STARTED",
        "RETRY": "STARTED",
        "SUCCESS": "SUCCESS",
        "FAILURE": "FAILURE",
        "REVOKED": "REVOKED",
    }.get(status_value, "STARTED")


def _safe_error_message(error: Any) -> str:
    """Return a bounded error message without payloads, tokens, or provider details."""
    text = str(error or "Task failed")
    blocked_markers = (
        "api_key",
        "token",
        "secret",
        "password",
        "payload",
        "Authorization",
    )
    if any(marker.lower() in text.lower() for marker in blocked_markers):
        return "Task failed during processing."
    return text[:240]


def poll_task(
    task_id: str,
    owner_user_id: str,
    *,
    owner_hospital_id: Optional[str] = None,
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
            "status": str,      # PENDING | STARTED | SUCCESS | FAILURE | REVOKED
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
        metadata = _get_registered_metadata(task_id)

        # New manager AI tasks use durable metadata as the authorization
        # source. The Redis/local registry is only a compatibility index.
        operation_id = metadata.get("operation_id")
        should_lookup_durable_operation = bool(
            operation_id
            or metadata.get("task_scope") == "manager_ai"
            or (require_registered and not registered_owner)
        )
        operation = None
        if should_lookup_durable_operation:
            from services.ai_task_operation_service import (
                AITaskOperationError,
                AITaskOperationService,
            )

            try:
                operation = AITaskOperationService().get_by_task_id(task_id)
            except AITaskOperationError as exc:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail={
                        "code": "ai_status_timeout",
                        "message": "AI task metadata unavailable",
                    },
                ) from exc
            if not operation and (
                operation_id or metadata.get("task_scope") == "manager_ai"
            ):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Task not found",
                )
            if operation:
                metadata = {
                    "task_scope": "manager_ai",
                    "status_contract": "canonical",
                    "hospital_id": str(operation.get("hospital_id")),
                    "operation_status": str(operation.get("status")),
                }
                registered_owner = str(operation.get("user_id"))

        registered_hospital_id = metadata.get("hospital_id")
        same_hospital_manager_task = (
            operation is None
            and metadata.get("task_scope") == "manager_ai"
            and owner_hospital_id is not None
            and registered_hospital_id == owner_hospital_id
        )

        if operation and (
            str(operation.get("user_id")) != str(owner_user_id)
            or str(operation.get("hospital_id")) != str(owner_hospital_id)
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: task belongs to another user or hospital.",
            )

        if (
            registered_owner
            and registered_owner != owner_user_id
            and not same_hospital_manager_task
        ):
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

        public_status_value = result.status
        if operation and result.status == "PENDING":
            durable_status = metadata.get("operation_status")
            if durable_status in {"STARTED", "SUCCESS", "FAILURE", "REVOKED"}:
                public_status_value = durable_status

        response: Dict[str, Any] = {
            "task_id": task_id,
            "status": _public_status(public_status_value, metadata),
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
                    response["error"] = _safe_error_message(result.result)
                except Exception:
                    response["error"] = "Unknown error occurred."

        elif result.status in {"PROCESSING", "STARTED"}:
            # Custom state set by update_state() inside the task
            response["result"] = result.info if isinstance(result.info, dict) else None

        if operation and response["status"] == "SUCCESS" and operation.get("result"):
            response["result"] = operation["result"]
        if operation and response["status"] == "FAILURE" and not response["error"]:
            response["error"] = operation.get("error_code") or "Task failed"

        return response

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error polling task {task_id}: {type(e).__name__}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve task status",
        )
