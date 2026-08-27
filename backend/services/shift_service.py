"""
Business rules for hospital-configurable shifts.

Shifts used to be three hardcoded literals duplicated across the backend and the
frontend with conflicting hours. This service is the single source of truth: it
feeds the manager grid, the doctor agenda, and the rest-period rule in
``services.shift_swap_service``.

``schedule_slots.shift`` stores ``hospital_shifts.key`` as plain text with no
foreign key (see supabase/migrations/059_hospital_shifts.sql for why), so the
referential guarantees live here — a shift is soft-deleted, never removed while
a future slot still points at it.
"""

import logging
from datetime import datetime, time, timezone
from typing import Dict, Optional, Tuple
from uuid import UUID

from fastapi import HTTPException, status
from supabase import Client

from core.database import get_admin_db
from models.shifts import (
    MAX_SHIFTS_PER_HOSPITAL,
    HospitalShiftCreate,
    HospitalShiftReorder,
    HospitalShiftUpdate,
)

logger = logging.getLogger(__name__)

SHIFT_SELECT = (
    "id, hospital_id, key, label, start_time, end_time, color, position, "
    "is_active, created_at, updated_at"
)

# Free-text shift labels written by the AI rostering flow. They predate
# hospital_shifts and are still present in schedule_slots, so the rest-period
# rule keeps resolving them when a hospital has no matching configured shift.
LEGACY_SHIFT_WINDOWS: Dict[str, Tuple[int, int]] = {
    "manhã": (7 * 60, 13 * 60),
    "tarde": (13 * 60, 19 * 60),
    "noite": (19 * 60, 7 * 60),
    "plantão": (7 * 60, 19 * 60),
}

SHIFT_IN_USE_MESSAGE = (
    "Este turno já está sendo usado em plantões futuros. "
    "Remova ou realoque esses plantões antes de desativá-lo."
)


def _to_minutes(value: object) -> Optional[int]:
    """Normalize a PostgREST TIME ('HH:MM:SS') or a datetime.time into minutes."""
    if isinstance(value, time):
        return value.hour * 60 + value.minute
    if not isinstance(value, str):
        return None
    parts = value.split(":")
    if len(parts) < 2:
        return None
    try:
        return int(parts[0]) * 60 + int(parts[1])
    except ValueError:
        return None


