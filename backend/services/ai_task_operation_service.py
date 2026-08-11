"""Durable operation state for manager AI tasks.

The API creates the operation before publishing to Celery.  The operation row
is the source of truth for ownership, tenancy and idempotency; the Celery
result backend is only used for task progress and result retrieval.
"""

import hashlib
import json
import logging
from typing import Any, Optional

from supabase import Client

from core.database import get_admin_db

logger = logging.getLogger(__name__)


class AITaskOperationError(RuntimeError):
    """Raised when durable operation metadata cannot be read or written."""


class AITaskOperationNotFound(ValueError):
    """Raised when a task cannot claim an operation for its tenant and task id."""


class AITaskOperationService:
    """Persistence adapter for the manager AI operation state machine."""

    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    @staticmethod
    def payload_hash(payload: dict[str, Any]) -> str:
        canonical = json.dumps(
            payload,
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
        )
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    def claim_operation(
        self,
        *,
        operation_id: str,
        task_id: str,
        user_id: str,
        hospital_id: str,
        endpoint: str,
        task_type: str,
        idempotency_key: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Create or reuse an operation atomically by scoped idempotency key."""
        try:
            response = self.db.rpc(
                "claim_ai_task_operation",
                {
                    "p_operation_id": operation_id,
                    "p_task_id": task_id,
                    "p_user_id": user_id,
                    "p_hospital_id": hospital_id,
                    "p_endpoint": endpoint,
                    "p_task_type": task_type,
                    "p_idempotency_key": idempotency_key,
                    "p_payload_hash": self.payload_hash(payload),
                    "p_payload": payload,
                },
            ).execute()
            row = self._first_row(response.data)
            if not row:
                raise AITaskOperationError("AI operation metadata was not created")
            return row
        except AITaskOperationError:
            raise
        except Exception as exc:
            logger.error(
                "AI operation metadata claim failed",
                extra={"error_type": type(exc).__name__, "endpoint": endpoint},
            )
            raise AITaskOperationError("AI operation metadata unavailable") from exc

    def mark_queued(self, operation_id: str, task_id: str) -> dict[str, Any]:
        """Move CREATED to QUEUED after Celery accepted the message."""
        return self._transition(
            operation_id=operation_id,
            expected_status="CREATED",
            next_status="QUEUED",
            task_id=task_id,
        )

    def claim_processing(
        self,
        *,
        operation_id: str,
        task_id: str,
        hospital_id: str,
    ) -> dict[str, Any]:
        """Atomically claim CREATED/QUEUED work for one operation."""
        try:
            response = self.db.rpc(
                "claim_ai_task_processing",
                {
                    "p_operation_id": operation_id,
                    "p_task_id": task_id,
                    "p_hospital_id": hospital_id,
                },
            ).execute()
            row = self._first_row(response.data)
            if not row:
                raise AITaskOperationNotFound("AI operation was not found")
            return row
        except AITaskOperationNotFound:
            raise
        except AITaskOperationError:
            raise
        except Exception as exc:
            logger.error(
                "AI operation processing claim failed",
                extra={"error_type": type(exc).__name__},
            )
            raise AITaskOperationError("AI operation metadata unavailable") from exc

    def mark_succeeded(
        self, operation_id: str, result: dict[str, Any]
    ) -> dict[str, Any]:
        return self._transition(
            operation_id=operation_id,
            expected_status="STARTED",
            next_status="SUCCESS",
            result=result,
        )

    def mark_failed(self, operation_id: str, error_code: str) -> dict[str, Any]:
        return self._transition(
            operation_id=operation_id,
            expected_status="STARTED",
            next_status="FAILURE",
            error_code=error_code,
        )

    def requeue_processing(self, operation_id: str, task_id: str) -> dict[str, Any]:
        """Release a claimed operation before Celery retries a transient failure."""
        return self._transition(
            operation_id=operation_id,
            expected_status="STARTED",
            next_status="QUEUED",
            task_id=task_id,
        )

    def get_by_task_id(self, task_id: str) -> Optional[dict[str, Any]]:
        try:
            response = (
                self.db.table("ai_task_operations")
                .select(
                    "id, user_id, hospital_id, endpoint, task_type, task_id, "
                    "status, payload, result, error_code"
                )
                .eq("task_id", task_id)
                .limit(1)
                .execute()
            )
            return self._first_row(response.data)
        except Exception as exc:
            logger.error(
                "AI operation metadata lookup failed",
                extra={"error_type": type(exc).__name__},
            )
            raise AITaskOperationError("AI operation metadata unavailable") from exc

    def reconcile_created_operation(
        self, operation_id: str, task_id: str
    ) -> dict[str, Any]:
        """Associate a previously published task without processing it twice.

        The task id is fixed before publish.  Reconciliation only changes the
        durable state to QUEUED; the task's processing claim remains the guard
        against duplicate execution if a broker retry is required.
        """
        return self.mark_queued(operation_id, task_id)

    def _transition(
        self,
        *,
        operation_id: str,
        expected_status: str,
        next_status: str,
        task_id: Optional[str] = None,
        result: Optional[dict[str, Any]] = None,
        error_code: Optional[str] = None,
    ) -> dict[str, Any]:
        try:
            response = self.db.rpc(
                "transition_ai_task_operation",
                {
                    "p_operation_id": operation_id,
                    "p_expected_status": expected_status,
                    "p_next_status": next_status,
                    "p_task_id": task_id,
                    "p_result": result,
                    "p_error_code": error_code,
                },
            ).execute()
            row = self._first_row(response.data)
            if not row:
                raise AITaskOperationError("AI operation transition was not persisted")
            return row
        except AITaskOperationError:
            raise
        except Exception as exc:
            logger.error(
                "AI operation transition failed",
                extra={
                    "error_type": type(exc).__name__,
                    "next_status": next_status,
                },
            )
            raise AITaskOperationError("AI operation metadata unavailable") from exc

    @staticmethod
    def _first_row(data: Any) -> Optional[dict[str, Any]]:
        if isinstance(data, dict):
            return data
        if isinstance(data, list) and data and isinstance(data[0], dict):
            return data[0]
        return None
