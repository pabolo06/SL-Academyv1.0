"""
SL Academy Platform - Shift Swap Routes
Endpoints for creating, reviewing, and managing shift swap requests.
Sprint 1 refactor: deterministic state machine, hard rules, Elite auto-approval.
"""

import logging
from datetime import date, datetime, timezone
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from supabase import Client

from core.database import get_db
from models.shift_swap import (
    ShiftSwapApprove,
    ShiftSwapReject,
    ShiftSwapRequestCreate,
    ShiftSwapRequestResponse,
    ShiftSwapStatus,
    SwapCandidate,
)
from services.audit_logger import audit_logger
from services.idempotency_service import idempotency_service
from services.shift_swap_service import (
    check_elite_status,
    validate_swap_constraints,
    validate_swap_constraints_batch,
)
from utils.rate_limiter import (
    check_constraints_rate_limit,
    check_elite_status_rate_limit,
    check_swap_approve_rate_limit,
    check_swap_request_rate_limit,
)
from utils.session import get_current_user
from utils.csrf import validate_mutation_source as _validate_shared_mutation_source

# Fatigue signals (same-day double shift, rest under 11h) no longer block a
# swap, but they must reach a manager: they keep even an Elite doctor's request
# out of auto-approval so the manager decides with the warning in front of them.
FATIGUE_WARNING_CODES = {"TARGET_CONFLICT", "REST_VIOLATION"}

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/shift-swap", tags=["shift-swap"])

_PUBLIC_STATUS = {
    ShiftSwapStatus.PENDING_PEER.value: "pending",
    ShiftSwapStatus.PENDING_MANAGER.value: "pending",
    ShiftSwapStatus.APPROVED_MANUAL.value: "approved",
    ShiftSwapStatus.APPROVED_AUTO.value: "approved",
    ShiftSwapStatus.REJECTED.value: "rejected",
    ShiftSwapStatus.CANCELLED.value: "cancelled",
}


def _validate_mutation_source(request: Request) -> None:
    """Apply the shared origin and cookie-session CSRF contract."""
    _validate_shared_mutation_source(request, getattr(request.state, "session", None))


def _to_public_status(status_value: str) -> str:
    return _PUBLIC_STATUS.get(status_value, status_value.lower())


def _normalize_swap_response(row: dict) -> dict:
    normalized = dict(row)
    technical_status = str(normalized.get("status") or "")
    normalized["status"] = _to_public_status(technical_status)
    normalized["shift_type"] = normalized.get("shift_type") or normalized.get(
        "slot_shift"
    )
    normalized["is_unclassified"] = normalized.get("team_id") is None
    if normalized["status"] == "approved":
        normalized["new_doctor_id"] = normalized.get("target_id")
    return normalized


def _enrich_swap_rows(db: Client, rows: list[dict], hospital_id: str) -> list[dict]:
    """Batch-enrich swap rows with names, slot, team, and sector data."""
    if not rows:
        return []

    doctor_ids = list(
        {r.get("requester_id") for r in rows if r.get("requester_id")}
        | {r.get("target_id") for r in rows if r.get("target_id")}
    )
    if doctor_ids:
        profiles_resp = (
            db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", hospital_id)
            .in_("id", doctor_ids)
            .execute()
        )
        name_map = {p["id"]: p.get("full_name") for p in (profiles_resp.data or [])}
    else:
        name_map = {}

    slot_ids = list({r.get("slot_id") for r in rows if r.get("slot_id")})
    if slot_ids:
        slots_resp = (
            db.table("schedule_slots")
            .select("id, slot_date, shift, team_id")
            .in_("id", slot_ids)
            .execute()
        )
        slot_map = {s["id"]: s for s in (slots_resp.data or [])}
    else:
        slot_map = {}

    team_ids = list({s.get("team_id") for s in slot_map.values() if s.get("team_id")})
    if team_ids:
        teams_resp = (
            db.table("hospital_teams")
            .select("id, name, sector_id, hospital_sectors(id, name)")
            .eq("hospital_id", hospital_id)
            .in_("id", team_ids)
            .execute()
        )
        team_map = {t["id"]: t for t in (teams_resp.data or [])}
    else:
        team_map = {}

    enriched: list[dict] = []
    for row in rows:
        item = dict(row)
        item["requester_name"] = name_map.get(item.get("requester_id"))
        item["target_name"] = name_map.get(item.get("target_id"))

        slot = slot_map.get(item.get("slot_id"))
        if slot:
            item["slot_date"] = (slot.get("slot_date") or "")[:10]
            item["slot_shift"] = slot.get("shift")
            item["shift_type"] = slot.get("shift")
            item["team_id"] = slot.get("team_id")

            team = team_map.get(slot.get("team_id"))
            if team:
                sector = team.get("hospital_sectors") or {}
                if isinstance(sector, list):
                    sector = sector[0] if sector else {}
                item["team_name"] = team.get("name")
                item["sector_id"] = team.get("sector_id")
                item["sector_name"] = sector.get("name")

        enriched.append(_normalize_swap_response(item))

    return enriched


