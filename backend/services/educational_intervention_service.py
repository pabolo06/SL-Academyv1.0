"""
Business rules for managerial educational interventions.
"""

import logging
from datetime import date, datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import HTTPException
from supabase import Client

from core.database import get_admin_db
from models.educational_interventions import (
    EducationalInterventionCreate,
    EducationalInterventionFilters,
    EducationalInterventionUpdate,
    InterventionStatus,
    RiskFactorType,
)

logger = logging.getLogger(__name__)

INTERVENTION_SELECT = (
    "id, hospital_id, team_id, doctor_id, track_id, doubt_id, origin_type, origin_factor, "
    "title, description, status, responsible_id, due_date, result_note, created_by, updated_by, "
    "created_at, updated_at"
)
OPEN_OVERDUE_STATUSES = [
    InterventionStatus.OPEN.value,
    InterventionStatus.IN_PROGRESS.value,
]


class EducationalInterventionService:
    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    def list_interventions(
        self,
        hospital_id: str,
        filters: EducationalInterventionFilters,
    ) -> list[dict]:
        query = (
            self.db.table("educational_interventions")
            .select(INTERVENTION_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
        )

        if filters.team_id:
            query = query.eq("team_id", str(filters.team_id))
        if filters.doctor_id:
            query = query.eq("doctor_id", str(filters.doctor_id))
        if filters.track_id:
            query = query.eq("track_id", str(filters.track_id))
        if filters.doubt_id:
            query = query.eq("doubt_id", str(filters.doubt_id))
        if filters.status:
            query = query.eq("status", filters.status.value)
        if filters.is_overdue is True:
            query = query.in_("status", OPEN_OVERDUE_STATUSES).lt(
                "due_date",
                datetime.now(timezone.utc).date().isoformat(),
            )

        response = query.order("created_at", desc=True).execute()
        items = self._enrich_rows(response.data or [], hospital_id=hospital_id)

        if filters.is_overdue is False:
            items = [item for item in items if not item["is_overdue"]]

        return items

    def create_intervention(
        self,
        hospital_id: str,
        actor_id: str,
        payload: EducationalInterventionCreate,
    ) -> dict:
        self._get_team_or_404(team_id=payload.team_id, hospital_id=hospital_id)
        self._validate_optional_references(
            hospital_id=hospital_id,
            doctor_id=payload.doctor_id,
            track_id=payload.track_id,
            doubt_id=payload.doubt_id,
            responsible_id=payload.responsible_id,
        )

        insert_payload = payload.model_dump(mode="json")
        insert_payload.pop("risk_factor_type", None)
        insert_payload.update(
            {
                "hospital_id": hospital_id,
                "status": InterventionStatus.OPEN.value,
                "created_by": actor_id,
                "updated_by": actor_id,
            }
        )

        try:
            response = (
                self.db.table("educational_interventions")
                .insert(insert_payload)
                .execute()
            )
        except Exception as exc:
            logger.error(
                "Failed to create educational intervention",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(status_code=500, detail="Failed to create intervention")

        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=500, detail="Failed to create intervention")
        return self._enrich_rows([rows[0]], hospital_id=hospital_id)[0]

    def update_intervention(
        self,
        intervention_id: UUID,
        hospital_id: str,
        actor_id: str,
        payload: EducationalInterventionUpdate,
    ) -> dict:
        current = self.get_intervention_or_404(
            intervention_id=intervention_id,
            hospital_id=hospital_id,
        )
        updates = payload.model_dump(exclude_unset=True, mode="json")
        if not updates:
            raise HTTPException(status_code=400, detail="No updates provided")

        if "responsible_id" in updates and updates["responsible_id"] is not None:
            self._get_profile_or_404(
                profile_id=UUID(str(updates["responsible_id"])),
                hospital_id=hospital_id,
                role=None,
                not_found_detail="Responsible user not found",
            )

        updates["updated_by"] = actor_id

        try:
            response = (
                self.db.table("educational_interventions")
                .update(updates)
                .eq("id", str(intervention_id))
                .eq("hospital_id", hospital_id)
                .is_("deleted_at", "null")
                .execute()
            )
        except Exception as exc:
            logger.error(
                "Failed to update educational intervention",
                extra={
                    "intervention_id": str(intervention_id),
                    "error_type": type(exc).__name__,
                },
            )
            raise HTTPException(status_code=500, detail="Failed to update intervention")

        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Intervention not found")
        updated = self._enrich_rows([rows[0]], hospital_id=hospital_id)[0]
        return {"before": current, "after": updated}

    def get_intervention_or_404(self, intervention_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("educational_interventions")
            .select(INTERVENTION_SELECT)
            .eq("id", str(intervention_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Intervention not found")
        return self._enrich_rows([rows[0]], hospital_id=hospital_id)[0]

    def _validate_optional_references(
        self,
        hospital_id: str,
        doctor_id: Optional[UUID],
        track_id: Optional[UUID],
        doubt_id: Optional[UUID],
        responsible_id: Optional[UUID],
    ) -> None:
        if doctor_id:
            self._get_profile_or_404(
                profile_id=doctor_id,
                hospital_id=hospital_id,
                role="doctor",
                not_found_detail="Doctor not found",
            )
        if track_id:
            self._get_track_or_404(track_id=track_id, hospital_id=hospital_id)
        if doubt_id:
            self._get_doubt_or_404(doubt_id=doubt_id, hospital_id=hospital_id)
        if responsible_id:
            self._get_profile_or_404(
                profile_id=responsible_id,
                hospital_id=hospital_id,
                role=None,
                not_found_detail="Responsible user not found",
            )

    def _get_team_or_404(self, team_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("hospital_teams")
            .select("id, name")
            .eq("id", str(team_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Team not found")
        return rows[0]

    def _get_profile_or_404(
        self,
        profile_id: UUID,
        hospital_id: str,
        role: Optional[str],
        not_found_detail: str,
    ) -> dict:
        query = (
            self.db.table("profiles")
            .select("id, full_name, role")
            .eq("id", str(profile_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
        )
        if role:
            query = query.eq("role", role)

        rows = query.execute().data or []
        if not rows:
            raise HTTPException(status_code=404, detail=not_found_detail)
        return rows[0]

    def _get_track_or_404(self, track_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("tracks")
            .select("id")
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

    def _get_doubt_or_404(self, doubt_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("doubts")
            .select("id, lessons!inner(track_id, tracks!inner(hospital_id))")
            .eq("id", str(doubt_id))
            .eq("lessons.tracks.hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Doubt not found")
        return rows[0]

    def _enrich_rows(self, rows: list[dict], hospital_id: str) -> list[dict]:
        if not rows:
            return []

        team_ids = sorted({row["team_id"] for row in rows if row.get("team_id")})
        doctor_ids = sorted({row["doctor_id"] for row in rows if row.get("doctor_id")})

        teams_by_id = self._load_team_names(team_ids=team_ids, hospital_id=hospital_id)
        doctors_by_id = self._load_profile_names(
            profile_ids=doctor_ids, hospital_id=hospital_id
        )

        return [
            {
                **row,
                "team_name": teams_by_id.get(row.get("team_id")),
                "doctor_name": doctors_by_id.get(row.get("doctor_id")),
                "risk_factor_type": self._risk_factor_type(row.get("origin_factor")),
                "is_overdue": self._is_overdue(row),
            }
            for row in rows
        ]

    def _load_team_names(self, team_ids: list[str], hospital_id: str) -> dict[str, str]:
        if not team_ids:
            return {}
        response = (
            self.db.table("hospital_teams")
            .select("id, name")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .in_("id", team_ids)
            .execute()
        )
        return {row["id"]: row.get("name") or "" for row in response.data or []}

    def _load_profile_names(
        self, profile_ids: list[str], hospital_id: str
    ) -> dict[str, str]:
        if not profile_ids:
            return {}
        response = (
            self.db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .in_("id", profile_ids)
            .execute()
        )
        return {row["id"]: row.get("full_name") or "" for row in response.data or []}

    def _is_overdue(self, row: dict) -> bool:
        raw_due_date = row.get("due_date")
        if not raw_due_date or row.get("status") not in OPEN_OVERDUE_STATUSES:
            return False
        due_date = date.fromisoformat(str(raw_due_date))
        return due_date < datetime.now(timezone.utc).date()

    def _risk_factor_type(self, origin_factor: Optional[str]) -> Optional[str]:
        if not origin_factor:
            return None
        try:
            return RiskFactorType(origin_factor).value
        except ValueError:
            return None
