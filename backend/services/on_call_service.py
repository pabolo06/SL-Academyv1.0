"""
Business rules for the on-call (sobreaviso) roster.

Sobreaviso is deliberately NOT modelled as a plantão: the specialist is usually
not a platform user, the period does not count as worked hours and must never
reach the billing export. See supabase/migrations/065_on_call_roster.sql.

The point of the feature is the doctor on duty finding a phone number at 3am, so
every read here is scoped to the caller's hospital and there is no public path.
"""

import logging
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, status
from supabase import Client

from core.database import get_admin_db
from models.on_call import (
    OnCallAssignmentCreate,
    OnCallAssignmentUpdate,
    OnCallContactCreate,
    OnCallContactUpdate,
    OnCallSpecialtyCreate,
    OnCallSpecialtyUpdate,
)

logger = logging.getLogger(__name__)

# Same fallback as backend/api/routes/schedule.py — a hospital row predating the
# timezone column must not make the roster read as UTC.
DEFAULT_HOSPITAL_TIMEZONE = "America/Sao_Paulo"

SPECIALTY_SELECT = "id, hospital_id, name, position, is_active, created_at"
CONTACT_SELECT = (
    "id, hospital_id, specialty_id, full_name, phone, crm, notes, "
    "profile_id, is_active, created_at"
)
ASSIGNMENT_SELECT = (
    "id, hospital_id, specialty_id, contact_id, starts_at, ends_at, notes, created_at"
)

# Guard-rail for the roster window: the manager types dates, and a typo like
# year 2206 would otherwise scan the whole table.
MAX_ROSTER_DAYS = 186