def _get_active_team_assignment(
    db: Client, hospital_id: str, team_id: str, doctor_id: str
) -> dict:
    assignment_resp = (
        db.table("doctor_team_assignments")
        .select("id")
        .eq("hospital_id", hospital_id)
        .eq("team_id", team_id)
        .eq("doctor_id", doctor_id)
        .is_("ended_at", "null")
        .limit(1)
        .execute()
    )
    rows = assignment_resp.data or []
    return rows[0] if rows else {}


# ── POST /api/shift-swap/request ──────────────────────────────────────────────


@router.post(
    "/request",
    response_model=ShiftSwapRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_swap_request(
    body: ShiftSwapRequestCreate,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    _rl: None = Depends(check_swap_request_rate_limit),
):
    """
    Doctor creates a shift swap request.

    S1.2: inserts with PENDING_MANAGER — no AI involved.
    S2.1: if requester is Elite AND hard rules pass, auto-approves immediately.
    """
    _validate_mutation_source(request)

    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    if current_user.get("role") != "doctor":
        raise HTTPException(
            status_code=403, detail="Only doctors can submit swap requests"
        )

    if str(body.target_id) == str(user_id):
        raise HTTPException(
            status_code=400, detail="You cannot request a swap with yourself"
        )

    # Validate slot exists and belongs to requester's hospital
    slot_resp = (
        db.table("schedule_slots")
        .select(
            "id, doctor_id, slot_date, shift, team_id, "
            "schedules!inner(hospital_id, status)"
        )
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
            status_code=403,
            detail="Access denied: slot does not belong to your hospital",
        )

    # A draft week is not visible to doctors yet: answer as if it did not exist.
    if slot["schedules"].get("status") != "published":
        raise HTTPException(status_code=404, detail="Schedule slot not found")

    if slot["doctor_id"] != str(user_id):
        raise HTTPException(
            status_code=403, detail="You can only request a swap for your own shifts"
        )

    if not slot.get("team_id"):
        raise HTTPException(
            status_code=409, detail="Schedule slot must be assigned to a team"
        )

    slot_date = date.fromisoformat((slot.get("slot_date") or "")[:10])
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
        raise HTTPException(
            status_code=404, detail="Target doctor not found in your hospital"
        )

    if target_rows[0].get("role") != "doctor":
        raise HTTPException(status_code=400, detail="Target must be a doctor")

    if not _get_active_team_assignment(
        db=db,
        hospital_id=hospital_id,
        team_id=slot["team_id"],
        doctor_id=str(body.target_id),
    ):
        raise HTTPException(
            status_code=409,
            detail="Target doctor must have an active assignment in the slot team",
        )

    try:
        # ── S2.1: Elite auto-approval check ──────────────────────────────────
        is_elite, avg_score, completion_pct = check_elite_status(
            db, str(user_id), hospital_id
        )

        # Only an Elite request can skip the manager, so only it needs the rules
        # up front; the manager approval re-runs them for everyone else. Use the
        # service client, as that approval does: the doctor's RLS view hides
        # draft weeks, and an automatic approval must weigh every slot the
        # manager would. The result is never returned to the doctor.
        validation = None
        fatigue_warnings: list[str] = []
        if is_elite:
            from core.database import Database

            svc = Database.get_client()
            validation = validate_swap_constraints(
                db=svc,
                requester_id=str(user_id),
                target_id=str(body.target_id),
                slot_id=str(body.slot_id),
                hospital_id=hospital_id,
            )
            fatigue_warnings = [
                w.code for w in validation.warnings if w.code in FATIGUE_WARNING_CODES
            ]
            if fatigue_warnings:
                logger.info(
                    "Elite swap routed to manager review because of fatigue warnings",
                    extra={
                        "slot_id": str(body.slot_id),
                        "warning_codes": fatigue_warnings,
                    },
                )

        if is_elite and validation.is_valid and not fatigue_warnings:
            # ── H-03: Atomic Elite auto-approval via RPC (SELECT FOR UPDATE) ──
            # Prevents two Elite doctors from grabbing the same slot simultaneously.
            auto_reason = {
                "avg_score": avg_score,
                "completion_pct": completion_pct,
                "validated_at": datetime.now(timezone.utc).isoformat(),
            }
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
                        status_code=409,
                        detail="Slot já foi reatribuído — tente outro turno",
                    )
                logger.error(f"auto_approve_shift_swap_atomic RPC error: {rpc_err}")
                raise HTTPException(
                    status_code=500, detail="Failed to auto-approve swap"
                )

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
                f"is_elite={is_elite} "
                f"valid={validation.is_valid if validation else None}"
            )

        return _enrich_swap_rows(db, [record], hospital_id)[0]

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

        return _enrich_swap_rows(db, rows, hospital_id)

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
        return [_normalize_swap_response(row) for row in (resp.data or [])]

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
        raise HTTPException(
            status_code=403, detail="Only managers can view all pending requests"
        )

    hospital_id = current_user["hospital_id"]

    try:
        resp = (
            db.table("shift_swap_requests")
            .select("*")
            .eq("hospital_id", hospital_id)
            .eq("status", ShiftSwapStatus.PENDING_MANAGER.value)
            .order("created_at", desc=False)
            .limit(200)
            .execute()
        )
        rows = resp.data or []
        return _enrich_swap_rows(db, rows, hospital_id)

    except Exception as e:
        logger.error(f"Error fetching pending requests for hospital {hospital_id}: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch pending swap requests",
        )


