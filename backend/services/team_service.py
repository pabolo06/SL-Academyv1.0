"""
Business rules for hospital teams and doctor team assignments.
"""

import logging
from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import HTTPException, status
from supabase import Client

from core.database import get_admin_db
from models.teams import HospitalTeamCreate, HospitalTeamUpdate

logger = logging.getLogger(__name__)

ASSIGNMENT_SELECT = (
    "id, hospital_id, doctor_id, team_id, is_primary, assigned_by, created_at, ended_at"
)


class TeamService:
    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    def list_teams(
        self,
        hospital_id: str,
        is_active: Optional[bool] = None,
        include_inactive: bool = False,
        search: Optional[str] = None,
    ) -> list[dict]:
        query = (
            self.db.table("hospital_teams")
            .select(
                "id, hospital_id, name, description, is_active, created_by, updated_by, "
                "created_at, updated_at"
            )
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
        )

        if is_active is not None:
            query = query.eq("is_active", is_active)
        elif not include_inactive:
            query = query.eq("is_active", True)

        search_text = (search or "").strip()
        if search_text:
            query = query.ilike("name", f"%{search_text}%")

        response = query.order("name", desc=False).execute()
        teams = response.data or []
        counts = self._count_active_doctors_by_team(hospital_id, [row["id"] for row in teams])

        return [{**row, "active_doctors_count": counts.get(row["id"], 0)} for row in teams]

    def create_team(self, hospital_id: str, actor_id: str, payload: HospitalTeamCreate) -> dict:
        self._raise_if_duplicate_name(hospital_id=hospital_id, name=payload.name)

        insert_payload = payload.model_dump()
        insert_payload.update(
            {
                "hospital_id": hospital_id,
                "created_by": actor_id,
                "updated_by": actor_id,
                "is_active": True,
            }
        )

        try:
            response = self.db.table("hospital_teams").insert(insert_payload).execute()
        except Exception as exc:
            if self._is_unique_violation(exc):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Team name already exists for this hospital",
                )
            logger.error("Failed to create hospital team", extra={"error_type": type(exc).__name__})
            raise HTTPException(status_code=500, detail="Failed to create team")

        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=500, detail="Failed to create team")
        return {**rows[0], "active_doctors_count": 0}

    def update_team(
        self,
        team_id: UUID,
        hospital_id: str,
        actor_id: str,
        payload: HospitalTeamUpdate,
    ) -> dict:
        team = self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        updates = payload.model_dump(exclude_unset=True)
        if not updates:
            raise HTTPException(status_code=400, detail="No updates provided")

        if "name" in updates and updates["name"] != team["name"]:
            self._raise_if_duplicate_name(
                hospital_id=hospital_id,
                name=updates["name"],
                exclude_team_id=str(team_id),
            )

        updates["updated_by"] = actor_id

        try:
            response = (
                self.db.table("hospital_teams")
                .update(updates)
                .eq("id", str(team_id))
                .eq("hospital_id", hospital_id)
                .is_("deleted_at", "null")
                .execute()
            )
        except Exception as exc:
            if self._is_unique_violation(exc):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Team name already exists for this hospital",
                )
            logger.error("Failed to update hospital team", extra={"error_type": type(exc).__name__})
            raise HTTPException(status_code=500, detail="Failed to update team")

        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Team not found")
        counts = self._count_active_doctors_by_team(hospital_id, [str(team_id)])
        return {**rows[0], "active_doctors_count": counts.get(str(team_id), 0)}

    def assign_doctor(
        self,
        team_id: UUID,
        doctor_id: UUID,
        hospital_id: str,
        actor_id: str,
    ) -> dict:
        team = self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        if not team.get("is_active"):
            raise HTTPException(status_code=400, detail="Cannot assign doctors to an inactive team")
        self._get_active_doctor_or_404(doctor_id=doctor_id, hospital_id=hospital_id)

        now = datetime.now(timezone.utc).isoformat()
        previous = self._get_active_assignment(doctor_id=doctor_id, hospital_id=hospital_id)
        if previous and previous.get("team_id") == str(team_id):
            return {"assignment": previous, "previous_assignment": None, "created": False}

        if previous:
            self.db.table("doctor_team_assignments").update({"ended_at": now}).eq(
                "id", previous["id"]
            ).eq("hospital_id", hospital_id).is_("ended_at", "null").execute()

        response = (
            self.db.table("doctor_team_assignments")
            .insert(
                {
                    "hospital_id": hospital_id,
                    "doctor_id": str(doctor_id),
                    "team_id": str(team_id),
                    "is_primary": True,
                    "assigned_by": actor_id,
                }
            )
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=500, detail="Failed to assign doctor to team")
        return {"assignment": rows[0], "previous_assignment": previous, "created": True}

    def remove_doctor(
        self,
        team_id: UUID,
        doctor_id: UUID,
        hospital_id: str,
    ) -> dict:
        self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        self._get_active_doctor_or_404(doctor_id=doctor_id, hospital_id=hospital_id)

        active = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("team_id", str(team_id))
            .eq("doctor_id", str(doctor_id))
            .eq("is_primary", True)
            .is_("ended_at", "null")
            .limit(1)
            .execute()
        )
        rows = active.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Active doctor team assignment not found")

        ended_at = datetime.now(timezone.utc).isoformat()
        response = (
            self.db.table("doctor_team_assignments")
            .update({"ended_at": ended_at})
            .eq("id", rows[0]["id"])
            .eq("hospital_id", hospital_id)
            .is_("ended_at", "null")
            .execute()
        )
        updated_rows = response.data or []
        if not updated_rows:
            raise HTTPException(status_code=404, detail="Active doctor team assignment not found")
        return updated_rows[0]

    def get_team_or_404(self, team_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("hospital_teams")
            .select(
                "id, hospital_id, name, description, is_active, created_by, updated_by, "
                "created_at, updated_at"
            )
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

    def _get_active_doctor_or_404(self, doctor_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("profiles")
            .select("id, hospital_id, role, deleted_at")
            .eq("id", str(doctor_id))
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Doctor not found")
        return rows[0]

    def _get_active_assignment(self, doctor_id: UUID, hospital_id: str) -> Optional[dict]:
        response = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", str(doctor_id))
            .eq("is_primary", True)
            .is_("ended_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        return rows[0] if rows else None

    def _count_active_doctors_by_team(
        self, hospital_id: str, team_ids: list[str]
    ) -> dict[str, int]:
        if not team_ids:
            return {}

        response = (
            self.db.table("doctor_team_assignments")
            .select("team_id, doctor_id")
            .eq("hospital_id", hospital_id)
            .eq("is_primary", True)
            .is_("ended_at", "null")
            .in_("team_id", team_ids)
            .execute()
        )

        counts: dict[str, set[str]] = {}
        for row in response.data or []:
            counts.setdefault(row["team_id"], set()).add(row["doctor_id"])

        doctor_ids = sorted({doctor_id for doctors in counts.values() for doctor_id in doctors})
        if not doctor_ids:
            return {}

        active_doctors = (
            self.db.table("profiles")
            .select("id")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .in_("id", doctor_ids)
            .execute()
        )
        active_doctor_ids = {row["id"] for row in active_doctors.data or []}

        return {
            team_id: len(doctors.intersection(active_doctor_ids))
            for team_id, doctors in counts.items()
        }

    def _raise_if_duplicate_name(
        self,
        hospital_id: str,
        name: str,
        exclude_team_id: Optional[str] = None,
    ) -> None:
        query = (
            self.db.table("hospital_teams")
            .select("id")
            .eq("hospital_id", hospital_id)
            .ilike("name", name)
            .is_("deleted_at", "null")
            .limit(1)
        )
        if exclude_team_id:
            query = query.neq("id", exclude_team_id)
        response = query.execute()
        if response.data:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Team name already exists for this hospital",
            )

    def _is_unique_violation(self, exc: Exception) -> bool:
        error_text = str(exc).lower()
        return "23505" in error_text or "duplicate" in error_text or "unique" in error_text
