"""
SL Academy Platform - AI Rostering Routes (Phase 3)
Conversational shift management with function calling + human approval flow.

Endpoints:
  POST /api/rostering/chat              — send message to the AI rostering assistant
  GET  /api/rostering/swaps             — list swap requests (doctor: own; manager: all)
  PATCH /api/rostering/swaps/{id}/approve — manager approves a swap (executes the slot transfer)
  PATCH /api/rostering/swaps/{id}/reject  — manager rejects a swap
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from typing import Any, Dict, List, Optional
from uuid import UUID
from datetime import datetime

from utils.session import get_current_user
from middleware.auth import require_role
from core.config import settings
from core.database import get_db
from utils.rate_limiter import rate_limiter
from supabase import Client
import logging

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
            .eq("user_id", user_id)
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
        lesson_ids = {l["id"] for l in (lessons_resp.data or [])}
        if not lesson_ids:
            return False

        completed_resp = (
            db.table("test_attempts")
            .select("lesson_id")
            .eq("user_id", user_id)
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

class ChatMessage(BaseModel):
    role: str = Field(..., description="'user' or 'assistant'")
    content: str


class ChatRequest(BaseModel):
    messages: List[ChatMessage] = Field(
        ...,
        min_length=1,
        description="Conversation history. Last message must be role='user'.",
    )


class ChatResponse(BaseModel):
    reply: str
    tool_calls_made: List[str]
    swap_created: bool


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


class TaskAccepted(BaseModel):
    task_id: str
    status: str = "PENDING"
    message: str = "Task queued for background processing."


class TaskStatusResponse(BaseModel):
    task_id: str
    status: str
    result: Optional[dict] = None
    error: Optional[str] = None


# ── Routes ─────────────────────────────────────────────────────────────────────

@router.post(
    "/chat",
    response_model=TaskAccepted,
    status_code=status.HTTP_202_ACCEPTED,
)
async def rostering_chat(
    body: ChatRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Queue a rostering chat turn for background processing (async, 202 Accepted).

    The AI worker will run the function-calling loop (up to 5 iterations) and
    produce a natural-language reply plus any swap requests created.

    Poll the result via GET /api/rostering/tasks/{task_id}.

    Rate limited to 20 messages per hour per user.
    Returns safe fallback if OPENAI_API_KEY is not configured.
    """
    is_allowed, retry_after = await rate_limiter.check_rate_limit(
        identifier=f"rostering:{current_user['user_id']}",
        max_requests=20,
        window_seconds=3600,
    )
    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Limite de mensagens atingido. Tente novamente mais tarde.",
            headers={"Retry-After": str(retry_after)},
        )

    from tasks.ai_tasks import rostering_chat_task

    task = rostering_chat_task.delay(
        [m.model_dump() for m in body.messages],
        current_user["hospital_id"],
        current_user["user_id"],
    )
    logger.info(
        f"Queued rostering chat task {task.id} for hospital {current_user['hospital_id']} "
        f"(user: {current_user['user_id']})"
    )
    return TaskAccepted(task_id=task.id)


@router.get("/tasks/{task_id}", response_model=TaskStatusResponse)
async def get_rostering_task_status(
    task_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Poll the status of a background rostering task.

    Possible statuses:
    - PENDING:    Task is waiting in the queue
    - PROCESSING: Task is actively running (function-calling loop in progress)
    - SUCCESS:    Task completed — ChatResponse payload in 'result' field
    - FAILURE:    Task failed — error message in 'error' field
    - RETRY:      Task is being retried after transient error
    """
    from celery.result import AsyncResult
    from core.celery_app import celery_app

    result = AsyncResult(task_id, app=celery_app)
    response = TaskStatusResponse(task_id=task_id, status=result.status)

    if result.ready():
        if result.successful():
            response.result = result.result
        else:
            try:
                response.error = str(result.result)
            except Exception:
                response.error = "Unknown error occurred."
    elif result.status == "PROCESSING":
        response.result = result.info if isinstance(result.info, dict) else None

    return response


@router.get("/swaps", response_model=List[Dict[str, Any]])
async def list_swap_requests(
    swap_status: Optional[str] = Query(None, alias="status"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    List shift swap requests.
    - Doctors see only their own requests (requester or target).
    - Managers see all requests for the hospital.
    Each row includes `has_priority` flag computed from the requester's engagement stats.
    """
    query = db.table("shift_swap_requests").select("*").eq(
        "hospital_id", current_user["hospital_id"]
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
            priority_cache[rid] = _compute_has_priority(rid, current_user["hospital_id"], db)
        swap["has_priority"] = priority_cache.get(rid, False)

    return swaps


@router.patch("/swaps/{swap_id}/approve")
async def approve_swap(
    swap_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Approve a swap request and execute the slot transfer.

    Authorization:
    - Managers can always approve.
    - Doctors may self-approve their own swap request when they have `has_priority=True`
      (100% track completion OR avg test score above threshold), bypassing manager review.

    Execution:
    1. Marks the request as approved
    2. Updates schedule_slots.doctor_id to the target doctor
    """
    swap_resp = db.table("shift_swap_requests").select(
        "id, status, slot_id, target_id, requester_id, hospital_id"
    ).eq("id", str(swap_id)).single().execute()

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

    if swap["status"] != "pending":
        raise HTTPException(
            status_code=409,
            detail=f"Swap request is already '{swap['status']}'.",
        )

    # Execute the slot transfer
    db.table("schedule_slots").update({
        "doctor_id": swap["target_id"]
    }).eq("id", swap["slot_id"]).execute()

    # Mark as approved
    db.table("shift_swap_requests").update({
        "status":      "approved",
        "reviewed_by": current_user["user_id"],
        "reviewed_at": datetime.utcnow().isoformat(),
    }).eq("id", str(swap_id)).execute()

    auto = not is_manager and has_priority
    logger.info(
        f"Swap {swap_id} {'auto-approved (priority doctor)' if auto else 'approved by manager'} "
        f"{current_user['user_id']} — slot {swap['slot_id']} transferred to {swap['target_id']}"
    )
    return {"swap_id": str(swap_id), "status": "approved", "auto_approved": auto}


@router.patch("/swaps/{swap_id}/reject")
async def reject_swap(
    swap_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Reject a swap request (manager only). Slot remains unchanged.
    """
    swap_resp = db.table("shift_swap_requests").select(
        "id, status, hospital_id"
    ).eq("id", str(swap_id)).single().execute()

    if not swap_resp.data:
        raise HTTPException(status_code=404, detail="Swap request not found")

    swap = swap_resp.data
    if swap["hospital_id"] != current_user["hospital_id"]:
        raise HTTPException(status_code=403, detail="Access denied")
    if swap["status"] != "pending":
        raise HTTPException(
            status_code=409,
            detail=f"Swap request is already '{swap['status']}'.",
        )

    db.table("shift_swap_requests").update({
        "status":      "rejected",
        "reviewed_by": current_user["user_id"],
        "reviewed_at": datetime.utcnow().isoformat(),
    }).eq("id", str(swap_id)).execute()

    logger.info(f"Swap {swap_id} rejected by manager {current_user['user_id']}")
    return {"swap_id": str(swap_id), "status": "rejected"}