class OnCallService:
    def __init__(self, db: Optional[Client] = None, admin_db: Optional[Client] = None):
        self.db = db or get_admin_db()
        # Soft delete precisa do service role: um UPDATE via cliente RLS com o
        # return=representation padrão tenta reler a linha que a policy de SELECT
        # já escondeu, devolvendo 404/500 falso.
        self.admin_db = admin_db or get_admin_db()

    # ── Timezone ─────────────────────────────────────────────────────────────

    def get_timezone(self, hospital_id: str) -> ZoneInfo:
        response = (
            self.db.table("hospitals")
            .select("timezone")
            .eq("id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        name = (rows[0].get("timezone") if rows else None) or DEFAULT_HOSPITAL_TIMEZONE
        try:
            return ZoneInfo(name)
        except ZoneInfoNotFoundError:
            logger.warning(
                "Invalid hospital timezone; using fallback",
                extra={"hospital_id": hospital_id},
            )
            return ZoneInfo(DEFAULT_HOSPITAL_TIMEZONE)

    # ── Specialties ──────────────────────────────────────────────────────────

    def list_specialties(self, hospital_id: str, include_inactive: bool = True) -> list[dict]:
        query = (
            self.db.table("on_call_specialties")
            .select(SPECIALTY_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
        )
        if not include_inactive:
            query = query.eq("is_active", True)
        response = query.order("position", desc=False).order("name", desc=False).execute()
        return response.data or []

    def get_specialty_or_404(self, specialty_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("on_call_specialties")
            .select(SPECIALTY_SELECT)
            .eq("id", str(specialty_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Especialidade não encontrada")
        return rows[0]

    def create_specialty(self, hospital_id: str, payload: OnCallSpecialtyCreate) -> dict:
        existing = self.list_specialties(hospital_id=hospital_id)
        if any(s["name"].strip().lower() == payload.name.lower() for s in existing):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Já existe a especialidade '{payload.name}'.",
            )

        position = payload.position
        if position is None:
            position = max((int(s.get("position") or 0) for s in existing), default=-1) + 1

        response = (
            self.db.table("on_call_specialties")
            .insert(
                {
                    "hospital_id": hospital_id,
                    "name": payload.name,
                    "position": position,
                }
            )
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=500, detail="Falha ao criar especialidade")
        return response.data[0]

    def update_specialty(
        self, specialty_id: UUID, hospital_id: str, payload: OnCallSpecialtyUpdate
    ) -> dict:
        self.get_specialty_or_404(specialty_id, hospital_id)
        update_data = payload.model_dump(exclude_unset=True)
        if not update_data:
            raise HTTPException(status_code=400, detail="Nenhum campo para atualizar")

        response = (
            self.db.table("on_call_specialties")
            .update(update_data)
            .eq("id", str(specialty_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Especialidade não encontrada")
        return response.data[0]

    def delete_specialty(self, specialty_id: UUID, hospital_id: str) -> None:
        """Soft delete a specialty along with its contacts and assignments.

        Cascata explícita: a FK é ON DELETE CASCADE, que não dispara em soft
        delete. Sem isto, contatos e escalas ficariam órfãos e visíveis.
        """
        self.get_specialty_or_404(specialty_id, hospital_id)
        deleted_at = datetime.now(timezone.utc).isoformat()

        for table in ("on_call_assignments", "on_call_contacts", "on_call_specialties"):
            column = "id" if table == "on_call_specialties" else "specialty_id"
            (
                self.admin_db.table(table)
                .update({"deleted_at": deleted_at})
                .eq(column, str(specialty_id))
                .eq("hospital_id", hospital_id)
                .is_("deleted_at", "null")
                .execute()
            )

    # ── Contacts ─────────────────────────────────────────────────────────────

    def list_contacts(
        self,
        hospital_id: str,
        specialty_id: Optional[UUID] = None,
        include_inactive: bool = True,
    ) -> list[dict]:
        query = (
            self.db.table("on_call_contacts")
            .select(CONTACT_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
        )
        if specialty_id is not None:
            query = query.eq("specialty_id", str(specialty_id))
        if not include_inactive:
            query = query.eq("is_active", True)
        return query.order("full_name", desc=False).execute().data or []

    def get_contact_or_404(self, contact_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("on_call_contacts")
            .select(CONTACT_SELECT)
            .eq("id", str(contact_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Contato não encontrado")
        return rows[0]

    def create_contact(self, hospital_id: str, payload: OnCallContactCreate) -> dict:
        # Valida o tenant da especialidade antes do insert: o trigger da migration
        # 065 também barra, mas de lá o erro chega como 500.
        self.get_specialty_or_404(payload.specialty_id, hospital_id)
        if payload.profile_id is not None:
            self._assert_profile_in_hospital(payload.profile_id, hospital_id)

        response = (
            self.db.table("on_call_contacts")
            .insert(
                {
                    "hospital_id": hospital_id,
                    "specialty_id": str(payload.specialty_id),
                    "full_name": payload.full_name,
                    "phone": payload.phone,
                    "crm": payload.crm,
                    "notes": payload.notes,
                    "profile_id": str(payload.profile_id) if payload.profile_id else None,
                }
            )
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=500, detail="Falha ao criar contato")
        return response.data[0]

    def update_contact(
        self, contact_id: UUID, hospital_id: str, payload: OnCallContactUpdate
    ) -> dict:
        self.get_contact_or_404(contact_id, hospital_id)
        update_data = payload.model_dump(exclude_unset=True)
        if not update_data:
            raise HTTPException(status_code=400, detail="Nenhum campo para atualizar")

        if update_data.get("profile_id") is not None:
            self._assert_profile_in_hospital(update_data["profile_id"], hospital_id)
        if "profile_id" in update_data and update_data["profile_id"] is not None:
            update_data["profile_id"] = str(update_data["profile_id"])

        response = (
            self.db.table("on_call_contacts")
            .update(update_data)
            .eq("id", str(contact_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Contato não encontrado")
        return response.data[0]

    def delete_contact(self, contact_id: UUID, hospital_id: str) -> None:
        """Soft delete a contact and the assignments that point at it."""
        self.get_contact_or_404(contact_id, hospital_id)
        deleted_at = datetime.now(timezone.utc).isoformat()

        (
            self.admin_db.table("on_call_assignments")
            .update({"deleted_at": deleted_at})
            .eq("contact_id", str(contact_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        (
            self.admin_db.table("on_call_contacts")
            .update({"deleted_at": deleted_at})
            .eq("id", str(contact_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )

    def _assert_profile_in_hospital(self, profile_id: UUID, hospital_id: str) -> None:
        response = (
            self.db.table("profiles")
            .select("id")
            .eq("id", str(profile_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        if not (response.data or []):
            raise HTTPException(status_code=404, detail="Perfil não encontrado neste hospital")

    # ── Assignments ──────────────────────────────────────────────────────────

    def create_assignment(
        self, hospital_id: str, actor_id: str, payload: OnCallAssignmentCreate
    ) -> dict:
        contact = self.get_contact_or_404(payload.contact_id, hospital_id)

        response = (
            self.db.table("on_call_assignments")
            .insert(
                {
                    "hospital_id": hospital_id,
                    # A especialidade vem do contato, não do cliente: assim não há
                    # como gravar uma escala apontando para outra especialidade.
                    "specialty_id": contact["specialty_id"],
                    "contact_id": str(payload.contact_id),
                    "starts_at": payload.starts_at.isoformat(),
                    "ends_at": payload.ends_at.isoformat(),
                    "notes": payload.notes,
                    "created_by": actor_id,
                }
            )
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=500, detail="Falha ao criar sobreaviso")
        return self._enrich([response.data[0]], hospital_id)[0]

    def update_assignment(
        self, assignment_id: UUID, hospital_id: str, payload: OnCallAssignmentUpdate
    ) -> dict:
        current = self.get_assignment_or_404(assignment_id, hospital_id)
        update_data = payload.model_dump(exclude_unset=True)
        if not update_data:
            raise HTTPException(status_code=400, detail="Nenhum campo para atualizar")

        if "contact_id" in update_data and update_data["contact_id"] is not None:
            contact = self.get_contact_or_404(update_data["contact_id"], hospital_id)
            update_data["contact_id"] = str(contact["id"])
            update_data["specialty_id"] = contact["specialty_id"]

        # Revalida a janela quando só uma das pontas muda: o model_validator não
        # enxerga o valor que ficou no banco.
        starts_at = update_data.get("starts_at") or current["starts_at"]
        ends_at = update_data.get("ends_at") or current["ends_at"]
        if _to_datetime(ends_at) <= _to_datetime(starts_at):
            raise HTTPException(
                status_code=422,
                detail="O fim do sobreaviso deve ser depois do início",
            )

        for field in ("starts_at", "ends_at"):
            if isinstance(update_data.get(field), datetime):
                update_data[field] = update_data[field].isoformat()

        response = (
            self.db.table("on_call_assignments")
            .update(update_data)
            .eq("id", str(assignment_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        if not response.data:
            raise HTTPException(status_code=404, detail="Sobreaviso não encontrado")
        return self._enrich([response.data[0]], hospital_id)[0]

    def get_assignment_or_404(self, assignment_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("on_call_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("id", str(assignment_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Sobreaviso não encontrado")
        return rows[0]

    def delete_assignment(self, assignment_id: UUID, hospital_id: str) -> None:
        self.get_assignment_or_404(assignment_id, hospital_id)
        (
            self.admin_db.table("on_call_assignments")
            .update({"deleted_at": datetime.now(timezone.utc).isoformat()})
            .eq("id", str(assignment_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )

    # ── Reads for the doctor ─────────────────────────────────────────────────

    def list_assignments(self, hospital_id: str, start: datetime, end: datetime) -> list[dict]:
        """Assignments overlapping [start, end).

        Overlap, not containment: um sobreaviso de sexta 07h a segunda 07h precisa
        aparecer na consulta de sábado, mesmo começando antes da janela.
        """
        if end <= start:
            raise HTTPException(
                status_code=422, detail="O fim do período deve ser depois do início"
            )
        if end - start > timedelta(days=MAX_ROSTER_DAYS):
            raise HTTPException(
                status_code=422,
                detail=f"Período muito longo. Máximo de {MAX_ROSTER_DAYS} dias.",
            )

        rows = (
            self.db.table("on_call_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .lt("starts_at", end.isoformat())
            .gt("ends_at", start.isoformat())
            .order("starts_at", desc=False)
            .execute()
        ).data or []
        return self._enrich(rows, hospital_id)

    def get_now(self, hospital_id: str, as_of: Optional[datetime] = None) -> dict:
        """Who is on call right now, grouped by specialty."""
        tz = self.get_timezone(hospital_id)
        moment = (as_of or datetime.now(timezone.utc)).astimezone(tz)

        active = (
            self.db.table("on_call_assignments")
            .select(ASSIGNMENT_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .lte("starts_at", moment.isoformat())
            .gt("ends_at", moment.isoformat())
            .order("starts_at", desc=False)
            .execute()
        ).data or []
        enriched = self._enrich(active, hospital_id)

        by_specialty: dict[str, list[dict]] = {}
        for row in enriched:
            by_specialty.setdefault(str(row["specialty_id"]), []).append(row)

        # Especialidade sem cobertura continua na lista, com on_call vazio: o
        # plantonista precisa distinguir "ninguém de sobreaviso" de "ninguém
        # cadastrou a escala".
        specialties = [
            {
                "specialty_id": specialty["id"],
                "specialty_name": specialty["name"],
                "on_call": by_specialty.get(str(specialty["id"]), []),
            }
            for specialty in self.list_specialties(hospital_id=hospital_id, include_inactive=False)
        ]

        return {
            "as_of": moment,
            "timezone": str(tz),
            "specialties": specialties,
        }

    def _enrich(self, rows: list[dict], hospital_id: str) -> list[dict]:
        """Attach specialty and contact detail without an N+1 per row."""
        if not rows:
            return []

        specialties = {str(s["id"]): s for s in self.list_specialties(hospital_id=hospital_id)}
        contacts = {str(c["id"]): c for c in self.list_contacts(hospital_id=hospital_id)}

        enriched: list[dict] = []
        for row in rows:
            contact = contacts.get(str(row["contact_id"]))
            specialty = specialties.get(str(row["specialty_id"]))
            if contact is None or specialty is None:
                # Contato ou especialidade soft-deleted sem a escala junto: não dá
                # para mostrar um telefone que não existe mais.
                logger.warning(
                    "Skipping on-call assignment with missing contact/specialty",
                    extra={"assignment_id": row.get("id")},
                )
                continue
            enriched.append(
                {
                    "id": row["id"],
                    "specialty_id": row["specialty_id"],
                    "specialty_name": specialty["name"],
                    "contact_id": row["contact_id"],
                    "contact_name": contact["full_name"],
                    "phone": contact["phone"],
                    "crm": contact.get("crm"),
                    "starts_at": row["starts_at"],
                    "ends_at": row["ends_at"],
                    "notes": row.get("notes"),
                }
            )
        return enriched


def _to_datetime(value: object) -> datetime:
    if isinstance(value, datetime):
        return value
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