# ── GET /api/shift-swap/available-doctors/{slot_id} ──────────────────────────


@router.get("/available-doctors/{slot_id}", response_model=List[SwapCandidate])
async def available_doctors_for_slot(
    slot_id: UUID,
    include_blocked: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    hospital_id = current_user["hospital_id"]

    slot_resp = (
        db.table("schedule_slots")
        .select(
            "id, doctor_id, slot_date, team_id, schedules!inner(hospital_id, status)"
        )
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
            status_code=403,
            detail="Access denied: slot does not belong to your hospital",
        )

    # Managers plan swaps inside drafts; anyone else only sees published weeks.
    if (
        current_user.get("role") != "manager"
        and slot["schedules"].get("status") != "published"
    ):
        raise HTTPException(status_code=404, detail="Schedule slot not found")

    if not slot.get("team_id"):
        raise HTTPException(
            status_code=409, detail="Schedule slot must be assigned to a team"
        )

    assignment_resp = (
        db.table("doctor_team_assignments")
        .select("doctor_id")
        .eq("hospital_id", hospital_id)
        .eq("team_id", slot["team_id"])
        .is_("ended_at", "null")
        .limit(202)
        .execute()
    )
    active_member_ids = [
        row["doctor_id"]
        for row in (assignment_resp.data or [])
        if row.get("doctor_id") and row["doctor_id"] != slot["doctor_id"]
    ]
    if len(active_member_ids) > 200:
        raise HTTPException(
            status_code=409,
            detail=(
                "Team has more than 200 active eligible members; "
                "refine the team before swapping"
            ),
        )
    if not active_member_ids:
        return []

    profiles_resp = (
        db.table("profiles")
        .select("id, full_name")
        .eq("hospital_id", hospital_id)
        .eq("role", "doctor")
        .is_("deleted_at", "null")
        .in_("id", active_member_ids)
        .execute()
    )
    profiles = sorted(
        profiles_resp.data or [],
        key=lambda item: (item.get("full_name") or "").lower(),
    )

    # One batch call, not one per candidate: the per-candidate loop made ~7
    # sequential PostgREST round-trips each, and a 35-member team timed out.
    validations = validate_swap_constraints_batch(
        db=db,
        requester_id=slot["doctor_id"],
        target_ids=[profile["id"] for profile in profiles],
        slot_id=str(slot_id),
        hospital_id=hospital_id,
    )

    candidates: list[dict] = []
    for profile in profiles:
        validation = validations[profile["id"]]
        blocking = [
            warning for warning in validation.warnings if warning.severity == "error"
        ]
        if validation.is_valid:
            candidates.append(
                {
                    "doctor_id": profile["id"],
                    "doctor_name": profile.get("full_name") or "",
                    "eligible": True,
                    "is_available": True,
                    "blocked_reason": None,
                }
            )
        elif include_blocked:
            candidates.append(
                {
                    "doctor_id": profile["id"],
                    "doctor_name": profile.get("full_name") or "",
                    "eligible": False,
                    "is_available": False,
                    "blocked_reason": blocking[0].message if blocking else None,
                }
            )

    return candidates


# ── POST /api/shift-swap/approve/{request_id} ────────────────────────────────


@router.post("/approve/{request_id}", response_model=ShiftSwapRequestResponse)
async def approve_swap_request(
    request_id: UUID,
    request: Request,
    body: Optional[ShiftSwapApprove] = None,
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
    _validate_mutation_source(request)

    if current_user.get("role") != "manager":
        raise HTTPException(
            status_code=403, detail="Only managers can approve swap requests"
        )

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
                detail=(
                    f"Swap request is '{swap_req['status']}' — "
                    "only PENDING_MANAGER can be approved"
                ),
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
            #
            # TARGET_CONFLICT e REST_VIOLATION saíram desta lista: plantão no mesmo dia
            # e intervalo curto viraram aviso ao gestor, não impedimento. Se o gestor
            # está aprovando, ele já viu os avisos na tela e decidiu.
            blocking_codes = {"ROLE_MISMATCH"}
            blocking = [
                w
                for w in validation.warnings
                if w.severity == "error" and w.code in blocking_codes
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
                    detail={
                        "message": "Troca viola regras obrigatórias.",
                        "errors": errors,
                    },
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
                    "p_new_status": ShiftSwapStatus.APPROVED_MANUAL.value,
                },
            ).execute()
        except Exception as rpc_err:
            err_str = str(rpc_err)
            if "swap_not_pending" in err_str:
                raise HTTPException(
                    status_code=409,
                    detail="Swap already processed (concurrent approval)",
                )
            if "slot_already_reassigned" in err_str:
                raise HTTPException(
                    status_code=409, detail="Slot was already reassigned"
                )
            if "slot_team_required" in err_str:
                raise HTTPException(
                    status_code=409,
                    detail="Schedule slot must be assigned to a team",
                )
            if "target_doctor_not_active_in_slot_team" in err_str:
                raise HTTPException(
                    status_code=409,
                    detail="Target doctor must have an active assignment in the slot team",
                )
            logger.error(f"approve_shift_swap_atomic RPC error: {rpc_err}")
            raise HTTPException(
                status_code=500, detail="Failed to approve swap request"
            )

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
                "decision_reason": body.decision_reason if body else None,
            },
            ip_address=request.client.host if request.client else None,
        )

        logger.info(
            f"Swap {request_id} approved by manager {manager_id}; "
            f"slot {swap_req['slot_id']} → doctor {swap_req['target_id']}"
        )

        final = (
            db.table("shift_swap_requests")
            .select("*")
            .eq("id", str(request_id))
            .limit(1)
            .execute()
        )
        final_rows = final.data or []
        if not final_rows:
            raise HTTPException(
                status_code=404, detail="Swap request not found after approval"
            )
        return _enrich_swap_rows(db, final_rows, hospital_id)[0]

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
    _validate_mutation_source(request)

    if current_user.get("role") != "manager":
        raise HTTPException(
            status_code=403, detail="Only managers can reject swap requests"
        )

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

        logger.info(
            f"Swap {request_id} rejected by manager {manager_id}. Reason: {body.reason}"
        )

        return _enrich_swap_rows(db, [rejected_swap], hospital_id)[0]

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
        raise HTTPException(
            status_code=403, detail="Only doctors can access Elite status"
        )

    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    is_elite, avg_score, completion_pct = check_elite_status(
        db, str(user_id), hospital_id
    )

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
    if role != "manager" and str(user_id) not in (
        row["requester_id"],
        row["target_id"],
    ):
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
        raise HTTPException(
            status_code=403, detail="Only managers can batch-evaluate constraints"
        )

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


