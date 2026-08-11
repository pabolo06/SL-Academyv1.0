"""Business rules for manager-facing mandatory learning campaigns."""

import base64
import binascii
import json
import logging
from datetime import datetime
from typing import Any, Optional
from uuid import UUID

from fastapi import HTTPException, status
from supabase import Client

from core.database import get_admin_db
from models.mandatory_campaigns import CampaignStatus

logger = logging.getLogger(__name__)

CAMPAIGN_SELECT = (
    "id, hospital_id, track_id, status, original_due_date, current_due_date, "
    "activated_at, activated_by, archived_at, created_by, created_at, updated_at"
)
DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 50
CURSOR_VERSION = 1


class MandatoryCampaignService:
    """Read and create campaigns with an explicit hospital boundary."""

    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    def list_campaigns(
        self,
        hospital_id: str,
        campaign_status: Optional[CampaignStatus] = None,
        track_id: Optional[UUID] = None,
        cursor: Optional[str] = None,
        limit: int = DEFAULT_PAGE_SIZE,
    ) -> dict[str, Any]:
        if limit < 1 or limit > MAX_PAGE_SIZE:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"limit must be between 1 and {MAX_PAGE_SIZE}",
            )

        decoded_cursor = self._decode_cursor(cursor) if cursor else None
        query = (
            self.db.table("mandatory_track_campaigns")
            .select(CAMPAIGN_SELECT)
            .eq("hospital_id", hospital_id)
        )

        if campaign_status is None:
            query = query.in_(
                "status", [CampaignStatus.DRAFT.value, CampaignStatus.ACTIVE.value]
            )
        else:
            query = query.eq("status", campaign_status.value)
        if track_id is not None:
            query = query.eq("track_id", str(track_id))

        supports_keyset_filter = hasattr(query, "or_")
        if decoded_cursor and supports_keyset_filter:
            updated_at, campaign_id = decoded_cursor
            query = query.or_(
                f"updated_at.lt.{updated_at},and(updated_at.eq.{updated_at},id.lt.{campaign_id})"
            )

        query = query.order("updated_at", desc=True).order("id", desc=True)
        if supports_keyset_filter or not decoded_cursor:
            query = query.limit(limit + 1)
        response = query.execute()
        rows = response.data or []

        if decoded_cursor and not supports_keyset_filter:
            rows = [row for row in rows if self._is_after_cursor(row, decoded_cursor)]
        rows = self._sort_rows(rows)
        if decoded_cursor and not supports_keyset_filter:
            rows = rows[: limit + 1]

        has_next_page = len(rows) > limit
        page_rows = rows[:limit]
        track_titles = self._load_track_titles(
            hospital_id=hospital_id,
            track_ids={
                str(row["track_id"]) for row in page_rows if row.get("track_id")
            },
        )
        items = [self._to_list_item(row, track_titles) for row in page_rows]

        next_cursor = None
        if has_next_page and page_rows:
            last_row = page_rows[-1]
            next_cursor = self._encode_cursor(
                updated_at=str(last_row["updated_at"]),
                campaign_id=str(last_row["id"]),
            )
        return {"items": items, "next_cursor": next_cursor}

    def get_campaign_detail(
        self, campaign_id: UUID, hospital_id: str
    ) -> dict[str, Any]:
        campaign = self._get_campaign_or_404(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        track_titles = self._load_track_titles(
            hospital_id=hospital_id,
            track_ids={str(campaign["track_id"])},
        )
        team_scopes = self._load_team_scopes(
            campaign_id=campaign_id,
            hospital_id=hospital_id,
        )
        sector_scopes = self._load_sector_scopes(
            campaign_id=campaign_id,
            hospital_id=hospital_id,
        )
        overrides = self._load_overrides(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        assignment_summary = self._load_assignment_summary(
            campaign=campaign,
            hospital_id=hospital_id,
        )

        return {
            **self._to_list_item(campaign, track_titles),
            "hospital_id": campaign["hospital_id"],
            "team_scopes": team_scopes,
            "sector_scopes": sector_scopes,
            "doctor_overrides": overrides,
            "assignment_summary": assignment_summary,
        }

    def replace_scope(
        self,
        campaign_id: UUID,
        hospital_id: str,
        actor_id: str,
        team_ids: list[UUID],
        sector_ids: list[UUID],
        doctor_overrides: list[dict[str, Any]],
        idempotency_key: str,
        endpoint: str,
        audit: dict[str, Any],
    ) -> dict[str, Any]:
        """Atomically replace a draft campaign's complete explicit scope."""
        return self._execute_mutation(
            "replace_mandatory_campaign_scope",
            {
                "p_campaign_id": str(campaign_id),
                "p_hospital_id": hospital_id,
                "p_actor_id": actor_id,
                "p_team_ids": [str(team_id) for team_id in team_ids],
                "p_sector_ids": [str(sector_id) for sector_id in sector_ids],
                "p_doctor_overrides": doctor_overrides,
                "p_idempotency_key": idempotency_key,
                "p_endpoint": endpoint,
                **self._audit_params(audit),
            },
        )

    def create_campaign_atomic(
        self,
        campaign_id: UUID,
        hospital_id: str,
        actor_id: str,
        track_id: UUID,
        idempotency_key: str,
        endpoint: str,
        audit: dict[str, Any],
    ) -> dict[str, Any]:
        """Create a draft with idempotency and audit in one transaction."""
        return self._execute_mutation(
            "create_mandatory_campaign",
            {
                "p_campaign_id": str(campaign_id),
                "p_track_id": str(track_id),
                "p_hospital_id": hospital_id,
                "p_actor_id": actor_id,
                "p_idempotency_key": idempotency_key,
                "p_endpoint": endpoint,
                **self._audit_params(audit),
            },
        )

    def activate_campaign(
        self,
        campaign_id: UUID,
        hospital_id: str,
        actor_id: str,
        due_date: str,
        idempotency_key: str,
        endpoint: str,
        audit: dict[str, Any],
    ) -> dict[str, Any]:
        """Activate a draft and materialize its initial audience atomically."""
        return self._execute_mutation(
            "activate_mandatory_campaign",
            {
                "p_campaign_id": str(campaign_id),
                "p_hospital_id": hospital_id,
                "p_actor_id": actor_id,
                "p_due_date": due_date,
                "p_idempotency_key": idempotency_key,
                "p_endpoint": endpoint,
                **self._audit_params(audit),
            },
        )

    def update_due_date(
        self,
        campaign_id: UUID,
        hospital_id: str,
        actor_id: str,
        due_date: str,
        idempotency_key: str,
        endpoint: str,
        audit: dict[str, Any],
    ) -> dict[str, Any]:
        """Set a campaign due date while preserving its original date."""
        return self._execute_mutation(
            "update_mandatory_campaign_due_date",
            {
                "p_campaign_id": str(campaign_id),
                "p_hospital_id": hospital_id,
                "p_actor_id": actor_id,
                "p_due_date": due_date,
                "p_idempotency_key": idempotency_key,
                "p_endpoint": endpoint,
                **self._audit_params(audit),
            },
        )

    def archive_campaign(
        self,
        campaign_id: UUID,
        hospital_id: str,
        actor_id: str,
        idempotency_key: str,
        endpoint: str,
        audit: dict[str, Any],
    ) -> dict[str, Any]:
        """Archive a draft or active campaign and close current assignments."""
        return self._execute_mutation(
            "archive_mandatory_campaign",
            {
                "p_campaign_id": str(campaign_id),
                "p_hospital_id": hospital_id,
                "p_actor_id": actor_id,
                "p_idempotency_key": idempotency_key,
                "p_endpoint": endpoint,
                **self._audit_params(audit),
            },
        )

    def get_next_lesson(
        self, hospital_id: str, doctor_id: str
    ) -> Optional[dict[str, Any]]:
        """Ask the database for the session-scoped deterministic next lesson."""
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
                status_code=500,
                detail="Failed to select next mandatory lesson",
            ) from exc

        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        return result if isinstance(result, dict) else None

    def _get_campaign_or_404(
        self, campaign_id: UUID, hospital_id: str
    ) -> dict[str, Any]:
        response = (
            self.db.table("mandatory_track_campaigns")
            .select(CAMPAIGN_SELECT)
            .eq("id", str(campaign_id))
            .eq("hospital_id", hospital_id)
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Campaign not found")
        return rows[0]

    def _get_track_or_404(self, track_id: UUID, hospital_id: str) -> dict[str, Any]:
        response = (
            self.db.table("tracks")
            .select("id, hospital_id, title")
            .eq("id", str(track_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Track not found")
        return rows[0]

    def _execute_mutation(
        self, function_name: str, params: dict[str, Any]
    ) -> dict[str, Any]:
        try:
            response = self.db.rpc(function_name, params).execute()
        except Exception as exc:
            self._raise_mutation_error(exc)
            raise AssertionError("unreachable")

        result = response.data
        if isinstance(result, list):
            result = result[0] if result else None
        if not isinstance(result, dict):
            raise HTTPException(
                status_code=500, detail="Campaign mutation returned no result"
            )
        return result

    @staticmethod
    def _audit_params(audit: dict[str, Any]) -> dict[str, Any]:
        return {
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

    @staticmethod
    def _raise_mutation_error(exc: Exception) -> None:
        provider_fields = (
            str(getattr(exc, "code", "")),
            str(getattr(exc, "message", "")),
            str(getattr(exc, "details", "")),
            str(getattr(exc, "hint", "")),
            str(exc),
        )
        message = " ".join(provider_fields)
        error_map = {
            "campaign_idempotency_key_required": (
                400,
                "CAMPAIGN_IDEMPOTENCY_KEY_REQUIRED",
                "Idempotency-Key is required",
            ),
            "campaign_idempotency_in_progress": (
                409,
                "CAMPAIGN_IDEMPOTENCY_IN_PROGRESS",
                "Request with this Idempotency-Key is still processing",
            ),
            "campaign_idempotency_response_store_failed": (
                500,
                "CAMPAIGN_IDEMPOTENCY_RESPONSE_STORE_FAILED",
                "Campaign mutation could not persist its idempotency response",
            ),
            "campaign_not_found": (404, "CAMPAIGN_NOT_FOUND", "Campaign not found"),
            "campaign_track_not_found": (
                404,
                "CAMPAIGN_TRACK_NOT_FOUND",
                "Track not found",
            ),
            "campaign_actor_invalid": (
                403,
                "CAMPAIGN_ACTOR_INVALID",
                "Manager is not valid",
            ),
            "campaign_current_exists": (
                409,
                "CAMPAIGN_CURRENT_EXISTS",
                "A current campaign already exists for this track",
            ),
            "campaign_activation_requires_scope": (
                422,
                "CAMPAIGN_ACTIVATION_SCOPE_REQUIRED",
                "Campaign activation requires a positive team, sector, or doctor include",
            ),
            "campaign_activation_requires_draft": (
                409,
                "CAMPAIGN_ACTIVATION_REQUIRES_DRAFT",
                "Only draft campaigns can be activated",
            ),
            "campaign_already_active": (
                409,
                "CAMPAIGN_ALREADY_ACTIVE",
                "Campaign is already active",
            ),
            "campaign_scope_requires_draft": (
                409,
                "CAMPAIGN_SCOPE_REQUIRES_DRAFT",
                "Only draft campaigns can change scope",
            ),
            "campaign_due_date_not_editable": (
                409,
                "CAMPAIGN_DUE_DATE_NOT_EDITABLE",
                "Archived campaigns cannot change due date",
            ),
            "campaign_already_archived": (
                409,
                "CAMPAIGN_ALREADY_ARCHIVED",
                "Campaign is already archived",
            ),
            "campaign_scope_invalid": (
                422,
                "CAMPAIGN_SCOPE_INVALID",
                "Campaign scope contains an invalid reference",
            ),
            "campaign_due_date_in_past": (
                422,
                "CAMPAIGN_DUE_DATE_IN_PAST",
                "Due date must be today or later",
            ),
        }
        for marker, (code, error_code, detail) in error_map.items():
            if marker in message:
                raise HTTPException(
                    status_code=code,
                    detail={"code": error_code, "message": detail},
                ) from exc
        logger.error(
            "Mandatory campaign mutation failed",
            extra={
                "error_type": type(exc).__name__,
                "provider_error_code": str(getattr(exc, "code", "")),
                "provider_error_message": str(getattr(exc, "message", "")),
            },
        )
        raise HTTPException(status_code=500, detail="Campaign mutation failed") from exc

    def _load_track_titles(
        self, hospital_id: str, track_ids: set[str]
    ) -> dict[str, str]:
        if not track_ids:
            return {}
        response = (
            self.db.table("tracks")
            .select("id, title")
            .eq("hospital_id", hospital_id)
            .in_("id", sorted(track_ids))
            .execute()
        )
        return {
            str(row["id"]): str(row.get("title") or "") for row in response.data or []
        }

    def _load_team_scopes(
        self, campaign_id: UUID, hospital_id: str
    ) -> list[dict[str, Any]]:
        response = (
            self.db.table("mandatory_campaign_team_scopes")
            .select("team_id")
            .eq("campaign_id", str(campaign_id))
            .eq("hospital_id", hospital_id)
            .execute()
        )
        rows = response.data or []
        team_ids = {str(row["team_id"]) for row in rows if row.get("team_id")}
        names = {}
        if team_ids:
            teams = (
                self.db.table("hospital_teams")
                .select("id, name")
                .eq("hospital_id", hospital_id)
                .in_("id", sorted(team_ids))
                .execute()
            )
            names = {
                str(row["id"]): str(row.get("name") or "") for row in teams.data or []
            }
        return [
            {
                "team_id": str(row["team_id"]),
                "team_name": names.get(str(row["team_id"]), ""),
            }
            for row in rows
        ]

    def _load_sector_scopes(
        self, campaign_id: UUID, hospital_id: str
    ) -> list[dict[str, Any]]:
        response = (
            self.db.table("mandatory_campaign_sector_scopes")
            .select("sector_id")
            .eq("campaign_id", str(campaign_id))
            .eq("hospital_id", hospital_id)
            .execute()
        )
        rows = response.data or []
        sector_ids = {str(row["sector_id"]) for row in rows if row.get("sector_id")}
        names = {}
        if sector_ids:
            sectors = (
                self.db.table("hospital_sectors")
                .select("id, name")
                .eq("hospital_id", hospital_id)
                .in_("id", sorted(sector_ids))
                .execute()
            )
            names = {
                str(row["id"]): str(row.get("name") or "") for row in sectors.data or []
            }
        return [
            {
                "sector_id": str(row["sector_id"]),
                "sector_name": names.get(str(row["sector_id"]), ""),
            }
            for row in rows
        ]

    def _load_overrides(
        self, campaign_id: UUID, hospital_id: str
    ) -> list[dict[str, Any]]:
        response = (
            self.db.table("mandatory_campaign_doctor_overrides")
            .select("doctor_id, action")
            .eq("campaign_id", str(campaign_id))
            .eq("hospital_id", hospital_id)
            .order("doctor_id", desc=False)
            .execute()
        )
        return response.data or []

    def _load_assignment_summary(
        self, campaign: dict[str, Any], hospital_id: str
    ) -> dict[str, int]:
        response = self.db.rpc(
            "get_mandatory_campaign_assignment_summary",
            {
                "p_campaign_id": str(campaign["id"]),
                "p_hospital_id": hospital_id,
            },
        ).execute()
        rows = response.data or []
        summary = rows[0] if rows else {}
        return {
            "current_count": max(int(summary.get("current_count", 0)), 0),
            "completed_count": max(int(summary.get("completed_count", 0)), 0),
            "pending_count": max(int(summary.get("pending_count", 0)), 0),
            "exited_count": max(int(summary.get("exited_count", 0)), 0),
        }

    @staticmethod
    def _to_list_item(
        row: dict[str, Any], track_titles: dict[str, str]
    ) -> dict[str, Any]:
        return {
            "id": row["id"],
            "track_id": row["track_id"],
            "track_title": track_titles.get(str(row["track_id"]), ""),
            "status": row["status"],
            "original_due_date": row.get("original_due_date"),
            "current_due_date": row.get("current_due_date"),
            "activated_at": row.get("activated_at"),
            "activated_by": row.get("activated_by"),
            "archived_at": row.get("archived_at"),
            "created_by": row.get("created_by"),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    @staticmethod
    def _sort_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return sorted(
            rows,
            key=lambda row: (
                str(row.get("updated_at") or ""),
                str(row.get("id") or ""),
            ),
            reverse=True,
        )

    @staticmethod
    def _is_after_cursor(row: dict[str, Any], cursor: tuple[str, str]) -> bool:
        row_key = (str(row.get("updated_at") or ""), str(row.get("id") or ""))
        return row_key < cursor

    @staticmethod
    def _encode_cursor(updated_at: str, campaign_id: str) -> str:
        payload = {"v": CURSOR_VERSION, "updated_at": updated_at, "id": campaign_id}
        encoded = base64.urlsafe_b64encode(
            json.dumps(payload, separators=(",", ":")).encode("utf-8")
        )
        return encoded.rstrip(b"=").decode("ascii")

    @staticmethod
    def _decode_cursor(cursor: str) -> tuple[str, str]:
        try:
            padding = "=" * (-len(cursor) % 4)
            payload = json.loads(
                base64.urlsafe_b64decode((cursor + padding).encode("ascii"))
            )
            if payload.get("v") != CURSOR_VERSION:
                raise ValueError("unsupported cursor version")
            updated_at = str(payload["updated_at"])
            campaign_id = str(UUID(str(payload["id"])))
            datetime.fromisoformat(updated_at.replace("Z", "+00:00"))
            return updated_at, campaign_id
        except (
            AttributeError,
            binascii.Error,
            KeyError,
            TypeError,
            ValueError,
            UnicodeError,
            json.JSONDecodeError,
        ) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid campaign cursor",
            ) from exc
