"""Durable, tenant-scoped idempotency for on-call bulk assignments.

This service intentionally does not use the legacy ``idempotency_logs`` table:
that table stores the client-provided key.  Bulk on-call operations persist only
an HMAC of the key, scoped to the authenticated hospital and manager.
"""

import hashlib
import hmac
import logging
from collections.abc import Callable
from typing import Any

from fastapi import HTTPException, status

from core.config import settings

logger = logging.getLogger(__name__)

_BULK_SCOPE_PREFIX = "on_call.assignments.bulk"
_IMPORT_SCOPE_PREFIX = "on_call.import"
_CORRELATION_LENGTH = 16


class OnCallBulkIdempotencyService:
    """Coordinate reservation, replay and safe recovery for one bulk write."""

    def __init__(self, db: Any):
        self.db = db

    @staticmethod
    def build_scope(hospital_id: str, actor_id: str) -> str:
        """Build the existing manual-bulk namespace without changing its contract."""
        return f"{_BULK_SCOPE_PREFIX}:{hospital_id}:{actor_id}"

    @staticmethod
    def build_import_scope(hospital_id: str, actor_id: str) -> str:
        """Build the isolated namespace reserved for spreadsheet imports."""
        return f"{_IMPORT_SCOPE_PREFIX}:{hospital_id}:{actor_id}"

    @staticmethod
    def key_digest(scope: str, idempotency_key: str) -> str:
        """Return a server-keyed, non-reversible HMAC for persistence and logs."""
        value = f"{scope}\x00{idempotency_key}".encode("utf-8")
        return hmac.new(
            settings.session_secret_key.encode("utf-8"), value, hashlib.sha256
        ).hexdigest()

    @classmethod
    def key_correlation(cls, scope: str, idempotency_key: str) -> str:
        """Return the short deterministic correlation identifier safe for logs."""
        return cls.key_digest(scope, idempotency_key)[:_CORRELATION_LENGTH]

    def execute(
        self,
        *,
        hospital_id: str,
        actor_id: str,
        idempotency_key: str,
        requested_count: int,
        handler: Callable[[], int],
    ) -> dict[str, int]:
        """Run a batch once, or return its durable success response on replay.

        A failure before writing can release the reservation.  An uncertain
        transport/database outcome after the insert begins intentionally keeps
        it, so a retry cannot create a duplicate batch.
        """
        return self._execute(
            scope=self.build_scope(hospital_id, actor_id),
            idempotency_key=idempotency_key,
            requested_count=requested_count,
            handler=handler,
        )

    def execute_import(
        self,
        *,
        hospital_id: str,
        actor_id: str,
        idempotency_key: str,
        requested_count: int,
        handler: Callable[[], int],
    ) -> dict[str, int]:
        """Run a spreadsheet import once in its separate durable namespace."""
        settings.require_on_call_import_config()
        return self._execute(
            scope=self.build_import_scope(hospital_id, actor_id),
            idempotency_key=idempotency_key,
            requested_count=requested_count,
            handler=handler,
        )

    def get_import_state(
        self, *, hospital_id: str, actor_id: str, idempotency_key: str
    ) -> dict[str, Any]:
        """Return only the safe recovery state for one import operation.

        The SQL RPC revalidates the manager, actor, hospital and namespace. It
        never returns the raw idempotency key, receipt or import context.
        """
        settings.require_on_call_import_config()
        scope = self.build_import_scope(hospital_id, actor_id)
        key_digest = self.key_digest(scope, idempotency_key)
        result = self.db.rpc(
            "get_on_call_bulk_idempotency_state",
            {"p_scope": scope, "p_key_hmac": key_digest},
        ).execute()
        rows = result.data or []
        if not rows:
            raise RuntimeError("On-call import idempotency state returned no state")
        row = rows[0] if isinstance(rows, list) else rows
        if not isinstance(row, dict) or row.get("state") not in {
            "not_found",
            "pending",
            "completed",
        }:
            raise RuntimeError("On-call import idempotency state returned invalid state")

        operation_state = row["state"]
        if operation_state == "completed":
            return {
                "state": operation_state,
                "response": self._validated_response(
                    row.get("response"), key_digest[:_CORRELATION_LENGTH]
                ),
            }
        return {"state": operation_state}

    def complete_import(
        self, *, hospital_id: str, actor_id: str, idempotency_key: str, created_count: int
    ) -> bool:
        """Resolve a pending import whose rows are proven to exist, without inserting.

        Returns False when the reservation was no longer pending (another request
        resolved it first); the caller re-reads the state instead of guessing.
        """
        settings.require_on_call_import_config()
        scope = self.build_import_scope(hospital_id, actor_id)
        return self._store_response(
            scope, self.key_digest(scope, idempotency_key), {"created_count": created_count}
        )

    def _execute(
        self,
        *,
        scope: str,
        idempotency_key: str,
        requested_count: int,
        handler: Callable[[], int],
    ) -> dict[str, int]:
        """Run a scoped batch once, or return its durable success on replay."""
        key_digest = self.key_digest(scope, idempotency_key)
        correlation = key_digest[:_CORRELATION_LENGTH]
        claimed, cached_response = self._claim(scope, key_digest)

        if not claimed:
            if cached_response is not None:
                return self._validated_response(cached_response, correlation)
            logger.info(
                "On-call bulk idempotency reservation is unresolved",
                extra={"scope": scope, "idempotency_correlation": correlation},
            )
            raise self._conflict()

        try:
            created_count = handler()
        except Exception as exc:
            if self._is_unambiguous_preinsert_failure(exc):
                self._release_or_raise(scope, key_digest, correlation, exc)
            else:
                logger.warning(
                    "On-call bulk insert outcome is ambiguous; reservation retained",
                    extra={
                        "scope": scope,
                        "idempotency_correlation": correlation,
                        "error_type": type(exc).__name__,
                    },
                )
                raise self._conflict() from exc
            raise

        if created_count != requested_count:
            # The insert might have succeeded even though its representation was
            # malformed. Keep the reservation and force a safe conflict retry.
            logger.error(
                "On-call bulk insert returned an unexpected created count",
                extra={
                    "scope": scope,
                    "idempotency_correlation": correlation,
                    "requested_count": requested_count,
                },
            )
            raise self._conflict()

        response = {"created_count": requested_count}
        try:
            stored = self._store_response(scope, key_digest, response)
        except Exception as exc:
            logger.error(
                "On-call bulk response persistence failed; reservation retained",
                extra={
                    "scope": scope,
                    "idempotency_correlation": correlation,
                    "error_type": type(exc).__name__,
                },
            )
            raise self._conflict() from exc
        if not stored:
            logger.error(
                "On-call bulk response was not persisted; reservation retained",
                extra={"scope": scope, "idempotency_correlation": correlation},
            )
            raise self._conflict()
        return response

    def _claim(self, scope: str, key_digest: str) -> tuple[bool, Any]:
        result = self.db.rpc(
            "claim_on_call_bulk_idempotency",
            {"p_scope": scope, "p_key_hmac": key_digest},
        ).execute()
        rows = result.data or []
        if not rows:
            raise RuntimeError("On-call bulk idempotency claim returned no state")
        row = rows[0] if isinstance(rows, list) else rows
        if not isinstance(row, dict) or "claimed" not in row:
            raise RuntimeError("On-call bulk idempotency claim returned invalid state")
        return bool(row["claimed"]), row.get("response")

    def _store_response(self, scope: str, key_digest: str, response: dict[str, int]) -> bool:
        result = self.db.rpc(
            "complete_on_call_bulk_idempotency",
            {"p_scope": scope, "p_key_hmac": key_digest, "p_response": response},
        ).execute()
        return self._as_boolean(result.data)

    def _release_or_raise(
        self, scope: str, key_digest: str, correlation: str, original_error: Exception
    ) -> None:
        try:
            result = self.db.rpc(
                "release_on_call_bulk_idempotency",
                {"p_scope": scope, "p_key_hmac": key_digest},
            ).execute()
            if not self._as_boolean(result.data):
                raise RuntimeError("On-call bulk reservation was not released")
        except Exception as release_error:
            logger.error(
                "On-call bulk reservation release failed",
                extra={
                    "scope": scope,
                    "idempotency_correlation": correlation,
                    "error_type": type(release_error).__name__,
                },
            )
            raise self._conflict() from original_error

    @staticmethod
    def _as_boolean(data: Any) -> bool:
        if isinstance(data, bool):
            return data
        if isinstance(data, list) and data:
            row = data[0]
            if isinstance(row, dict):
                return bool(next(iter(row.values()), False))
        if isinstance(data, dict):
            return bool(next(iter(data.values()), False))
        return False

    @staticmethod
    def _validated_response(response: Any, correlation: str) -> dict[str, int]:
        if (
            not isinstance(response, dict)
            or set(response) != {"created_count"}
            or not isinstance(response.get("created_count"), int)
            or response["created_count"] < 1
        ):
            logger.error(
                "On-call bulk replay response is invalid",
                extra={"idempotency_correlation": correlation},
            )
            raise OnCallBulkIdempotencyService._conflict()
        return {"created_count": response["created_count"]}

    @staticmethod
    def _is_unambiguous_preinsert_failure(exc: Exception) -> bool:
        """Only release for validated client errors or known SQL rejections."""
        if isinstance(exc, HTTPException):
            return 400 <= exc.status_code < 500
        sqlstate = str(getattr(exc, "code", ""))
        return sqlstate.startswith("23") or sqlstate == "P0001"

    @staticmethod
    def _conflict() -> HTTPException:
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "IDEMPOTENCY_OPERATION_UNRESOLVED",
                "message": "A operação com esta Idempotency-Key ainda não pode ser confirmada.",
            },
        )
