"""
SL Academy Platform - Rostering Service (Sprint 0)
Pure deterministic rostering logic — NO AI, NO Groq, NO function calling.

Extracted from ai_rostering.py. All Supabase query logic is preserved exactly;
only the Groq/LLM orchestration wrapper has been removed.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from core.database import Database
from models.shift_swap import ShiftSwapStatus

logger = logging.getLogger(__name__)


class RosteringService:
    """Pure rostering logic — NO AI, NO function calling"""

    def __init__(self, hospital_id: str, user_id: Optional[str] = None):
        self.hospital_id = hospital_id
        self.user_id = user_id
        self.db = Database.get_client()

    # ── Credential check (non-raising) ────────────────────────────────────────

    async def _check_credentials(
        self, doctor_id: str, track_id: str
    ) -> tuple[bool, str]:
        """
        Validate that a doctor holds active certification for a track.

        Returns (passed: bool, reason: str).
        Errors fail-closed so an unavailable validation path cannot allow an
        uncertified doctor into a restricted shift.
        """
        try:
            track_resp = (
                self.db.table("tracks")
                .select("title, required_score")
                .eq("id", track_id)
                .is_("deleted_at", "null")
                .single()
                .execute()
            )
            if not track_resp.data:
                return (
                    False,
                    "Track obrigatória não encontrada; não foi possível validar.",
                )

            required_score = track_resp.data.get("required_score")
            if required_score is None:
                return True, ""  # no score requirement on this track

            track_title = track_resp.data["title"]

            lessons_resp = (
                self.db.table("lessons")
                .select("id, title")
                .eq("track_id", track_id)
                .is_("deleted_at", "null")
                .execute()
            )
            if not lessons_resp.data:
                return (
                    False,
                    "Track obrigatória sem aulas; não foi possível validar certificação.",
                )

            lesson_ids = [lesson["id"] for lesson in lessons_resp.data]

            attempts_resp = (
                self.db.table("test_attempts")
                .select("lesson_id, score")
                .eq("profile_id", doctor_id)
                .eq("type", "post")
                .in_("lesson_id", lesson_ids)
                .execute()
            )

            best_scores: dict[str, float] = {}
            for attempt in attempts_resp.data or []:
                lid = attempt["lesson_id"]
                if lid not in best_scores or attempt["score"] > best_scores[lid]:
                    best_scores[lid] = float(attempt["score"])

            failed = [
                lid
                for lid in lesson_ids
                if best_scores.get(lid) is None
                or best_scores[lid] < float(required_score)
            ]

            if failed:
                return False, (
                    f"Médico não possui certificação mínima ({required_score}%) "
                    f"para a track '{track_title}'. "
                    f"{len(failed)}/{len(lesson_ids)} aulas pendentes."
                )

            return True, ""

        except Exception as exc:
            logger.warning(f"Credential check error: {exc}")
            return (
                False,
                "Não foi possível validar credenciais no momento. Tente novamente.",
            )

    # ── Core service methods ──────────────────────────────────────────────────

    async def get_doctor_schedule(
        self,
        doctor_id: str,
        start_date: str,
        end_date: str,
        include_drafts: bool = False,
    ) -> List[Dict[str, Any]]:
        """
        Fetch the list of scheduled shifts for a specific doctor between two dates.

        Returns: [{slot_id, slot_date, shift, notes, week_start}, ...]
        Filters by hospital_id for data isolation. Draft weeks are only
        returned when include_drafts is set (managers): this client uses the
        service role, so RLS does not hide them.
        """
        query = (
            self.db.table("schedule_slots")
            .select(
                "id, slot_date, shift, notes, "
                "schedules!inner(week_start, status, hospital_id)"
            )
            .eq("doctor_id", doctor_id)
            .eq("schedules.hospital_id", self.hospital_id)
            .gte("slot_date", start_date)
            .lte("slot_date", end_date)
        )
        if not include_drafts:
            # `!inner` makes this drop the slot row, not just empty the embed.
            query = query.eq("schedules.status", "published")
        resp = query.order("slot_date").execute()
        return [
            {
                "slot_id": s["id"],
                "slot_date": s["slot_date"],
                "shift": s["shift"],
                "notes": s.get("notes"),
                "week_start": s["schedules"]["week_start"]
                if s.get("schedules")
                else None,
            }
            for s in (resp.data or [])
            if (s.get("schedules") or {}).get("hospital_id") == self.hospital_id
            and (
                include_drafts
                or (s.get("schedules") or {}).get("status") == "published"
            )
        ]

    async def get_available_doctors(
        self, slot_date: str, shift: str
    ) -> List[Dict[str, Any]]:
        """
        List all active doctors in the hospital who are NOT already scheduled
        for a given date and shift. Applies credential filtering when a required
        track is set on the schedule.

        Returns: [{doctor_id, full_name, email}, ...]
        """
        # All active doctors in hospital
        all_doctors_resp = (
            self.db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", self.hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .execute()
        )
        all_doctors = {d["id"]: d for d in (all_doctors_resp.data or [])}

        # Doctors already scheduled for this slot_date + shift
        busy_resp = (
            self.db.table("schedule_slots")
            .select("doctor_id, schedules(hospital_id)")
            .eq("slot_date", slot_date)
            .eq("shift", shift)
            .execute()
        )
        busy_ids = {
            s["doctor_id"]
            for s in (busy_resp.data or [])
            if s.get("schedules", {}).get("hospital_id") == self.hospital_id
        }

        available = [
            {
                "doctor_id": d["id"],
                "full_name": d["full_name"],
                "email": d.get("email", ""),
            }
            for did, d in all_doctors.items()
            if did not in busy_ids
        ]

        # Credential filter: if any schedule for this date+shift has a
        # required_track_id, filter out doctors who are not certified.
        schedule_resp = (
            self.db.table("schedule_slots")
            .select("schedules(required_track_id)")
            .eq("slot_date", slot_date)
            .eq("shift", shift)
            .execute()
        )
        required_track_ids = {
            s["schedules"]["required_track_id"]
            for s in (schedule_resp.data or [])
            if s.get("schedules", {}).get("required_track_id")
        }

        if required_track_ids:
            track_id = next(iter(required_track_ids))  # use first requirement
            filtered = []
            for doc in available:
                passed, _ = await self._check_credentials(doc["doctor_id"], track_id)
                if passed:
                    filtered.append(doc)
            available = filtered

        return available

    async def request_shift_swap(
        self,
        requester_id: str,
        slot_id: str,
        target_doctor_id: str,
        reason: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Create a pending shift swap request.

        Validations:
        - Slot must belong to the requester
        - Slot must belong to this hospital
        - Cannot swap with self
        - No duplicate pending swap for the same slot
        - Target doctor must hold required track certification (if any)

        Returns: {swap_request_id, status: "pending", message} or {error: str}
        """
        # Verify the slot belongs to the requester and this hospital
        slot_resp = (
            self.db.table("schedule_slots")
            .select("id, doctor_id, schedules(hospital_id)")
            .eq("id", slot_id)
            .single()
            .execute()
        )
        if not slot_resp.data:
            return {"error": "Slot not found."}

        slot = slot_resp.data
        if slot["doctor_id"] != requester_id:
            return {"error": "You can only swap your own slots."}
        if slot.get("schedules", {}).get("hospital_id") != self.hospital_id:
            return {"error": "Slot does not belong to your hospital."}
        if target_doctor_id == requester_id:
            return {"error": "You cannot swap a slot with yourself."}

        # Credential check: target doctor must hold required track certification
        slot_full_resp = (
            self.db.table("schedule_slots")
            .select("schedules(id, required_track_id)")
            .eq("id", slot_id)
            .single()
            .execute()
        )
        if slot_full_resp.data:
            req_track = slot_full_resp.data.get("schedules", {}).get(
                "required_track_id"
            )
            if req_track:
                passed, cred_reason = await self._check_credentials(
                    target_doctor_id, req_track
                )
                if not passed:
                    return {"error": f"Troca bloqueada: {cred_reason}"}

        # Check no pending swap already exists for this slot
        existing_resp = (
            self.db.table("shift_swap_requests")
            .select("id")
            .eq("slot_id", slot_id)
            .eq("status", ShiftSwapStatus.PENDING_MANAGER.value)
            .execute()
        )
        if existing_resp.data:
            return {"error": "A pending swap request already exists for this slot."}

        insert_resp = (
            self.db.table("shift_swap_requests")
            .insert(
                {
                    "hospital_id": self.hospital_id,
                    "requester_id": requester_id,
                    "target_id": target_doctor_id,
                    "slot_id": slot_id,
                    "reason": reason or None,
                    "status": ShiftSwapStatus.PENDING_MANAGER.value,
                }
            )
            .execute()
        )

        if insert_resp.data:
            req = insert_resp.data[0]
            return {
                "swap_request_id": req["id"],
                "status": ShiftSwapStatus.PENDING_MANAGER.value,
                "message": "Swap request created. Awaiting manager approval.",
            }
        return {"error": "Failed to create swap request."}

    async def get_swap_requests(
        self, requester_id: str, status: str = "all"
    ) -> List[Dict[str, Any]]:
        """
        List shift swap requests for a given requester, optionally filtered by status.

        Returns: [{id, status, reason, created_at, target_id, slot_id}, ...]
        """
        query = (
            self.db.table("shift_swap_requests")
            .select("id, status, reason, created_at, target_id, slot_id")
            .eq("hospital_id", self.hospital_id)
            .eq("requester_id", requester_id)
        )
        if status != "all":
            query = query.eq("status", status)
        resp = query.order("created_at", desc=True).execute()
        return resp.data or []
