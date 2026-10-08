"""
Business rules for hospital teams and doctor team assignments.
"""

import logging
from datetime import datetime, timezone
from typing import Optional
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, status
from supabase import Client

from core.database import get_admin_db
from models.teams import (
    DoctorTeamAssignmentCreate,
    DoctorTeamAssignmentUpdate,
    HospitalSectorCreate,
    HospitalTeamCreate,
    HospitalTeamUpdate,
)
from services.shift_service import ShiftService

logger = logging.getLogger(__name__)

ASSIGNMENT_SELECT = (
    "id, hospital_id, doctor_id, team_id, role, is_primary, assigned_by, "
    "started_at, ended_at, created_at, updated_at"
)
TEAM_SELECT = (
    "id, hospital_id, sector_id, name, description, is_active, created_by, updated_by, "
    "created_at, updated_at"
)
MEMBERS_LIMIT_PER_TEAM = 200
INACTIVE_TEAM_OPERATION_MESSAGE = (
    "Esta equipe está inativa e não pode ser usada em novos vínculos ou plantões."
)


class TeamService:
    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    def list_teams(
        self,
        hospital_id: str,
        is_active: Optional[bool] = None,
        include_inactive: bool = True,
        search: Optional[str] = None,
    ) -> list[dict]:
        query = (
            self.db.table("hospital_teams")
            .select(TEAM_SELECT)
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

        response = (
            query.order("is_active", desc=True)
            .order("name", desc=False)
            .limit(100)
            .execute()
        )
        teams = response.data or []
        return self._enrich_teams(hospital_id=hospital_id, teams=teams)

    def list_sectors(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("hospital_sectors")
            .select("id, name, description, is_active")
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .order("name", desc=False)
            .limit(200)
            .execute()
        )
        return response.data or []

    def create_sector(
        self,
        hospital_id: str,
        actor_id: str,
        payload: HospitalSectorCreate,
    ) -> dict:
        if self._find_active_sector_by_name(hospital_id=hospital_id, name=payload.name):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Sector name already exists for this hospital",
            )

        try:
            response = (
                self.db.table("hospital_sectors")
                .insert(
                    {
                        "hospital_id": hospital_id,
                        "name": payload.name,
                        "description": payload.description,
                        "created_by": actor_id,
                        "updated_by": actor_id,
                        "is_active": True,
                    }
                )
                .execute()
            )
        except Exception as exc:
            if self._is_unique_violation(exc):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Sector name already exists for this hospital",
                )
            logger.exception(
                "Failed to create hospital sector",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(status_code=500, detail="Failed to create sector")

        return self._mutation_row(response, "Failed to create sector")

    def delete_sector(self, sector_id: UUID, hospital_id: str, actor_id: str) -> dict:
        sector = self._get_sector_or_404(sector_id=sector_id, hospital_id=hospital_id)
        linked_teams = (
            self.db.table("hospital_teams")
            .select("id")
            .eq("hospital_id", hospital_id)
            .eq("sector_id", str(sector_id))
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        if linked_teams.data:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Mova as equipes deste setor antes de excluí-lo.",
            )

        response = (
            self.db.table("hospital_sectors")
            .update(
                {
                    "is_active": False,
                    "deleted_at": datetime.now(timezone.utc).isoformat(),
                    "updated_by": actor_id,
                }
            )
            .eq("id", str(sector_id))
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .execute()
        )
        deleted = self._mutation_row(response, "Failed to delete sector")
        return {**sector, **deleted}

    def get_team_detail_for_user(self, team_id: UUID, current_user: dict) -> dict:
        hospital_id = current_user["hospital_id"]
        team = self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        if current_user.get(
            "role"
        ) == "doctor" and not self._doctor_has_active_team_assignment(
            doctor_id=current_user["user_id"],
            hospital_id=hospital_id,
            team_id=str(team_id),
        ):
            raise HTTPException(status_code=404, detail="Team not found")
        return self._enrich_teams(hospital_id=hospital_id, teams=[team])[0]

    def create_team(
        self, hospital_id: str, actor_id: str, payload: HospitalTeamCreate
    ) -> dict:
        self._raise_if_duplicate_name(hospital_id=hospital_id, name=payload.name)
        sector_id = self._resolve_sector_id(
            hospital_id=hospital_id,
            actor_id=actor_id,
            sector_id=payload.sector_id,
            new_sector_name=payload.new_sector_name,
        )

        insert_payload = payload.model_dump(exclude={"new_sector_name"})
        insert_payload.update(
            {
                "hospital_id": hospital_id,
                "sector_id": sector_id,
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
            logger.error(
                "Failed to create hospital team",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(status_code=500, detail="Failed to create team")

        created = self._mutation_row(response, "Failed to create team")
        return self._enrich_teams(hospital_id=hospital_id, teams=[created])[0]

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
        if "sector_id" in updates or "new_sector_name" in updates:
            updates["sector_id"] = self._resolve_sector_id(
                hospital_id=hospital_id,
                actor_id=actor_id,
                sector_id=updates.get("sector_id"),
                new_sector_name=updates.get("new_sector_name"),
            )
            updates.pop("new_sector_name", None)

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
            logger.error(
                "Failed to update hospital team",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(status_code=500, detail="Failed to update team")

        updated = self._mutation_row(response, "Failed to update team")

        # Desativar encerra os vínculos: uma equipe inativa não pode seguir
        # sendo a equipe principal de ninguém, e é isso que a deixa elegível
        # para exclusão. Feito depois do UPDATE porque o encerramento é isento
        # da validação de tenant (migration 066), então a ordem não importa.
        if updates.get("is_active") is False and team["is_active"]:
            self._end_team_assignments(team_id=team_id, hospital_id=hospital_id)

        return self._enrich_teams(hospital_id=hospital_id, teams=[updated])[0]

    def _end_team_assignments(self, team_id: UUID, hospital_id: str) -> None:
        """Close every open assignment of a team.

        Inclui vínculos de médicos já excluídos: são justamente os que a
        contagem da listagem esconde e que, se ficassem abertos, bloqueariam a
        exclusão da equipe mais tarde.
        """
        (
            self.db.table("doctor_team_assignments")
            .update({"ended_at": datetime.now(timezone.utc).isoformat()})
            .eq("hospital_id", hospital_id)
            .eq("team_id", str(team_id))
            .is_("ended_at", "null")
            .execute()
        )

    def delete_team(self, team_id: UUID, hospital_id: str, actor_id: str) -> dict:
        team = self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        # Exclusão é o segundo passo de um fluxo de dois: desativar primeiro.
        # Desativar é reversível e já encerra os vínculos; exigir esse passo
        # evita que um clique só apague uma equipe em uso.
        if team["is_active"]:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Desative a equipe antes de excluí-la.",
            )
        # Rede de segurança: a desativação já encerrou os vínculos, mas uma
        # equipe inativa vinda de antes desta regra pode ter linhas abertas.
        # Fechá-las aqui evita deixar vínculo órfão apontando para equipe
        # excluída.
        self._end_team_assignments(team_id=team_id, hospital_id=hospital_id)

        response = (
            self.db.table("hospital_teams")
            .update(
                {
                    "is_active": False,
                    "deleted_at": datetime.now(timezone.utc).isoformat(),
                    "updated_by": actor_id,
                }
            )
            .eq("id", str(team_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        deleted = self._mutation_row(response, "Failed to delete team")
        return {**team, **deleted}

    def create_assignment(
        self,
        team_id: UUID,
        hospital_id: str,
        actor_id: str,
        payload: DoctorTeamAssignmentCreate,
    ) -> dict:
        team = self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        if not team.get("is_active"):
            raise HTTPException(status_code=400, detail=INACTIVE_TEAM_OPERATION_MESSAGE)
        self._get_active_doctor_or_404(
            doctor_id=payload.doctor_id, hospital_id=hospital_id
        )

        existing = self._get_active_assignment(
            doctor_id=payload.doctor_id,
            hospital_id=hospital_id,
            team_id=str(team_id),
        )
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Doctor already has an active assignment in this team",
            )

        return self._mutate_assignment_rpc(
            operation="create",
            team_id=team_id,
            assignment_id=None,
            doctor_id=payload.doctor_id,
            hospital_id=hospital_id,
            actor_id=actor_id,
            role=payload.role,
            is_primary=payload.is_primary,
        )

    def update_assignment(
        self,
        team_id: UUID,
        assignment_id: UUID,
        hospital_id: str,
        payload: DoctorTeamAssignmentUpdate,
        actor_id: Optional[str] = None,
    ) -> dict:
        team = self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        if not team.get("is_active"):
            raise HTTPException(status_code=400, detail=INACTIVE_TEAM_OPERATION_MESSAGE)
        assignment = self._get_assignment_or_404(
            team_id=team_id,
            assignment_id=assignment_id,
            hospital_id=hospital_id,
            active_only=True,
        )

        updates = payload.model_dump(exclude_unset=True)
        return self._mutate_assignment_rpc(
            operation="update",
            team_id=team_id,
            assignment_id=assignment_id,
            doctor_id=UUID(str(assignment["doctor_id"])),
            hospital_id=hospital_id,
            actor_id=actor_id or str(assignment.get("assigned_by") or ""),
            role=updates.get("role"),
            is_primary=updates.get("is_primary"),
        )

    def remove_assignment(
        self,
        team_id: UUID,
        assignment_id: UUID,
        hospital_id: str,
        actor_id: Optional[str] = None,
    ) -> dict:
        self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        assignment = self._get_assignment_or_404(
            team_id=team_id,
            assignment_id=assignment_id,
            hospital_id=hospital_id,
            active_only=True,
        )

        return self._mutate_assignment_rpc(
            operation="remove",
            team_id=team_id,
            assignment_id=assignment_id,
            doctor_id=UUID(str(assignment["doctor_id"])),
            hospital_id=hospital_id,
            actor_id=actor_id or str(assignment.get("assigned_by") or ""),
            role=None,
            is_primary=None,
        )

    def assign_doctor(
        self,
        team_id: UUID,
        doctor_id: UUID,
        hospital_id: str,
        actor_id: str,
    ) -> dict:
        payload = DoctorTeamAssignmentCreate(
            doctor_id=doctor_id,
            role="member",
            is_primary=True,
        )
        return self.create_assignment(
            team_id=team_id,
            hospital_id=hospital_id,
            actor_id=actor_id,
            payload=payload,
        )

    def remove_doctor(
        self,
        team_id: UUID,
        doctor_id: UUID,
        hospital_id: str,
        actor_id: Optional[str] = None,
    ) -> dict:
        self._get_active_doctor_or_404(doctor_id=doctor_id, hospital_id=hospital_id)
        assignment = self._get_active_assignment(
            doctor_id=doctor_id,
            hospital_id=hospital_id,
            team_id=str(team_id),
        )
        if not assignment:
            raise HTTPException(
                status_code=404, detail="Active doctor team assignment not found"
            )
        return self.remove_assignment(
            team_id=team_id,
            assignment_id=UUID(str(assignment["id"])),
            hospital_id=hospital_id,
            actor_id=actor_id,
        )

    def get_my_team(self, hospital_id: str, doctor_id: str) -> dict:
        today = self._get_hospital_today(hospital_id=hospital_id)
        my_assignments_response = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", doctor_id)
            .is_("ended_at", "null")
            .execute()
        )
        my_assignments = my_assignments_response.data or []
        if not my_assignments:
            return {"date": today.isoformat(), "teams": []}

        team_ids = sorted({row["team_id"] for row in my_assignments})
        teams_response = (
            self.db.table("hospital_teams")
            .select(TEAM_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .in_("id", team_ids)
            .execute()
        )
        teams = teams_response.data or []
        active_team_ids = {row["id"] for row in teams}
        if not active_team_ids:
            return {"date": today.isoformat(), "teams": []}

        team_ids = sorted(active_team_ids)
        assignments_by_team = self._get_active_assignments_by_team(
            hospital_id=hospital_id,
            team_ids=team_ids,
        )
        doctor_ids = sorted(
            {
                row["doctor_id"]
                for assignments in assignments_by_team.values()
                for row in assignments
            }
        )
        doctors = self._get_doctors_by_id(
            hospital_id=hospital_id, doctor_ids=doctor_ids
        )
        today_slots = self._get_published_slots_by_team_for_date(
            hospital_id=hospital_id,
            team_ids=team_ids,
            slot_date=today.isoformat(),
        )
        # Configured shift position, not the English key: sorting by key put
        # "afternoon" and "cinderela" ahead of "morning".
        shift_order = ShiftService(db=self.db).get_shift_order(hospital_id=hospital_id)
        slot_doctor_ids_by_team = {
            team_id: {slot["doctor_id"] for slot in slots}
            for team_id, slots in today_slots.items()
        }
        sectors = self._get_sector_names(
            hospital_id=hospital_id,
            sector_ids=[
                str(team["sector_id"])
                for team in teams
                if team.get("sector_id") is not None
            ],
        )
        my_assignment_by_team = {
            row["team_id"]: row
            for row in my_assignments
            if row["team_id"] in active_team_ids
        }

        response_teams = []
        for team in sorted(teams, key=lambda item: item.get("name") or ""):
            assignments = assignments_by_team.get(team["id"], [])
            member_items = []
            for assignment in assignments:
                doctor = doctors.get(assignment["doctor_id"])
                if not doctor:
                    continue
                member_items.append(
                    {
                        "doctor_id": assignment["doctor_id"],
                        "doctor_name": self._doctor_display_name(doctor),
                        "role": assignment.get("role") or "member",
                        "is_primary": bool(assignment.get("is_primary")),
                        "today_status": (
                            "on_shift"
                            if assignment["doctor_id"]
                            in slot_doctor_ids_by_team.get(team["id"], set())
                            else "off_shift"
                        ),
                    }
                )

            slots = []
            for slot in today_slots.get(team["id"], []):
                doctor = doctors.get(slot["doctor_id"], {})
                slots.append(
                    {
                        "id": slot["id"],
                        "doctor_id": slot["doctor_id"],
                        "doctor_name": self._doctor_display_name(doctor),
                        "slot_date": slot["slot_date"],
                        "shift": slot["shift"],
                    }
                )

            my_assignment = my_assignment_by_team[team["id"]]
            response_teams.append(
                {
                    "id": team["id"],
                    "name": team["name"],
                    "sector_id": team.get("sector_id"),
                    "sector_name": sectors.get(str(team.get("sector_id"))),
                    "description": team.get("description"),
                    "my_role": my_assignment.get("role") or "member",
                    "is_primary": bool(my_assignment.get("is_primary")),
                    "members": sorted(
                        member_items,
                        key=lambda item: (
                            item["today_status"] != "on_shift",
                            not item["is_primary"],
                            item["doctor_name"].lower(),
                        ),
                    ),
                    "today_slots": sorted(
                        slots,
                        key=lambda item: (
                            shift_order.get(item["shift"], len(shift_order)),
                            item["doctor_name"].lower(),
                        ),
                    ),
                }
            )

        return {"date": today.isoformat(), "teams": response_teams}

    def get_my_team_summary(self, hospital_id: str, doctor_id: str) -> dict:
        """Return only the authenticated doctor's active team associations."""
        assignments_response = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", doctor_id)
            .is_("ended_at", "null")
            .execute()
        )
        assignments = assignments_response.data or []
        if not assignments:
            return {"teams": []}

        team_ids = sorted({row["team_id"] for row in assignments})
        teams_response = (
            self.db.table("hospital_teams")
            .select(TEAM_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .in_("id", team_ids)
            .execute()
        )
        teams = teams_response.data or []
        if not teams:
            return {"teams": []}

        assignment_by_team = {row["team_id"]: row for row in assignments}
        sector_names = self._get_sector_names(
            hospital_id=hospital_id,
            sector_ids=[
                str(team["sector_id"])
                for team in teams
                if team.get("sector_id") is not None
            ],
        )

        summary = []
        for team in sorted(teams, key=lambda item: (item.get("name") or "").lower()):
            assignment = assignment_by_team.get(team["id"])
            if not assignment:
                continue
            summary.append(
                {
                    "id": team["id"],
                    "name": team["name"],
                    "sector_id": team.get("sector_id"),
                    "sector_name": sector_names.get(str(team.get("sector_id"))),
                    "my_role": assignment.get("role") or "member",
                    "is_primary": bool(assignment.get("is_primary")),
                }
            )

        return {"teams": summary}

    def get_team_or_404(self, team_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("hospital_teams")
            .select(TEAM_SELECT)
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

    def _get_sector_or_404(self, sector_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("hospital_sectors")
            .select("id, hospital_id, name, is_active")
            .eq("id", str(sector_id))
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Sector not found")
        return rows[0]

    def _resolve_sector_id(
        self,
        hospital_id: str,
        actor_id: str,
        sector_id: Optional[UUID],
        new_sector_name: Optional[str],
    ) -> str:
        if sector_id:
            return str(
                self._get_sector_or_404(sector_id=sector_id, hospital_id=hospital_id)[
                    "id"
                ]
            )
        if not new_sector_name:
            raise HTTPException(status_code=422, detail="Sector is required")

        existing = self._find_active_sector_by_name(
            hospital_id=hospital_id,
            name=new_sector_name,
        )
        if existing:
            return str(existing["id"])

        try:
            response = (
                self.db.table("hospital_sectors")
                .insert(
                    {
                        "hospital_id": hospital_id,
                        "name": new_sector_name,
                        "created_by": actor_id,
                        "updated_by": actor_id,
                        "is_active": True,
                    }
                )
                .execute()
            )
        except Exception as exc:
            if self._is_unique_violation(exc):
                existing_after_race = self._find_active_sector_by_name(
                    hospital_id=hospital_id,
                    name=new_sector_name,
                )
                if existing_after_race:
                    return str(existing_after_race["id"])
            logger.error(
                "Failed to create hospital sector",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(status_code=500, detail="Failed to create sector")

        return str(self._mutation_row(response, "Failed to create sector")["id"])

    @staticmethod
    def _mutation_row(response: object, error_detail: str) -> dict:
        data = getattr(response, "data", None)
        if isinstance(data, list) and data:
            return data[0]
        if isinstance(data, dict):
            return data
        raise HTTPException(status_code=500, detail=error_detail)

    def _mutate_assignment_rpc(
        self,
        operation: str,
        team_id: UUID,
        assignment_id: Optional[UUID],
        doctor_id: UUID,
        hospital_id: str,
        actor_id: str,
        role: Optional[str],
        is_primary: Optional[bool],
    ) -> dict:
        """Mutate a membership and reconcile campaigns in one database transaction."""
        try:
            response = self.db.rpc(
                "mutate_doctor_team_assignment",
                {
                    "p_operation": operation,
                    "p_assignment_id": str(assignment_id) if assignment_id else None,
                    "p_hospital_id": hospital_id,
                    "p_team_id": str(team_id),
                    "p_doctor_id": str(doctor_id),
                    "p_role": role,
                    "p_is_primary": is_primary,
                    "p_actor_id": actor_id,
                },
            ).execute()
        except Exception as exc:
            error_text = str(exc).lower()
            if "team_assignment_already_exists" in error_text:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Doctor already has an active assignment in this team",
                ) from exc
            if "team_assignment_not_found" in error_text:
                raise HTTPException(
                    status_code=404,
                    detail="Doctor team assignment not found",
                ) from exc
            if "team_not_found" in error_text or "doctor_not_found" in error_text:
                raise HTTPException(
                    status_code=404, detail="Team or doctor not found"
                ) from exc
            if "campaign_reconciliation_doctor_invalid" in error_text:
                raise HTTPException(status_code=404, detail="Doctor not found") from exc
            if "campaign_reconciliation_batch_limit" in error_text:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Campaign reconciliation batch limit exceeded",
                ) from exc
            logger.error(
                "Failed to mutate doctor team assignment atomically",
                extra={"operation": operation, "error_type": type(exc).__name__},
            )
            raise HTTPException(
                status_code=500,
                detail="Failed to mutate doctor team assignment",
            ) from exc

        data = getattr(response, "data", None)
        if isinstance(data, list):
            data = data[0] if data else None
        assignment = data.get("assignment") if isinstance(data, dict) else None
        if not isinstance(assignment, dict):
            raise HTTPException(
                status_code=500,
                detail="Atomic assignment mutation returned no row",
            )
        return assignment

    def _find_active_sector_by_name(
        self, hospital_id: str, name: str
    ) -> Optional[dict]:
        response = (
            self.db.table("hospital_sectors")
            .select("id, hospital_id, name, is_active")
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .ilike("name", name)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        return rows[0] if rows else None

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

    def _get_active_assignment(
        self,
        doctor_id: UUID,
        hospital_id: str,
        team_id: Optional[str] = None,
    ) -> Optional[dict]:
        response = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", str(doctor_id))
            .is_("ended_at", "null")
            .order("is_primary", desc=True)
            .order("created_at", desc=True)
            .limit(1)
        )
        if team_id:
            response = response.eq("team_id", team_id)

        response = response.execute()
        rows = response.data or []
        return rows[0] if rows else None

    def _get_assignment_or_404(
        self,
        team_id: UUID,
        assignment_id: UUID,
        hospital_id: str,
        active_only: bool = False,
    ) -> dict:
        query = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("team_id", str(team_id))
            .eq("id", str(assignment_id))
        )
        if active_only:
            query = query.is_("ended_at", "null")
        response = query.limit(1).execute()
        rows = response.data or []
        if not rows:
            raise HTTPException(
                status_code=404, detail="Doctor team assignment not found"
            )
        return rows[0]

    def _clear_primary_assignments(
        self,
        doctor_id: UUID,
        hospital_id: str,
        exclude_assignment_id: Optional[str] = None,
    ) -> None:
        query = (
            self.db.table("doctor_team_assignments")
            .update({"is_primary": False})
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", str(doctor_id))
            .eq("is_primary", True)
            .is_("ended_at", "null")
        )
        if exclude_assignment_id:
            query = query.neq("id", exclude_assignment_id)
        query.execute()

    def _doctor_has_active_team_assignment(
        self,
        doctor_id: str,
        hospital_id: str,
        team_id: str,
    ) -> bool:
        response = (
            self.db.table("doctor_team_assignments")
            .select("id")
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", doctor_id)
            .eq("team_id", team_id)
            .is_("ended_at", "null")
            .limit(1)
            .execute()
        )
        return bool(response.data)

    def _enrich_teams(self, hospital_id: str, teams: list[dict]) -> list[dict]:
        if not teams:
            return []

        team_ids = [row["id"] for row in teams]
        sectors = self._get_sector_names(
            hospital_id=hospital_id,
            sector_ids=[
                str(row["sector_id"])
                for row in teams
                if row.get("sector_id") is not None
            ],
        )
        members = self._get_active_members_by_team(
            hospital_id=hospital_id, team_ids=team_ids
        )

        enriched = []
        for team in teams:
            team_members = members.get(team["id"], [])
            enriched.append(
                {
                    **team,
                    "sector_name": sectors.get(str(team.get("sector_id"))),
                    "active_doctors_count": len(
                        {member["doctor_id"] for member in team_members}
                    ),
                    "members": team_members,
                }
            )
        return enriched

    def _get_sector_names(
        self, hospital_id: str, sector_ids: list[str]
    ) -> dict[str, str]:
        if not sector_ids:
            return {}
        response = (
            self.db.table("hospital_sectors")
            .select("id, name")
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .in_("id", sorted(set(sector_ids)))
            .execute()
        )
        return {row["id"]: row["name"] for row in response.data or []}

    def _get_active_members_by_team(
        self,
        hospital_id: str,
        team_ids: list[str],
    ) -> dict[str, list[dict]]:
        if not team_ids:
            return {}

        assignments_response = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("ended_at", "null")
            .in_("team_id", team_ids)
            .execute()
        )
        assignments = assignments_response.data or []

        assignments_by_team: dict[str, list[dict]] = {}
        for assignment in assignments:
            team_assignments = assignments_by_team.setdefault(assignment["team_id"], [])
            team_assignments.append(assignment)
            if len(team_assignments) > MEMBERS_LIMIT_PER_TEAM:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Team member limit exceeded",
                )

        doctor_ids = sorted({row["doctor_id"] for row in assignments})
        if not doctor_ids:
            return {team_id: [] for team_id in team_ids}

        doctors_response = (
            self.db.table("profiles")
            .select("id, full_name, role")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .in_("id", doctor_ids)
            .execute()
        )
        doctors = {row["id"]: row for row in doctors_response.data or []}

        members_by_team: dict[str, list[dict]] = {team_id: [] for team_id in team_ids}
        for assignment in assignments:
            doctor = doctors.get(assignment["doctor_id"])
            if not doctor:
                continue
            member = {
                "assignment_id": assignment["id"],
                "doctor_id": assignment["doctor_id"],
                "doctor_name": doctor.get("full_name") or "Doctor",
                "role": assignment.get("role") or "member",
                "is_primary": bool(assignment.get("is_primary")),
                "started_at": assignment["started_at"],
            }
            members_by_team.setdefault(assignment["team_id"], []).append(member)

        for team_members in members_by_team.values():
            team_members.sort(
                key=lambda item: (
                    not item["is_primary"],
                    item["role"],
                    item["doctor_name"].lower(),
                )
            )

        return members_by_team

    def _get_active_assignments_by_team(
        self,
        hospital_id: str,
        team_ids: list[str],
    ) -> dict[str, list[dict]]:
        if not team_ids:
            return {}
        response = (
            self.db.table("doctor_team_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("ended_at", "null")
            .in_("team_id", team_ids)
            .execute()
        )
        assignments_by_team = {team_id: [] for team_id in team_ids}
        for row in response.data or []:
            assignments_by_team.setdefault(row["team_id"], []).append(row)
        return assignments_by_team

    def _get_doctors_by_id(
        self, hospital_id: str, doctor_ids: list[str]
    ) -> dict[str, dict]:
        if not doctor_ids:
            return {}
        response = (
            self.db.table("profiles")
            .select("id, full_name, role")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .in_("id", doctor_ids)
            .execute()
        )
        return {row["id"]: row for row in response.data or []}

    def _get_published_slots_by_team_for_date(
        self,
        hospital_id: str,
        team_ids: list[str],
        slot_date: str,
    ) -> dict[str, list[dict]]:
        if not team_ids:
            return {}
        response = (
            self.db.table("schedule_slots")
            .select(
                "id, doctor_id, team_id, slot_date, shift, schedules!inner(hospital_id, status)"
            )
            .eq("schedules.hospital_id", hospital_id)
            .eq("schedules.status", "published")
            .eq("slot_date", slot_date)
            .in_("team_id", team_ids)
            .execute()
        )
        slots_by_team = {team_id: [] for team_id in team_ids}
        for row in response.data or []:
            if row.get("team_id"):
                slots_by_team.setdefault(row["team_id"], []).append(row)
        return slots_by_team

    def _get_hospital_today(self, hospital_id: str):
        timezone_name = "America/Sao_Paulo"
        try:
            response = (
                self.db.table("hospitals")
                .select("timezone")
                .eq("id", hospital_id)
                .is_("deleted_at", "null")
                .limit(1)
                .execute()
            )
            rows = response.data or []
            timezone_name = (
                rows[0].get("timezone") or timezone_name if rows else timezone_name
            )
        except Exception as exc:
            logger.warning(
                "Could not load hospital timezone; using fallback",
                extra={"hospital_id": hospital_id, "error_type": type(exc).__name__},
            )

        try:
            return datetime.now(ZoneInfo(timezone_name)).date()
        except ZoneInfoNotFoundError:
            return datetime.now(ZoneInfo("America/Sao_Paulo")).date()

    def _doctor_display_name(self, doctor: dict) -> str:
        return doctor.get("full_name") or "Doctor"

    def _count_active_doctors_by_team(
        self, hospital_id: str, team_ids: list[str]
    ) -> dict[str, int]:
        if not team_ids:
            return {}

        response = (
            self.db.table("doctor_team_assignments")
            .select("team_id, doctor_id")
            .eq("hospital_id", hospital_id)
            .is_("ended_at", "null")
            .in_("team_id", team_ids)
            .execute()
        )

        counts: dict[str, set[str]] = {}
        for row in response.data or []:
            counts.setdefault(row["team_id"], set()).add(row["doctor_id"])

        doctor_ids = sorted(
            {doctor_id for doctors in counts.values() for doctor_id in doctors}
        )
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
        )
        response = query.execute()
        rows = response.data or []
        if exclude_team_id:
            rows = [row for row in rows if row.get("id") != exclude_team_id]
        if rows:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Team name already exists for this hospital",
            )

    def _is_unique_violation(self, exc: Exception) -> bool:
        error_text = str(exc).lower()
        return (
            "23505" in error_text or "duplicate" in error_text or "unique" in error_text
        )
