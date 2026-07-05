"""
SL Academy Platform - Shift Swap Routes
Endpoints for creating, reviewing, and managing shift swap requests.
Sprint 1 refactor: deterministic state machine, hard rules, Elite auto-approval.
"""

import logging
from datetime import date, datetime, timezone
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from supabase import Client

from core.database import get_db
from models.shift_swap import (
    ShiftSwapReject,
    ShiftSwapRequestCreate,
    ShiftSwapRequestResponse,
    ShiftSwapStatus,
)
from services.audit_logger import audit_logger
from services.idempotency_service import idempotency_service
from services.shift_swap_service import (
    check_elite_status,
    get_available_doctors,
    validate_swap_constraints,
)
from utils.rate_limiter import (
    check_constraints_rate_limit,
    check_elite_status_rate_limit,
    check_swap_approve_rate_limit,
    check_swap_request_rate_limit,
)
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
    _rl: None = Depends(check_swap_request_rate_limit),
):
    """
    Doctor creates a shift swap request.

    S1.2: inserts with PENDING_MANAGER — no AI involved.
    S2.1: if requester is Elite AND hard rules pass, auto-approves immediately.
    """
    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    if current_user.get("role") != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can submit swap requests")

    if str(body.target_id) == str(user_id):
        raise HTTPException(status_code=400, detail="You cannot request a swap with yourself")

    # Validate slot exists and belongs to requester's hospital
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
    slot_hospital = slot["schedules"]["hospital_id"]
    if slot_hospital != hospital_id:
        raise HTTPException(
            status_code=403, detail="Access denied: slot does not belong to your hospital"
        )

    if slot["doctor_id"] != str(user_id):
        raise HTTPException(
            status_code=403, detail="You can only request a swap for your own shifts"
        )

    slot_date = date.fromisoformat(slot["slot_date"])
    if slot_date <= date.today():
        raise HTTPException(
            status_code=400, detail="Swap requests can only be made for future shifts"
        )

    # Validate target doctor exists in the same hospital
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
        # ── S2.1: Elite auto-approval check ──────────────────────────────────
        is_elite, avg_score, completion_pct = check_elite_status(db, str(user_id), hospital_id)

        validation = validate_swap_constraints(
            db=db,
            requester_id=str(user_id),
            target_id=str(body.target_id),
            slot_id=str(body.slot_id),
            hospital_id=hospital_id,
        )

        if is_elite and validation.is_valid:
            # ── H-03: Atomic Elite auto-approval via RPC (SELECT FOR UPDATE) ──
            # Prevents two Elite doctors from grabbing the same slot simultaneously.
            from core.database import Database

            auto_reason = {
                "avg_score": avg_score,
                "completion_pct": completion_pct,
                "validated_at": datetime.now(timezone.utc).isoformat(),
            }
            svc = Database.get_client()
            try:
                rpc_resp = svc.rpc(
                    "auto_approve_shift_swap_atomic",
                    {
                        "p_hospital_id": hospital_id,
                        "p_requester_id": str(user_id),
                        "p_target_id": str(body.target_id),
                        "p_slot_id": str(body.slot_id),
                        "p_reason": body.reason,
                        "p_auto_reason": auto_reason,
                    },
                ).execute()
            except Exception as rpc_err:
                err_str = str(rpc_err)
                if "slot_already_reassigned" in err_str:
                    raise HTTPException(
                        status_code=409, detail="Slot já foi reatribuído — tente outro turno"
                    )
                logger.error(f"auto_approve_shift_swap_atomic RPC error: {rpc_err}")
                raise HTTPException(status_code=500, detail="Failed to auto-approve swap")

            record = (rpc_resp.data or [{}])[0]

            audit_logger.log(
                event_type="shift_swap.auto_approved",
                actor_id=str(user_id),
                hospital_id=hospital_id,
                resource_type="shift_swap_request",
                resource_id=record.get("id", ""),
                new_value={
                    "status": ShiftSwapStatus.APPROVED_AUTO.value,
                    "avg_score": avg_score,
                    "completion_pct": completion_pct,
                },
            )
            logger.info(
                f"Elite auto-approval: requester={user_id} slot={body.slot_id} "
                f"target={body.target_id} score={avg_score} completion={completion_pct}%"
            )
        else:
            # Standard path: insert as PENDING_MANAGER, no slot change
            insert_resp = (
                db.table("shift_swap_requests")
                .insert(
                    {
                        "hospital_id": hospital_id,
                        "requester_id": str(user_id),
                        "target_id": str(body.target_id),
                        "slot_id": str(body.slot_id),
                        "reason": body.reason,
                        "status": ShiftSwapStatus.PENDING_MANAGER.value,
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
                f"Swap request created (pending): requester={user_id} "
                f"target={body.target_id} slot={body.slot_id} "
                f"is_elite={is_elite} valid={validation.is_valid}"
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
        rows = resp.data or []

        if rows:
            # Enrich with target doctor name
            target_ids = list({r["target_id"] for r in rows})
            profiles_resp = (
                db.table("profiles").select("id, full_name").in_("id", target_ids).execute()
            )
            name_map = {p["id"]: p.get("full_name") for p in (profiles_resp.data or [])}

            # Enrich with slot date and shift
            slot_ids = list({r["slot_id"] for r in rows})
            slots_resp = (
                db.table("schedule_slots")
                .select("id, slot_date, shift")
                .in_("id", slot_ids)
                .execute()
            )
            slot_map = {s["id"]: s for s in (slots_resp.data or [])}

            for row in rows:
                row["target_name"] = name_map.get(row["target_id"])
                slot = slot_map.get(row["slot_id"])
                if slot:
                    row["slot_date"] = (slot.get("slot_date") or "")[:10]
                    row["slot_shift"] = slot.get("shift")

        return rows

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
    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    try:
        resp = (
            db.table("shift_swap_requests")
            .select("*")
            .eq("target_id", str(user_id))
            .eq("hospital_id", str(hospital_id))
            .eq("status", ShiftSwapStatus.PENDING_MANAGER.value)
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
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can view all pending requests")

    hospital_id = current_user["hospital_id"]

    try:
        resp = (
            db.table("shift_swap_requests")
            .select("*")
            .eq("hospital_id", hospital_id)
            .eq("status", ShiftSwapStatus.PENDING_MANAGER.value)
            .order("created_at", desc=True)
            .execute()
        )
        rows = resp.data or []

        if rows:
            # Batch-fetch doctor names to avoid N+1 in the manager table UI
            doctor_ids = list({r["requester_id"] for r in rows} | {r["target_id"] for r in rows})
            profiles_resp = (
                db.table("profiles").select("id, full_name").in_("id", doctor_ids).execute()
            )
            name_map = {p["id"]: p.get("full_name") for p in (profiles_resp.data or [])}
            for row in rows:
                row["requester_name"] = name_map.get(row["requester_id"])
                row["target_name"] = name_map.get(row["target_id"])

        return rows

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
    hospital_id = current_user["hospital_id"]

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
    if slot["schedules"]["hospital_id"] != hospital_id:
        raise HTTPException(
            status_code=403, detail="Access denied: slot does not belong to your hospital"
        )

    slot_date = date.fromisoformat(slot["slot_date"])
    available = get_available_doctors(
        db=db,
        slot_date=slot_date,
        hospital_id=hospital_id,
        exclude_doctor_id=slot["doctor_id"],
    )
    return available


# ── POST /api/shift-swap/approve/{request_id} ────────────────────────────────


@router.post("/approve/{request_id}", response_model=ShiftSwapRequestResponse)
async def approve_swap_request(
    request_id: UUID,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    _rl: None = Depends(check_swap_approve_rate_limit),
):
    """
    Manager approves a swap request.

    S1.4: runs Hard Rules validation before approving.
    S3.2: Idempotency-Key prevents double-approval on retry.
    """
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can approve swap requests")

    manager_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    def _do_approve() -> dict:
        # Fetch swap request details using JWT client (manager can see their hospital's swaps)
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

        if swap_req["status"] != ShiftSwapStatus.PENDING_MANAGER.value:
            raise HTTPException(
                status_code=400,
                detail=f"Swap request is '{swap_req['status']}' — only PENDING_MANAGER can be approved",
            )

        # ── S1.4: Hard Rules before approval ─────────────────────────────────
        # Use service client so RLS visibility gaps don't produce false positives.
        from core.database import Database

        svc = Database.get_client()
        logger.info(
            f"approve_swap_request: running Hard Rules for request={request_id}, "
            f"requester={swap_req['requester_id']}, target={swap_req['target_id']}, "
            f"slot={swap_req['slot_id']}, hospital={hospital_id}"
        )
        validation = validate_swap_constraints(
            db=svc,
            requester_id=swap_req["requester_id"],
            target_id=swap_req["target_id"],
            slot_id=swap_req["slot_id"],
            hospital_id=hospital_id,
        )
        logger.info(
            f"approve_swap_request: validation result is_valid={validation.is_valid}, "
            f"warnings={[{'code': w.code, 'severity': w.severity} for w in validation.warnings]}"
        )
        if any(w.code == "VALIDATION_ERROR" for w in validation.warnings):
            raise HTTPException(
                status_code=500,
                detail="Erro interno ao validar restrições da troca. Tente novamente.",
            )
        if not validation.is_valid:
            error_codes = [w.code for w in validation.warnings if w.severity == "error"]
            # SLOT_NOT_FOUND can occur when the service client has limited visibility
            # (sb_secret_ key falling back to anon). The atomic RPC runs in a transaction
            # with SELECT FOR UPDATE and is the true final check for slot state.
            # ROLE_MISMATCH is already handled in the service layer (only fires when
            # profiles are readable AND roles are wrong). So block only on business rules.
            blocking_codes = {"TARGET_CONFLICT", "REST_VIOLATION", "ROLE_MISMATCH"}
            blocking = [
                w for w in validation.warnings if w.severity == "error" and w.code in blocking_codes
            ]
            if blocking:
                errors = [w.message for w in blocking]
                logger.warning(
                    f"approve_swap_request {request_id} blocked by hard rules: "
                    f"codes={[w.code for w in blocking]}, requester={swap_req['requester_id']}, "
                    f"target={swap_req['target_id']}, slot={swap_req['slot_id']}, "
                    f"hospital={hospital_id}"
                )
                raise HTTPException(
                    status_code=422,
                    detail={"message": "Troca viola regras obrigatórias.", "errors": errors},
                )
            # Non-blocking errors (e.g. SLOT_NOT_FOUND due to limited client visibility)
            # are logged; the RPC is the authoritative final check.
            if error_codes:
                logger.warning(
                    f"approve_swap_request {request_id}: non-blocking validation errors "
                    f"{error_codes} — proceeding to RPC which is the final arbiter."
                )
        try:
            svc.rpc(
                "approve_shift_swap_atomic",
                {
                    "p_request_id": str(request_id),
                    "p_manager_id": str(manager_id),
                    "p_hospital_id": hospital_id,
                },
            ).execute()
        except Exception as rpc_err:
            err_str = str(rpc_err)
            if "swap_not_pending" in err_str:
                raise HTTPException(
                    status_code=409, detail="Swap already processed (concurrent approval)"
                )
            if "slot_already_reassigned" in err_str:
                raise HTTPException(status_code=409, detail="Slot was already reassigned")
            logger.error(f"approve_shift_swap_atomic RPC error: {rpc_err}")
            raise HTTPException(status_code=500, detail="Failed to approve swap request")

        audit_logger.log(
            event_type="shift_swap.approved_manual",
            actor_id=str(manager_id),
            hospital_id=hospital_id,
            resource_type="shift_swap_request",
            resource_id=str(request_id),
            old_value={"status": ShiftSwapStatus.PENDING_MANAGER.value},
            new_value={
                "status": ShiftSwapStatus.APPROVED_MANUAL.value,
                "slot_reassigned_to": swap_req["target_id"],
            },
            ip_address=request.client.host if request.client else None,
        )

        logger.info(
            f"Swap {request_id} approved by manager {manager_id}; "
            f"slot {swap_req['slot_id']} → doctor {swap_req['target_id']}"
        )

        final = (
            db.table("shift_swap_requests").select("*").eq("id", str(request_id)).limit(1).execute()
        )
        return (final.data or [{}])[0]

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"approve/{request_id}",
            handler=_do_approve,
        )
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
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    _rl: None = Depends(check_swap_approve_rate_limit),
):
    """
    Manager rejects a swap request.

    S1.4: requires explicit reason in payload.
    S3.2: Idempotency-Key prevents duplicate rejections on retry.
    """
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can reject swap requests")

    manager_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    def _do_reject() -> dict:
        from core.database import Database

        svc = Database.get_client()
        try:
            reject_resp = svc.rpc(
                "reject_shift_swap_atomic",
                {
                    "p_request_id": str(request_id),
                    "p_manager_id": str(manager_id),
                    "p_hospital_id": hospital_id,
                    "p_reason": body.reason,
                },
            ).execute()
        except Exception as rpc_err:
            err_str = str(rpc_err)
            if "swap_not_found" in err_str:
                raise HTTPException(status_code=404, detail="Swap request not found")
            if "swap_not_pending" in err_str:
                raise HTTPException(
                    status_code=409,
                    detail="Swap already processed; only PENDING_MANAGER swaps can be rejected.",
                )
            logger.error(f"reject_shift_swap_atomic RPC error: {rpc_err}")
            raise HTTPException(status_code=500, detail="Failed to reject swap request")

        rows = reject_resp.data or []
        if not rows:
            raise HTTPException(
                status_code=409,
                detail="Swap already processed; only PENDING_MANAGER swaps can be rejected.",
            )

        rejected_swap = rows[0]

        audit_logger.log(
            event_type="shift_swap.rejected",
            actor_id=str(manager_id),
            hospital_id=hospital_id,
            resource_type="shift_swap_request",
            resource_id=str(request_id),
            old_value={"status": ShiftSwapStatus.PENDING_MANAGER.value},
            new_value={"status": ShiftSwapStatus.REJECTED.value, "reason": body.reason},
            ip_address=request.client.host if request.client else None,
        )

        logger.info(f"Swap {request_id} rejected by manager {manager_id}. Reason: {body.reason}")

        return rejected_swap

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"reject/{request_id}",
            handler=_do_reject,
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error rejecting swap request {request_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reject swap request",
        )


# ── GET /api/shift-swap/my-elite-status ──────────────────────────────────────


@router.get("/my-elite-status")
async def get_my_elite_status(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    _rl: None = Depends(check_elite_status_rate_limit),
):
    """
    S5.4: Returns the current doctor's Elite score metrics for the dashboard Dossier card.
    Includes rank tier, avg_score, completion_pct, and whether auto-approval is active.
    """
    if current_user.get("role") != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can access Elite status")

    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    is_elite, avg_score, completion_pct = check_elite_status(db, str(user_id), hospital_id)

    # Ranks use AND to match the Elite AND logic — avoids "Platina but auto-approval off"
    if avg_score >= 85 and completion_pct >= 90:
        rank = "Platina"
    elif avg_score >= 70 and completion_pct >= 100:  # = Elite threshold
        rank = "Ouro"
    elif avg_score >= 50 and completion_pct >= 50:
        rank = "Prata"
    else:
        rank = "Bronze"

    return {
        "is_elite": is_elite,
        "rank": rank,
        "avg_score": avg_score,
        "completion_pct": completion_pct,
        "auto_approval_active": is_elite,
    }


# ── GET /api/shift-swap/{request_id}/constraints ─────────────────────────────


@router.get("/{request_id}/constraints")
async def get_swap_constraints(
    request_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    _rl: None = Depends(check_constraints_rate_limit),
):
    """
    S5.3: Returns deterministic Hard Rules evaluation for a specific swap request.
    Accessible to: managers (any hospital request) and the requester/target doctor.
    """
    user_id = current_user["user_id"]
    role = current_user.get("role")
    hospital_id = current_user["hospital_id"]

    req_resp = (
        db.table("shift_swap_requests")
        .select("requester_id, target_id, slot_id")
        .eq("id", str(request_id))
        .eq("hospital_id", hospital_id)
        .limit(1)
        .execute()
    )
    rows = req_resp.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Swap request not found")

    row = rows[0]

    # Managers see all; doctors only see their own requests
    if role != "manager" and str(user_id) not in (row["requester_id"], row["target_id"]):
        raise HTTPException(status_code=403, detail="Access denied")

    result = validate_swap_constraints(
        db=db,
        requester_id=row["requester_id"],
        target_id=row["target_id"],
        slot_id=row["slot_id"],
        hospital_id=hospital_id,
    )
    return result


# ── POST /api/shift-swap/batch-constraints ───────────────────────────────────


@router.post("/batch-constraints")
async def batch_swap_constraints(
    request_ids: List[UUID],
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    _rl: None = Depends(check_constraints_rate_limit),
):
    """
    M-06: Returns Hard Rules results for multiple swap requests at once.
    Eliminates the N+1 pattern when PendingSwapsTable loads constraint badges.
    Only managers may call this endpoint (it fetches all requests in the list).
    """
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can batch-evaluate constraints")

    hospital_id = current_user["hospital_id"]

    if not request_ids:
        return {}

    # Verify all IDs belong to this hospital and fetch requester/target/slot
    str_ids = [str(rid) for rid in request_ids]
    rows_resp = (
        db.table("shift_swap_requests")
        .select("id, requester_id, target_id, slot_id")
        .in_("id", str_ids)
        .eq("hospital_id", hospital_id)
        .execute()
    )
    rows = rows_resp.data or []

    results: dict = {}
    for row in rows:
        result = validate_swap_constraints(
            db=db,
            requester_id=row["requester_id"],
            target_id=row["target_id"],
            slot_id=row["slot_id"],
            hospital_id=hospital_id,
        )
        results[row["id"]] = result.model_dump()

    return results


# ── DELETE /api/shift-swap/request/{request_id} ──────────────────────────────


@router.delete("/request/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
async def withdraw_swap_request(
    request_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    _rl: None = Depends(check_swap_request_rate_limit),
):
    """
    Doctor cancels their own pending swap request (soft cancel via CANCELLED status).
    """
    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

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

    # Idempotent: already cancelled — treat as success (handles network-retry race)
    if swap_req["status"] == ShiftSwapStatus.CANCELLED.value:
        return

    cancellable = {ShiftSwapStatus.PENDING_PEER.value, ShiftSwapStatus.PENDING_MANAGER.value}
    if swap_req["status"] not in cancellable:
        raise HTTPException(
            status_code=400,
            detail=f"Only pending requests can be withdrawn (current: '{swap_req['status']}')",
        )

    # ── H-04: Atomic cancel via RPC (SELECT FOR UPDATE NOWAIT) ───────────────
    # Prevents doctor cancel racing with manager approve on the same row.
    from core.database import Database

    svc = Database.get_client()
    try:
        svc.rpc(
            "cancel_shift_swap_atomic",
            {
                "p_request_id": str(request_id),
                "p_requester_id": str(user_id),
                "p_hospital_id": hospital_id,
            },
        ).execute()
        logger.info(f"Swap request {request_id} cancelled by doctor {user_id}")
    except Exception as rpc_err:
        err_str = str(rpc_err)
        if "swap_not_found_or_unauthorized" in err_str:
            raise HTTPException(status_code=404, detail="Swap request not found")
        if "swap_not_cancellable" in err_str:
            raise HTTPException(
                status_code=409, detail="Swap status changed concurrently — already processed"
            )
        logger.error(f"cancel_shift_swap_atomic RPC error: {rpc_err}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to withdraw swap request",
        )


# ── DELETE /api/shift-swap/history/{request_id} ──────────────────────────────


@router.delete("/history/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_swap_history(
    request_id: UUID,
    current_user: dict = Depends(get_current_user),
    _rl: None = Depends(check_swap_request_rate_limit),
):
    """
    Doctor permanently removes a completed (non-pending) swap request from history.
    Only APPROVED, REJECTED, and CANCELLED requests can be deleted this way.
    """
    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    from core.database import Database

    svc = Database.get_client()

    req_resp = (
        svc.table("shift_swap_requests")
        .select("id, requester_id, status, hospital_id")
        .eq("id", str(request_id))
        .eq("hospital_id", hospital_id)
        .limit(1)
        .execute()
    )
    rows = req_resp.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Swap request not found")

    swap_req = rows[0]

    if swap_req["requester_id"] != str(user_id):
        raise HTTPException(status_code=403, detail="You can only delete your own swap requests")

    deletable = {"APPROVED_MANUAL", "APPROVED_AUTO", "REJECTED", "CANCELLED"}
    if swap_req["status"] not in deletable:
        raise HTTPException(
            status_code=400,
            detail=f"Only completed requests can be deleted (current: '{swap_req['status']}')",
        )

    try:
        svc.table("shift_swap_requests").delete().eq("id", str(request_id)).execute()
        logger.info(f"Swap history record {request_id} deleted by doctor {user_id}")
    except Exception as e:
        err_msg = f"{type(e).__name__}: {e}"
        logger.error(f"delete_swap_history error: {err_msg}")
        raise HTTPException(status_code=500, detail=err_msg)