@router.post("/cancel/{request_id}", response_model=ShiftSwapRequestResponse)
async def cancel_swap_request(
    request_id: UUID,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    _rl: None = Depends(check_swap_request_rate_limit),
):
    """Doctor cancels their own pending swap request."""
    _validate_mutation_source(request)

    if current_user.get("role") != "doctor":
        raise HTTPException(
            status_code=403, detail="Only doctors can cancel their own requests"
        )

    user_id = current_user["user_id"]
    hospital_id = current_user["hospital_id"]

    def _do_cancel() -> dict:
        req_resp = (
            db.table("shift_swap_requests")
            .select("*")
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
            raise HTTPException(
                status_code=403,
                detail="You can only cancel your own swap requests",
            )

        cancellable = {
            ShiftSwapStatus.PENDING_PEER.value,
            ShiftSwapStatus.PENDING_MANAGER.value,
        }
        if swap_req["status"] not in cancellable:
            raise HTTPException(
                status_code=409,
                detail=f"Only pending requests can be cancelled (current: '{swap_req['status']}')",
            )

        from core.database import Database

        svc = Database.get_client()
        try:
            cancel_resp = svc.rpc(
                "cancel_shift_swap_atomic",
                {
                    "p_request_id": str(request_id),
                    "p_requester_id": str(user_id),
                    "p_hospital_id": hospital_id,
                },
            ).execute()
        except Exception as rpc_err:
            err_str = str(rpc_err)
            if "swap_not_found_or_unauthorized" in err_str:
                raise HTTPException(status_code=404, detail="Swap request not found")
            if "swap_not_cancellable" in err_str:
                raise HTTPException(
                    status_code=409,
                    detail="Swap status changed concurrently; request is already processed",
                )
            logger.error(f"cancel_shift_swap_atomic RPC error: {rpc_err}")
            raise HTTPException(status_code=500, detail="Failed to cancel swap request")

        cancelled_rows = cancel_resp.data or []
        if not cancelled_rows:
            final_resp = (
                db.table("shift_swap_requests")
                .select("*")
                .eq("id", str(request_id))
                .eq("hospital_id", str(hospital_id))
                .limit(1)
                .execute()
            )
            cancelled_rows = final_resp.data or []
        if not cancelled_rows:
            raise HTTPException(
                status_code=404, detail="Swap request not found after cancellation"
            )

        return _enrich_swap_rows(db, cancelled_rows, hospital_id)[0]

    return idempotency_service.check_and_execute(
        idempotency_key=idempotency_key,
        endpoint=f"cancel/{request_id}",
        handler=_do_cancel,
    )


@router.delete("/request/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
async def withdraw_swap_request(
    request_id: UUID,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    _rl: None = Depends(check_swap_request_rate_limit),
):
    """
    Doctor cancels their own pending swap request (soft cancel via CANCELLED status).
    """
    _validate_mutation_source(request)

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
        raise HTTPException(
            status_code=403, detail="You can only withdraw your own swap requests"
        )

    # Idempotent: already cancelled — treat as success (handles network-retry race)
    if swap_req["status"] == ShiftSwapStatus.CANCELLED.value:
        return

    cancellable = {
        ShiftSwapStatus.PENDING_PEER.value,
        ShiftSwapStatus.PENDING_MANAGER.value,
    }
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
                status_code=409,
                detail="Swap status changed concurrently — already processed",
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
    request: Request,
    current_user: dict = Depends(get_current_user),
    _rl: None = Depends(check_swap_request_rate_limit),
):
    """
    Doctor permanently removes a completed (non-pending) swap request from history.
    Only APPROVED, REJECTED, and CANCELLED requests can be deleted this way.
    """
    _validate_mutation_source(request)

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
        raise HTTPException(
            status_code=403, detail="You can only delete your own swap requests"
        )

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
