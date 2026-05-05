"""
SL Academy Platform - Shift Swap Routes
Endpoints for creating, reviewing, and managing shift swap requests.
"""

import logging
from datetime import date, datetime
from typing import List
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from supabase import Client

from core.database import get_db
from models.shift_swap import (
    ShiftSwapReject,
    ShiftSwapRequestCreate,
    ShiftSwapRequestResponse,
)
from services.shift_swap_service import get_available_doctors
from utils.session import get_current_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/shift-swap", tags=["shift-swap"])


# ── POST /api/shift-swap/request ──────────────────────────────────────────────


@router.post(
    "/request", response_model=ShiftSwapRequestResponse, status_code=status.HTTP_201_CREATED
)
async def create_swap_request(
    body: ShiftSwapRequestCreate,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Doctor creates a shift swap request.
    - requester must be a doctor
    - slot must belong to the requester's hospital
    - slot must be in the future
    - target_id must differ from requester_id
    """
    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    if current_user.get("role") != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can submit swap requests")

    if str(body.target_id) == str(user_id):
        raise HTTPException(status_code=400, detail="You cannot request a swap with yourself")

    # Look up the slot and verify hospital membership via schedules join
    slot_resp = (
        db.table("schedule_slots")
        .select("id, doctor_id, slot_date, shift, schedules!inner(hospital_id)")
        .eq("id", str(body.slot_id))
        .limit(1)
        .execute()
    )
    rows = slot_resp.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Schedule slot not found")

    slot = rows[0]

    # Hospital isolation — slot must belong to the requester's hospital
    slot_hospital = slot["schedules"]["hospital_id"]
    if slot_hospital != hospital_id:
        raise HTTPException(
            status_code=403, detail="Access denied: slot does not belong to your hospital"
        )

    # Slot must be assigned to the requester
    if slot["doctor_id"] != str(user_id):
        raise HTTPException(
            status_code=403, detail="You can only request a swap for your own shifts"
        )

    # Slot must be in the future
    slot_date = date.fromisoformat(slot["slot_date"])
    if slot_date <= date.today():
        raise HTTPException(
            status_code=400, detail="Swap requests can only be made for future shifts"
        )

    # Verify target doctor exists in the same hospital and is active
    target_resp = (
        db.table("profiles")
        .select("id, full_name, role")
        .eq("id", str(body.target_id))
        .eq("hospital_id", hospital_id)
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    target_rows = target_resp.data or []
    if not target_rows:
        raise HTTPException(status_code=404, detail="Target doctor not found in your hospital")

    if target_rows[0].get("role") != "doctor":
        raise HTTPException(status_code=400, detail="Target must be a doctor")

    try:
        insert_resp = (
            db.table("shift_swap_requests")
            .insert(
                {
                    "hospital_id": hospital_id,
                    "requester_id": str(user_id),
                    "target_id": str(body.target_id),
                    "slot_id": str(body.slot_id),
                    "reason": body.reason,
                    "status": "pending",
                }
            )
            .execute()
        )
        if not insert_resp.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to create swap request",
            )
        record = insert_resp.data[0]
        logger.info(
            f"Swap request created: requester={user_id} target={body.target_id} slot={body.slot_id}"
        )
        return record

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error creating swap request: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create swap request",
        )


# ── GET /api/shift-swap/my-requests ──────────────────────────────────────────


@router.get("/my-requests", response_model=List[ShiftSwapRequestResponse])
async def get_my_requests(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Doctor sees all swap requests they have submitted, newest first.
    """
    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    try:
        resp = (
            db.table("shift_swap_requests")
            .select("*")
            .eq("requester_id", str(user_id))
            .eq("hospital_id", str(hospital_id))
            .order("created_at", desc=True)
            .execute()
        )
        return resp.data or []

    except Exception as e:
        logger.error(f"Error fetching my-requests for user {user_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch swap requests",
        )


# ── GET /api/shift-swap/incoming ─────────────────────────────────────────────


@router.get("/incoming", response_model=List[ShiftSwapRequestResponse])
async def get_incoming_requests(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Doctor sees pending swap requests where they are the target (coverage is being asked of them).
    """
    user_id = current_user["user_id"]

    try:
        resp = (
            db.table("shift_swap_requests")
            .select("*")
            .eq("target_id", str(user_id))
            .eq("status", "pending")
            .order("created_at", desc=True)
            .execute()
        )
        return resp.data or []

    except Exception as e:
        logger.error(f"Error fetching incoming requests for user {user_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch incoming swap requests",
        )


# ── GET /api/shift-swap/pending ───────────────────────────────────────────────


@router.get("/pending", response_model=List[ShiftSwapRequestResponse])
async def get_pending_requests(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Manager sees all pending swap requests for their hospital, newest first.
    """
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can view all pending requests")

    hospital_id = current_user["hospital_id"]

    try:
        resp = (
            db.table("shift_swap_requests")
            .select("*")
            .eq("hospital_id", hospital_id)
            .eq("status", "pending")
            .order("created_at", desc=True)
            .execute()
        )
        return resp.data or []

    except Exception as e:
        logger.error(f"Error fetching pending requests for hospital {hospital_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch pending swap requests",
        )


# ── GET /api/shift-swap/available-doctors/{slot_id} ──────────────────────────


@router.get("/available-doctors/{slot_id}", response_model=List[dict])
async def available_doctors_for_slot(
    slot_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Returns doctors available to cover a given slot (no shift on that day).
    Any authenticated user may call this.
    """
    hospital_id = current_user["hospital_id"]

    # Fetch the slot to get slot_date and doctor_id (to exclude)
    slot_resp = (
        db.table("schedule_slots")
        .select("id, doctor_id, slot_date, schedules!inner(hospital_id)")
        .eq("id", str(slot_id))
        .limit(1)
        .execute()
    )
    rows = slot_resp.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Schedule slot not found")

    slot = rows[0]

    # Hospital isolation
    if slot["schedules"]["hospital_id"] != hospital_id:
        raise HTTPException(
            status_code=403, detail="Access denied: slot does not belong to your hospital"
        )

    slot_date = date.fromisoformat(slot["slot_date"])
    exclude_doctor_id = slot["doctor_id"]

    available = get_available_doctors(
        db=db,
        slot_date=slot_date,
        hospital_id=hospital_id,
        exclude_doctor_id=exclude_doctor_id,
    )
    return available


# ── POST /api/shift-swap/approve/{request_id} ────────────────────────────────


@router.post("/approve/{request_id}", response_model=ShiftSwapRequestResponse)
async def approve_swap_request(
    request_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Manager approves a swap request.
    - Sets status='approved', reviewed_by, reviewed_at on the swap request.
    - Updates the schedule_slot's doctor_id to target_id (the swap target takes over).
    """
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can approve swap requests")

    manager_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    # Fetch the swap request
    req_resp = (
        db.table("shift_swap_requests")
        .select("*")
        .eq("id", str(request_id))
        .eq("hospital_id", hospital_id)
        .limit(1)
        .execute()
    )
    rows = req_resp.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Swap request not found")

    swap_req = rows[0]

    if swap_req["status"] != "pending":
        raise HTTPException(
            status_code=400,
            detail=f"Swap request is already '{swap_req['status']}' and cannot be approved",
        )

    reviewed_at = datetime.utcnow().isoformat()

    try:
        # 1. Update shift_swap_requests
        update_resp = (
            db.table("shift_swap_requests")
            .update(
                {
                    "status": "approved",
                    "reviewed_by": str(manager_id),
                    "reviewed_at": reviewed_at,
                }
            )
            .eq("id", str(request_id))
            .execute()
        )

        # 2. Update schedule_slots: assign target_id as the new doctor
        # (no transaction available — two sequential updates)
        db.table("schedule_slots").update(
            {
                "doctor_id": swap_req["target_id"],
            }
        ).eq("id", swap_req["slot_id"]).execute()

        # NOTE: WhatsApp notification to requester and target would be sent here (SS1.4/SS1.5).
        # Skipped — Twilio account not configured.

        logger.info(
            f"Swap request {request_id} approved by manager {manager_id}; "
            f"slot {swap_req['slot_id']} reassigned to doctor {swap_req['target_id']}"
        )

        # Return updated record
        final_resp = (
            db.table("shift_swap_requests").select("*").eq("id", str(request_id)).limit(1).execute()
        )
        return (final_resp.data or [{}])[0]

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error approving swap request {request_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to approve swap request",
        )


# ── POST /api/shift-swap/reject/{request_id} ─────────────────────────────────


@router.post("/reject/{request_id}", response_model=ShiftSwapRequestResponse)
async def reject_swap_request(
    request_id: UUID,
    body: ShiftSwapReject,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Manager rejects a swap request.
    - Sets status='rejected', reviewed_by, reviewed_at.
    - Does NOT modify schedule_slots.
    """
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can reject swap requests")

    manager_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    # Fetch the swap request
    req_resp = (
        db.table("shift_swap_requests")
        .select("*")
        .eq("id", str(request_id))
        .eq("hospital_id", hospital_id)
        .limit(1)
        .execute()
    )
    rows = req_resp.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Swap request not found")

    swap_req = rows[0]

    if swap_req["status"] != "pending":
        raise HTTPException(
            status_code=400,
            detail=f"Swap request is already '{swap_req['status']}' and cannot be rejected",
        )

    reviewed_at = datetime.utcnow().isoformat()

    try:
        db.table("shift_swap_requests").update(
            {
                "status": "rejected",
                "reviewed_by": str(manager_id),
                "reviewed_at": reviewed_at,
                "reason": body.reason,
            }
        ).eq("id", str(request_id)).execute()

        # NOTE: WhatsApp notification to requester would be sent here (SS1.4/SS1.5).
        # Skipped — Twilio account not configured.

        logger.info(
            f"Swap request {request_id} rejected by manager {manager_id}. Reason: {body.reason}"
        )

        # Return updated record
        final_resp = (
            db.table("shift_swap_requests").select("*").eq("id", str(request_id)).limit(1).execute()
        )
        return (final_resp.data or [{}])[0]

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error rejecting swap request {request_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reject swap request",
        )


# ── DELETE /api/shift-swap/request/{request_id} ──────────────────────────────


@router.delete("/request/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
async def withdraw_swap_request(
    request_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Doctor withdraws their own pending swap request.
    - Validates: requester_id = current user, status = 'pending'.
    - Deletes the record.
    """
    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    # Fetch the swap request
    req_resp = (
        db.table("shift_swap_requests")
        .select("id, requester_id, status")
        .eq("id", str(request_id))
        .eq("hospital_id", str(hospital_id))
        .limit(1)
        .execute()
    )
    rows = req_resp.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Swap request not found")

    swap_req = rows[0]

    if swap_req["requester_id"] != str(user_id):
        raise HTTPException(status_code=403, detail="You can only withdraw your own swap requests")

    if swap_req["status"] != "pending":
        raise HTTPException(
            status_code=400,
            detail=f"Only pending requests can be withdrawn (current status: '{swap_req['status']}')",
        )

    try:
        db.table("shift_swap_requests").delete().eq("id", str(request_id)).execute()
        logger.info(f"Swap request {request_id} withdrawn by doctor {user_id}")

    except Exception as e:
        logger.error(f"Error withdrawing swap request {request_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to withdraw swap request",
        )