class ShiftService:
    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    # ── Reads ────────────────────────────────────────────────────────────────

    def list_shifts(self, hospital_id: str, include_inactive: bool = True) -> list[dict]:
        query = (
            self.db.table("hospital_shifts")
            .select(SHIFT_SELECT)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
        )
        if not include_inactive:
            query = query.eq("is_active", True)

        response = (
            query.order("position", desc=False)
            .order("start_time", desc=False)
            .limit(MAX_SHIFTS_PER_HOSPITAL)
            .execute()
        )
        return response.data or []

    def get_shift_windows(self, hospital_id: str) -> Dict[str, Tuple[int, int]]:
        """Map shift key → (start_minutes, end_minutes) for rest-period maths.

        Minutes, not whole hours: a configured shift may start at 06:30, which the
        previous hour-based ``_SHIFT_HOURS`` table could not express.
        """
        windows: Dict[str, Tuple[int, int]] = dict(LEGACY_SHIFT_WINDOWS)
        for shift in self.list_shifts(hospital_id=hospital_id):
            start = _to_minutes(shift.get("start_time"))
            end = _to_minutes(shift.get("end_time"))
            if start is None or end is None:
                logger.warning(
                    "Skipping shift with unparsable time window",
                    extra={"shift_id": shift.get("id")},
                )
                continue
            windows[str(shift["key"])] = (start, end)
        return windows

    def get_shift_order(self, hospital_id: str) -> Dict[str, int]:
        """Map shift key → display position, replacing the old canonical order."""
        return {
            str(shift["key"]): int(shift.get("position") or 0)
            for shift in self.list_shifts(hospital_id=hospital_id)
        }

    def get_active_shift_or_400(self, hospital_id: str, key: str) -> dict:
        """Resolve the shift a slot is being assigned to, scoped to the tenant."""
        normalized = (key or "").strip()
        if not normalized:
            raise HTTPException(status_code=400, detail="Shift is required")

        response = (
            self.db.table("hospital_shifts")
            .select(SHIFT_SELECT)
            .eq("hospital_id", hospital_id)
            .eq("key", normalized)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Turno '{normalized}' não está configurado para este hospital. "
                    "Cadastre-o em Configurar turnos antes de usá-lo na escala."
                ),
            )
        return rows[0]

    def get_shift_or_404(self, shift_id: UUID, hospital_id: str) -> dict:
        response = (
            self.db.table("hospital_shifts")
            .select(SHIFT_SELECT)
            .eq("id", str(shift_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Shift not found")
        return rows[0]

    # ── Writes ───────────────────────────────────────────────────────────────

    def create_shift(
        self,
        hospital_id: str,
        actor_id: str,
        payload: HospitalShiftCreate,
    ) -> dict:
        existing = self.list_shifts(hospital_id=hospital_id)
        if len(existing) >= MAX_SHIFTS_PER_HOSPITAL:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Limite de {MAX_SHIFTS_PER_HOSPITAL} turnos por hospital atingido.",
            )
        if any(shift["key"] == payload.key for shift in existing):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Já existe um turno com a chave '{payload.key}'.",
            )

        position = payload.position
        if position is None:
            position = max((int(s.get("position") or 0) for s in existing), default=-1) + 1

        try:
            response = (
                self.db.table("hospital_shifts")
                .insert(
                    {
                        "hospital_id": hospital_id,
                        "key": payload.key,
                        "label": payload.label,
                        "start_time": payload.start_time.isoformat(),
                        "end_time": payload.end_time.isoformat(),
                        "color": payload.color,
                        "position": position,
                        "is_active": True,
                        "created_by": actor_id,
                        "updated_by": actor_id,
                    }
                )
                .execute()
            )
        except Exception as exc:
            if self._is_unique_violation(exc):
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Já existe um turno com a chave '{payload.key}'.",
                )
            logger.exception(
                "Failed to create hospital shift",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(status_code=500, detail="Failed to create shift")

        return self._mutation_row(response, "Failed to create shift")

    def update_shift(
        self,
        shift_id: UUID,
        hospital_id: str,
        actor_id: str,
        payload: HospitalShiftUpdate,
    ) -> dict:
        shift = self.get_shift_or_404(shift_id=shift_id, hospital_id=hospital_id)
        updates = payload.model_dump(exclude_unset=True)
        if not updates:
            raise HTTPException(status_code=400, detail="No updates provided")

        start_time = updates.get("start_time") or shift.get("start_time")
        end_time = updates.get("end_time") or shift.get("end_time")
        if _to_minutes(start_time) == _to_minutes(end_time):
            raise HTTPException(status_code=400, detail="Shift start and end times must differ")

        # Deactivating through PATCH must honour the same guard as the explicit
        # deactivate route, otherwise it becomes a way around it.
        if updates.get("is_active") is False and shift.get("is_active"):
            self._raise_if_shift_in_use(hospital_id=hospital_id, key=str(shift["key"]))

        for field in ("start_time", "end_time"):
            if isinstance(updates.get(field), time):
                updates[field] = updates[field].isoformat()

        updates["updated_by"] = actor_id

        response = (
            self.db.table("hospital_shifts")
            .update(updates)
            .eq("id", str(shift_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        return self._mutation_row(response, "Failed to update shift")

    def deactivate_shift(self, shift_id: UUID, hospital_id: str, actor_id: str) -> dict:
        shift = self.get_shift_or_404(shift_id=shift_id, hospital_id=hospital_id)
        self._raise_if_shift_in_use(hospital_id=hospital_id, key=str(shift["key"]))

        response = (
            self.db.table("hospital_shifts")
            .update(
                {
                    "is_active": False,
                    "deleted_at": datetime.now(timezone.utc).isoformat(),
                    "updated_by": actor_id,
                }
            )
            .eq("id", str(shift_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        deleted = self._mutation_row(response, "Failed to deactivate shift")
        return {**shift, **deleted}

    def reorder_shifts(
        self, hospital_id: str, actor_id: str, payload: HospitalShiftReorder
    ) -> list[dict]:
        known_ids = {str(shift["id"]) for shift in self.list_shifts(hospital_id)}
        for item in payload.shifts:
            if str(item.id) not in known_ids:
                raise HTTPException(status_code=404, detail="Shift not found")

        for item in payload.shifts:
            (
                self.db.table("hospital_shifts")
                .update({"position": item.position, "updated_by": actor_id})
                .eq("id", str(item.id))
                .eq("hospital_id", hospital_id)
                .is_("deleted_at", "null")
                .execute()
            )
        return self.list_shifts(hospital_id=hospital_id)

    # ── Internals ────────────────────────────────────────────────────────────

    def _raise_if_shift_in_use(self, hospital_id: str, key: str) -> None:
        """Block removal while future slots still reference the key.

        Past slots are deliberately allowed to keep a retired key: the schedule is
        a historical record and rewriting it would falsify what was worked.
        """
        today = datetime.now(timezone.utc).date().isoformat()
        response = (
            self.db.table("schedule_slots")
            .select("id, schedules!inner(hospital_id)")
            .eq("shift", key)
            .eq("schedules.hospital_id", hospital_id)
            .gte("slot_date", today)
            .limit(1)
            .execute()
        )
        if response.data:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=SHIFT_IN_USE_MESSAGE)

    @staticmethod
    def _mutation_row(response: object, error_detail: str) -> dict:
        data = getattr(response, "data", None)
        if isinstance(data, list) and data:
            return data[0]
        if isinstance(data, dict):
            return data
        raise HTTPException(status_code=500, detail=error_detail)

    @staticmethod
    def _is_unique_violation(exc: Exception) -> bool:
        error_text = str(exc).lower()
        return "23505" in error_text or "duplicate" in error_text or "unique" in error_text
