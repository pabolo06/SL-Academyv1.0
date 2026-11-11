"""Persistence helpers for the idempotent account deletion saga."""

import logging
from typing import Optional

from supabase import Client

logger = logging.getLogger(__name__)


class AccountDeletionDependencyUnavailable(RuntimeError):
    """Raised when the operation state cannot be read or persisted."""


class AccountDeletionInProgress(RuntimeError):
    """Raised when another request already owns the deletion operation."""


def _confirm_audit_rpc(db: Client, name: str, payload: dict) -> None:
    try:
        if db.rpc(name, payload).execute().data is not True:
            raise AccountDeletionDependencyUnavailable("Deletion audit not confirmed")
    except Exception as exc:
        raise AccountDeletionDependencyUnavailable(
            "Deletion audit unavailable"
        ) from exc


def prepare_account_deletion_audit(
    db: Client, operation_id: str, hospital_id: str
) -> None:
    _confirm_audit_rpc(
        db,
        "prepare_account_deletion_audit",
        {
            "p_operation_id": operation_id,
            "p_hospital_id": hospital_id,
        },
    )


def complete_account_deletion_with_audit(
    db: Client, operation_id: str, attempts: int, doubts: int, anonymized: int
) -> None:
    _confirm_audit_rpc(
        db,
        "complete_account_deletion_with_audit",
        {
            "p_operation_id": operation_id,
            "p_test_attempts_deleted": attempts,
            "p_doubts_deleted": doubts,
            "p_doubts_anonymized": anonymized,
        },
    )


def record_account_deletion_cleanup(
    db: Client, operation_id: str, attempts: int, doubts: int, anonymized: int
) -> None:
    _confirm_audit_rpc(
        db,
        "record_account_deletion_cleanup",
        {
            "p_operation_id": operation_id,
            "p_test_attempts_deleted": attempts,
            "p_doubts_deleted": doubts,
            "p_doubts_anonymized": anonymized,
        },
    )


def _first_row(response: object) -> Optional[dict]:
    data = getattr(response, "data", None)
    if isinstance(data, list):
        return data[0] if data else None
    return data if isinstance(data, dict) else None


def claim_account_deletion(db: Client, user_id: str) -> dict:
    """Claim the single non-terminal operation for a user.

    The migration's security-definer function locks the user operation and
    prevents concurrent requests from starting a second saga.
    """
    try:
        response = db.rpc(
            "claim_account_deletion_operation", {"p_user_id": user_id}
        ).execute()
        operation = _first_row(response)
        if not operation:
            raise AccountDeletionDependencyUnavailable(
                "Deletion operation was not claimed"
            )
        normalized = {
            "id": operation.get("operation_id") or operation.get("id"),
            "user_id": operation.get("operation_user_id") or operation.get("user_id"),
            "status": operation.get("operation_status") or operation.get("status"),
            "claimed": operation.get("claimed"),
            "last_error_code": operation.get("error_code")
            or operation.get("last_error_code"),
        }
        if not normalized.get("claimed") and normalized.get("status") == "processing":
            raise AccountDeletionInProgress
        return normalized
    except AccountDeletionInProgress:
        raise
    except Exception as exc:
        logger.error(
            "Account deletion operation persistence failed.",
            extra={"error_type": type(exc).__name__},
        )
        raise AccountDeletionDependencyUnavailable(
            "Account deletion operation unavailable"
        ) from exc


def mark_account_deletion(
    db: Client,
    operation_id: str,
    status: str,
    last_error_code: Optional[str] = None,
) -> None:
    """Persist a stable terminal or recoverable saga state."""
    try:
        response = (
            db.table("account_deletion_operations")
            .update({"status": status, "last_error_code": last_error_code})
            .eq("id", operation_id)
            .select("id,status")
            .execute()
        )
        operation = _first_row(response)
        if not operation or operation.get("status") != status:
            raise AccountDeletionDependencyUnavailable(
                "Account deletion operation state was not confirmed"
            )
    except Exception as exc:
        logger.error(
            "Account deletion operation state update failed.",
            extra={"error_type": type(exc).__name__, "target_status": status},
        )
        raise AccountDeletionDependencyUnavailable(
            "Account deletion operation unavailable"
        ) from exc


def reconcile_account_deletion(db: Client, user_id: str) -> Optional[dict]:
    """Release a stale processing claim so the normal retry can resume it."""
    try:
        response = db.rpc(
            "reconcile_account_deletion_operation", {"p_user_id": user_id}
        ).execute()
        operation = _first_row(response)
        if not operation:
            return None
        return {
            "id": operation.get("operation_id") or operation.get("id"),
            "user_id": operation.get("operation_user_id") or operation.get("user_id"),
            "status": operation.get("operation_status") or operation.get("status"),
            "claimed": operation.get("claimed"),
            "last_error_code": operation.get("error_code")
            or operation.get("last_error_code"),
        }
    except Exception as exc:
        logger.error(
            "Account deletion reconciliation failed.",
            extra={"error_type": type(exc).__name__},
        )
        raise AccountDeletionDependencyUnavailable(
            "Account deletion reconciliation unavailable"
        ) from exc
