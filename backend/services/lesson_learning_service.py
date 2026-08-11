"""Atomic lesson completion and deterministic mandatory-lesson selection."""

import logging
from typing import Any, Optional

from fastapi import HTTPException, status
from supabase import Client

from core.database import get_admin_db
from models.mandatory_campaigns import (
    LessonCompletionCreate,
)

logger = logging.getLogger(__name__)


class LessonLearningService:
    """Keep lesson writes and campaign reads behind explicit RPC contracts."""

    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    def complete_lesson(
        self,
        payload: LessonCompletionCreate,
        hospital_id: str,
        doctor_id: str,
        idempotency_key: str,
        endpoint: str,
        audit: dict[str, Any],
    ) -> dict[str, Any]:
        """Complete a lesson through the authorized transaction RPC."""
        params = {
            "p_hospital_id": hospital_id,
            "p_doctor_id": doctor_id,
            "p_lesson_id": str(payload.lesson_id),
            "p_completion_method": payload.completion_method.value,
            "p_test_attempt_id": (
                str(payload.test_attempt_id)
                if payload.test_attempt_id is not None
                else None
            ),
            "p_idempotency_key": idempotency_key,
            "p_endpoint": endpoint,
            "p_audit_event_type": audit["event_type"],
            "p_audit_resource_type": audit["resource_type"],
            "p_audit_resource_id": audit["resource_id"],
            "p_audit_old_value": audit.get("old_value"),
            "p_audit_new_value": audit.get("new_value"),
            "p_audit_ip_address": audit.get("ip_address"),
            "p_audit_user_agent": audit.get("user_agent"),
            "p_audit_created_at": audit["created_at"],
            "p_audit_signature": audit["signature"],
        }
        return self._execute_rpc("complete_lesson_atomic", params)

    def get_next_lesson(
        self, hospital_id: str, doctor_id: str
    ) -> Optional[dict[str, Any]]:
        """Return the database-selected next lesson for this session doctor."""
        try:
            response = self.db.rpc(
                "get_mandatory_campaign_next_lesson",
                {"p_hospital_id": hospital_id, "p_doctor_id": doctor_id},
            ).execute()
        except Exception as exc:
            logger.error(
                "Failed to select next mandatory lesson",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to select next mandatory lesson",
            ) from exc

        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        if not result:
            return None
        return result

    def _execute_rpc(
        self, function_name: str, params: dict[str, Any]
    ) -> dict[str, Any]:
        try:
            response = self.db.rpc(function_name, params).execute()
        except Exception as exc:
            self._raise_completion_error(exc)
            raise AssertionError("unreachable")

        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        if not isinstance(result, dict):
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Lesson completion returned no result",
            )
        return result

    @staticmethod
    def _raise_completion_error(exc: Exception) -> None:
        message = " ".join(
            str(value)
            for value in (
                getattr(exc, "code", ""),
                getattr(exc, "message", ""),
                getattr(exc, "details", ""),
                str(exc),
            )
        )
        error_map = {
            "lesson_completion_idempotency_key_required": (
                400,
                "Idempotency-Key is required",
            ),
            "lesson_completion_idempotency_in_progress": (
                409,
                "Request with this Idempotency-Key is still processing",
            ),
            "lesson_completion_not_found": (404, "Lesson not found"),
            "lesson_completion_wrong_hospital_or_role": (404, "Lesson not found"),
            "lesson_completion_post_test_not_approved": (
                422,
                "A completed passing post-test is required",
            ),
            "lesson_marker_requires_lesson_without_post_test": (
                422,
                "lesson_marker is only valid for lessons without a post-test",
            ),
            "lesson_completion_source_invalid": (
                422,
                "Invalid lesson completion source",
            ),
        }
        for marker, (code, detail) in error_map.items():
            if marker in message:
                raise HTTPException(status_code=code, detail=detail) from exc
        logger.error(
            "Lesson completion RPC failed",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to complete lesson",
        ) from exc
