"""
SL Academy Platform - Shift Swap Service
Business logic for shift swap requests.
"""

import logging
from datetime import date
from typing import List

from supabase import Client

logger = logging.getLogger(__name__)


def get_available_doctors(
    db: Client,
    slot_date: date,
    hospital_id: str,
    exclude_doctor_id: str,
) -> List[dict]:
    """
    Returns doctors in the hospital who have no slot on slot_date.
    Excludes the requesting doctor.

    Joins schedule_slots → schedules to scope by hospital_id (RLS-safe).
    """
    try:
        # Get all doctor IDs that already have a slot on that date in this hospital
        # via: schedule_slots JOIN schedules ON schedule_slots.schedule_id = schedules.id
        # WHERE schedules.hospital_id = hospital_id AND slot_date = slot_date
        busy_resp = (
            db.table("schedule_slots")
            .select("doctor_id, schedules!inner(hospital_id)")
            .eq("slot_date", slot_date.isoformat())
            .eq("schedules.hospital_id", hospital_id)
            .execute()
        )
        busy_ids = {row["doctor_id"] for row in (busy_resp.data or [])}
        busy_ids.add(exclude_doctor_id)

        # Get all active doctors in hospital
        doctors_resp = (
            db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .execute()
        )
        available = [d for d in (doctors_resp.data or []) if d["id"] not in busy_ids]
        return available

    except Exception as e:
        logger.error(f"get_available_doctors error: {e}")
        return []
