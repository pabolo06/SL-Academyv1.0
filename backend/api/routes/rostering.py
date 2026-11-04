"""
SL Academy Platform - Rostering Routes (Sprint 0)
Structured deterministic shift management — NO AI, NO function calling.

Endpoints:
  GET  /api/rostering/schedule          — fetch doctor schedule
  GET  /api/rostering/available-doctors — list available doctors for a shift
  POST /api/rostering/swaps             — create a swap request
  GET  /api/rostering/swaps             — list swap requests (doctor: own; manager: all)
  PATCH /api/rostering/swaps/{id}/approve — manager approves a swap (executes the slot transfer)
  PATCH /api/rostering/swaps/{id}/reject  — manager rejects a swap
"""

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from pydantic import BaseModel
from supabase import Client

from core.config import settings
from core.database import Database, get_db
from middleware.auth import require_role
from models.shift_swap import ShiftSwapStatus
from services.idempotency_service import idempotency_service
from utils.rate_limiter import (
    check_chat_rate_limit,
    check_swap_approve_rate_limit,
    check_swap_request_rate_limit,
)
from utils.session import get_current_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/rostering", tags=["rostering"])


# ── Priority helper ────────────────────────────────────────────────────────────


def _compute_has_priority(user_id: str, hospital_id: str, db: Client) -> bool:
    """
    Returns True if the doctor qualifies for scheduling priority:
      - Average score across all test_attempts > settings.scoring_pass_threshold, OR
      - 100% lesson completion across all active tracks (has a passing attempt for
        every lesson belonging to the hospital's active tracks).
    Both checks are best-effort; errors silently return False.
    """
    # Check 1: average test score above threshold
    try:
        attempts_resp = (
            db.table("test_attempts")
            .select("score")
            .eq("profile_id", user_id)
            .execute()
        )
        attempts = attempts_resp.data or []
        if attempts:
            avg_score = sum(a.get("score", 0) or 0 for a in attempts) / len(attempts)
            if avg_score > settings.scoring_pass_threshold:
                return True
    except Exception as _e:
        logger.debug(f"_compute_has_priority score check failed: {_e}")

    # Check 2: 100% completion across all active tracks
    try:
        tracks_resp = (
            db.table("tracks")
            .select("id")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        track_ids = [t["id"] for t in (tracks_resp.data or [])]
        if not track_ids:
            return False

        lessons_resp = (
            db.table("lessons")
            .select("id")
            .in_("track_id", track_ids)
            .is_("deleted_at", "null")
            .execute()
        )
        lesson_ids = {lesson["id"] for lesson in (lessons_resp.data or [])}
        if not lesson_ids:
            return False

        completed_resp = (
            db.table("test_attempts")
            .select("lesson_id")
            .eq("profile_id", user_id)
            .gte("score", settings.scoring_pass_threshold)
            .execute()
        )
        completed_ids = {a["lesson_id"] for a in (completed_resp.data or [])}
        if lesson_ids.issubset(completed_ids):
            return True
    except Exception as _e:
        logger.debug(f"_compute_has_priority completion check failed: {_e}")

    return False


# ── Pydantic models ────────────────────────────────────────────────────────────


class SwapRequestResponse(BaseModel):
    id: UUID
    hospital_id: UUID
    requester_id: UUID
    target_id: UUID
    slot_id: UUID
    reason: Optional[str]
    status: str
    reviewed_by: Optional[UUID]
    reviewed_at: Optional[datetime]
    created_at: datetime


class CreateSwapRequest(BaseModel):
    slot_id: UUID
    target_doctor_id: UUID
    reason: Optional[str] = None


# ── Routes ─────────────────────────────────────────────────────────────────────


@router.get("/schedule")
async def get_doctor_schedule(
    doctor_id: Optional[str] = Query(None),
    start_date: str = Query(..., description="YYYY-MM-DD"),
    end_date: str = Query(..., description="YYYY-MM-DD"),
    current_user: dict = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """
    Fetch scheduled shifts for a doctor between two dates.
    Doctors can only query their own schedule; managers can query any doctor.
    """
    if not doctor_id:
        doctor_id = current_user["user_id"]
    if current_user["role"] == "doctor" and doctor_id != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    from services.rostering_service import RosteringService

    service = RosteringService(hospital_id=current_user["hospital_id"])
    return await service.get_doctor_schedule(
        doctor_id,
        start_date,
        end_date,
        include_drafts=current_user["role"] == "manager",
    )


@router.get("/available-doctors")
async def get_available_doctors(
    slot_date: str = Query(..., description="YYYY-MM-DD"),
    shift: str = Query(..., description="morning|afternoon|night"),
    current_user: dict = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """
    List active doctors in the hospital who are free for a given date and shift.
    Applies credential filtering when the schedule has a required track.
    """
    # Who is busy includes draft weeks, which only managers may see.
    if current_user["role"] != "manager":
        raise HTTPException(status_code=403, detail="Access denied")
    if shift not in ["morning", "afternoon", "night"]:
        raise HTTPException(status_code=400, detail="Invalid shift")
    from services.rostering_service import RosteringService

    service = RosteringService(hospital_id=current_user["hospital_id"])
    return await service.get_available_doctors(slot_date, shift)


@router.post("/swaps")
async def create_swap_request(
    body: CreateSwapRequest,
    current_user: dict = Depends(get_current_user),
    _rl: None = Depends(check_swap_request_rate_limit),
) -> Dict[str, Any]:
    """
    Create a pending shift swap request. Requires manager approval to take effect.
    """
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Legacy endpoint removed. Use POST /api/shift-swap/request.",
    )
    from services.rostering_service import RosteringService

    service = RosteringService(hospital_id=current_user["hospital_id"])
    result = await service.request_shift_swap(
        requester_id=current_user["user_id"],
        slot_id=str(body.slot_id),
        target_doctor_id=str(body.target_doctor_id),
        reason=body.reason,
    )
    if "error" in result:
        raise HTTPException(status_code=400, detail=result["error"])
    return result


@router.get("/swaps", response_model=List[Dict[str, Any]])
async def list_swap_requests(
    swap_status: Optional[str] = Query(None, alias="status"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
) -> List[Dict[str, Any]]:
    """
    List shift swap requests.
    - Doctors see only their own requests (requester or target).
    - Managers see all requests for the hospital.
    Each row includes `has_priority` flag computed from the requester's engagement stats.
    """
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Legacy endpoint removed. Use /api/shift-swap/*.",
    )

    query = (
        db.table("shift_swap_requests")
        .select("*")
        .eq("hospital_id", current_user["hospital_id"])
    )

    if current_user["role"] == "doctor":
        # RLS already filters, but be explicit for clarity
        query = query.or_(
            f"requester_id.eq.{current_user['user_id']},"
            f"target_id.eq.{current_user['user_id']}"
        )

    if swap_status and swap_status != "all":
        query = query.eq("status", swap_status)

    resp = query.order("created_at", desc=True).execute()
    swaps: List[Dict[str, Any]] = resp.data or []

    # Compute has_priority per unique requester (batch to avoid per-row queries)
    priority_cache: Dict[str, bool] = {}
    for swap in swaps:
        rid = swap.get("requester_id")
        if rid and rid not in priority_cache:
            priority_cache[rid] = _compute_has_priority(
                rid, current_user["hospital_id"], db
            )
        swap["has_priority"] = priority_cache.get(rid, False)

    return swaps


@router.patch("/swaps/{swap_id}/approve")
async def approve_swap(
    swap_id: UUID,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    _rl: None = Depends(check_swap_approve_rate_limit),
) -> Dict[str, Any]:
    """
    Approve a swap request and execute the slot transfer.

    Authorization:
    - Managers can always approve.
    - Doctors may self-approve their own swap request when they have `has_priority=True`
      (100% track completion OR avg test score above threshold), bypassing manager review.

    Execution:
    1. Marks the request as approved
    2. Updates schedule_slots.doctor_id to the target doctor

    Idempotency:
    - Supply an `Idempotency-Key` header to safely retry without double-applying the swap.
    """
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Legacy endpoint removed. Use POST /api/shift-swap/approve/{request_id}.",
    )
    swap_resp = (
        db.table("shift_swap_requests")
        .select("id, status, slot_id, target_id, requester_id, hospital_id")
        .eq("id", str(swap_id))
        .single()
        .execute()
    )

    if not swap_resp.data:
        raise HTTPException(status_code=404, detail="Swap request not found")

    swap = swap_resp.data
    if swap["hospital_id"] != current_user["hospital_id"]:
        raise HTTPException(status_code=403, detail="Access denied")

    # Authorization: manager always allowed; doctor allowed only with has_priority on own swap
    is_manager = current_user["role"] == "manager"
    is_own_swap = str(swap["requester_id"]) == current_user["user_id"]
    has_priority = is_own_swap and _compute_has_priority(
        current_user["user_id"], current_user["hospital_id"], db
    )

    if not is_manager and not has_priority:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Apenas gestores podem aprovar trocas. Médicos com prioridade ativa podem auto-aprovar as próprias solicitações.",
        )

    def do_approve():
        auto = not is_manager and has_priority
        new_status = "APPROVED_AUTO" if auto else "APPROVED_MANUAL"

        # The RPC performs the status transition and slot transfer in one DB transaction.
        write_db = Database.get_client()
        try:
            approval_resp = write_db.rpc(
                "approve_shift_swap_atomic",
                {
                    "p_request_id": str(swap_id),
                    "p_manager_id": current_user["user_id"],
                    "p_hospital_id": current_user["hospital_id"],
                    "p_new_status": new_status,
                },
            ).execute()
        except Exception as rpc_err:
            err_str = str(rpc_err)
            if "swap_not_pending" in err_str:
                raise HTTPException(
                    status_code=409,
                    detail="Swap already processed; only PENDING_MANAGER swaps can be approved.",
                )
            if "slot_already_reassigned" in err_str:
                raise HTTPException(
                    status_code=409, detail="Slot was already reassigned."
                )
            logger.error(f"approve_shift_swap_atomic RPC error: {rpc_err}")
            raise HTTPException(
                status_code=500, detail="Failed to approve swap request"
            )

        if not approval_resp.data:
            raise HTTPException(
                status_code=409,
                detail="Swap already processed; only PENDING_MANAGER swaps can be approved.",
            )

        approved_swap = approval_resp.data[0]

        logger.info(
            {
                "event": "rostering.swap_approved",
                "swap_id": str(swap_id),
                "reviewer_id": current_user["user_id"],
                "slot_id": swap["slot_id"],
                "target_id": swap["target_id"],
                "status": new_status,
                "auto_approved": auto,
            }
        )
        return {
            "swap_id": str(approved_swap["id"]),
            "status": approved_swap["status"],
            "auto_approved": auto,
        }

    return idempotency_service.check_and_execute(
        idempotency_key, f"approve_swap:{swap_id}", do_approve
    )


@router.patch("/swaps/{swap_id}/reject")
async def reject_swap(
    swap_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
) -> Dict[str, Any]:
    """
    Reject a swap request (manager only). Slot remains unchanged.
    """
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Legacy endpoint removed. Use POST /api/shift-swap/reject/{request_id}.",
    )
    swap_resp = (
        db.table("shift_swap_requests")
        .select("id, status, hospital_id")
        .eq("id", str(swap_id))
        .single()
        .execute()
    )

    if not swap_resp.data:
        raise HTTPException(status_code=404, detail="Swap request not found")

    swap = swap_resp.data
    if swap["hospital_id"] != current_user["hospital_id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    if swap["status"] != ShiftSwapStatus.PENDING_MANAGER.value:
        raise HTTPException(
            status_code=409,
            detail=f"Swap request is already '{swap['status']}'.",
        )

    Database.get_client().table("shift_swap_requests").update(
        {
            "status": ShiftSwapStatus.REJECTED.value,
            "reviewed_by": current_user["user_id"],
            "reviewed_at": datetime.now(timezone.utc).isoformat(),
        }
    ).eq("id", str(swap_id)).execute()

    logger.info(f"Swap {swap_id} rejected by manager {current_user['user_id']}")
    return {"swap_id": str(swap_id), "status": "rejected"}


# ── Rostering AI Chat ──────────────────────────────────────────────────────────


class RosteringChatMessage(BaseModel):
    role: str  # "user" | "assistant"
    content: str


class RosteringChatRequest(BaseModel):
    messages: List[RosteringChatMessage]


class RosteringChatResponse(BaseModel):
    reply: str
    tool_calls_made: List[str] = []
    swap_created: bool = False


@router.post("/chat", response_model=RosteringChatResponse)
async def rostering_chat(
    body: RosteringChatRequest,
    _current_user: dict = Depends(get_current_user),
    _rl: None = Depends(check_chat_rate_limit),
) -> RosteringChatResponse:
    """
    AI assistant for shift-related questions. Uses Groq to answer queries about
    schedules, swaps, and rostering policies. Read-only — does not create swaps.
    """
    from core.config import settings

    # S5.1: AI is an advisor only — no mutation tools allowed.
    system_prompt = (
        "Você é uma assistente de apoio para escala de plantões em ambientes hospitalares. "
        "Seu papel é EXCLUSIVAMENTE CONSULTIVO: explique regras, tire dúvidas e oriente o "
        "profissional a usar os formulários corretos da plataforma. "
        "VOCÊ NÃO PODE criar, aprovar, rejeitar nem modificar solicitações de troca de plantão. "
        "Se alguém pedir para você aprovar ou modificar uma escala, responda: "
        "'Não tenho permissão para alterar escalas. Use o formulário de troca de plantão "
        "no seu painel para enviar a solicitação ao gestor.' "
        "Seja conciso, profissional e responda no mesmo idioma em que o usuário escrever."
    )

    if not settings.groq_api_key:
        return RosteringChatResponse(
            reply="Assistente de escala temporariamente indisponível.",
            tool_calls_made=[],
            swap_created=False,
        )

    try:
        from groq import AsyncGroq

        client = AsyncGroq(api_key=settings.groq_api_key)
        messages = [{"role": "system", "content": system_prompt}]
        for msg in body.messages:
            messages.append({"role": msg.role, "content": msg.content})

        response = await client.chat.completions.create(
            model=settings.ai_model,
            temperature=0.4,
            max_tokens=512,
            messages=messages,
        )
        reply = response.choices[0].message.content or ""
        return RosteringChatResponse(
            reply=reply, tool_calls_made=[], swap_created=False
        )
    except Exception as e:
        logger.error(f"Rostering chat error: {e}")
        return RosteringChatResponse(
            reply="Erro ao processar sua mensagem. Tente novamente.",
            tool_calls_made=[],
            swap_created=False,
        )
