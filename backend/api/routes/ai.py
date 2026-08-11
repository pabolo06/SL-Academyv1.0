"""
SL Academy Platform - AI Routes
Handles AI-powered recommendations
"""

import asyncio
import logging
from typing import Any, List, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from supabase import Client

from core.database import get_db
from middleware.auth import require_role
from models.ai import (
    AssistantRequest,
    ManagerAIInterventionSuggestionRequest,
    ManagerAIQueuedResponse,
    ManagerAIPatternSummaryRequest,
)
from services.ai_task_operation_service import (
    AITaskOperationError,
    AITaskOperationService,
)
from services.manager_ai_service import ManagerAIService
from utils.celery_status import register_task
from utils.rate_limiter import check_ai_request_rate_limit

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/ai", tags=["ai"])


class RecommendationRequest(BaseModel):
    """AI recommendation request"""

    lesson_id: UUID
    pre_test_score: float = Field(..., ge=0, le=100)
    post_test_score: float = Field(..., ge=0, le=100)


class RecommendationItem(BaseModel):
    """Single recommendation"""

    lesson_id: str
    lesson_title: str
    reason: str


class RecommendationResponse(BaseModel):
    """AI recommendation response"""

    recommendations: List[RecommendationItem]


class TaskStatusResponse(BaseModel):
    """Task status polling response"""

    task_id: str
    status: str  # PENDING, STARTED, SUCCESS, FAILURE, REVOKED
    result: Optional[Any] = None
    error: Optional[str] = None


def _require_source_identifier(
    request_data: ManagerAIInterventionSuggestionRequest,
) -> None:
    requirements = {
        "team_dossier": request_data.team_id,
        "doctor_dossier": request_data.doctor_id,
        "doubt": request_data.doubt_id,
        "track": request_data.track_id,
    }
    required_value = requirements.get(request_data.source_type.value)
    if request_data.source_type.value in requirements and not required_value:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{request_data.source_type.value} source requires its matching id",
        )


def _register_manager_ai_task(
    task_id: str,
    current_user: dict,
    task_type: str,
    operation_id: Optional[str] = None,
) -> None:
    metadata = {
        "task_scope": "manager_ai",
        "task_type": task_type,
        "hospital_id": str(current_user["hospital_id"]),
        "status_contract": "canonical",
    }
    if operation_id:
        metadata["operation_id"] = operation_id
    register_task(
        task_id,
        current_user["user_id"],
        metadata=metadata,
    )


async def _run_with_timeout(operation, timeout_seconds: float, error_code: str) -> Any:
    """Run a synchronous Supabase/Celery adapter outside the event loop."""
    public_error_code = (
        "ai_validation_timeout"
        if error_code == "ai_validation_timeout"
        else "ai_queue_timeout"
    )
    try:
        return await asyncio.wait_for(asyncio.to_thread(operation), timeout_seconds)
    except asyncio.TimeoutError as exc:
        response_status = (
            status.HTTP_408_REQUEST_TIMEOUT
            if error_code == "ai_validation_timeout"
            else status.HTTP_503_SERVICE_UNAVAILABLE
        )
        raise HTTPException(
            status_code=response_status,
            detail={"code": public_error_code, "message": "AI operation timed out"},
        ) from exc
    except HTTPException:
        raise
    except AITaskOperationError as exc:
        response_status = (
            status.HTTP_408_REQUEST_TIMEOUT
            if error_code == "ai_validation_timeout"
            else status.HTTP_503_SERVICE_UNAVAILABLE
        )
        raise HTTPException(
            status_code=response_status,
            detail={
                "code": public_error_code,
                "message": "AI operation metadata unavailable",
            },
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AI_QUEUE_UNAVAILABLE",
                "message": "AI operation unavailable",
            },
        ) from exc


def _require_idempotency_key(idempotency_key: Optional[str]) -> str:
    if not idempotency_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "REQUEST_VALIDATION_ERROR",
                "message": "Idempotency-Key is required",
            },
        )
    if len(idempotency_key) > 255:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "REQUEST_VALIDATION_ERROR",
                "message": "Idempotency-Key is too long",
            },
        )
    return idempotency_key


async def _queue_manager_ai_task(
    *,
    request_data: BaseModel,
    current_user: dict,
    task_type: str,
    endpoint: str,
    idempotency_key: str,
    task,
    validate,
) -> ManagerAIQueuedResponse:
    """Validate, durably claim, publish and transition one AI operation."""
    payload = request_data.model_dump(mode="json")
    task_id = str(uuid4())

    await _run_with_timeout(validate, 3, "ai_validation_timeout")

    def claim_operation() -> dict[str, Any]:
        return AITaskOperationService().claim_operation(
            operation_id=str(uuid4()),
            task_id=task_id,
            user_id=str(current_user["user_id"]),
            hospital_id=str(current_user["hospital_id"]),
            endpoint=endpoint,
            task_type=task_type,
            idempotency_key=idempotency_key,
            payload=payload,
        )

    operation = await _run_with_timeout(claim_operation, 3, "ai_queue_timeout")

    if operation.get("idempotency_conflict"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "IDEMPOTENCY_KEY_REUSED",
                "message": "Idempotency-Key was already used with a different payload",
            },
        )

    operation_id = str(operation.get("operation_id") or operation.get("id"))
    persisted_task_id = str(
        operation.get("operation_task_id") or operation.get("task_id") or task_id
    )
    operation_status = str(
        operation.get("operation_status") or operation.get("status") or "CREATED"
    )

    # A completed or already queued operation is the idempotent response.  A
    # CREATED operation has a fixed task id and may safely be retried/reconciled.
    if operation_status != "CREATED":
        await asyncio.to_thread(
            _register_manager_ai_task,
            persisted_task_id,
            current_user,
            task_type,
            operation_id,
        )
        return ManagerAIQueuedResponse(task_id=persisted_task_id, status="queued")

    try:
        await _run_with_timeout(
            lambda: task.apply_async(
                args=[operation_id, str(current_user["hospital_id"]), payload],
                task_id=persisted_task_id,
            ),
            5,
            "ai_queue_timeout",
        )
    except HTTPException:
        # The operation deliberately remains CREATED. A reconciliation retry
        # can publish the same fixed task id without creating another operation.
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "ai_queue_timeout", "message": "AI queue unavailable"},
        ) from exc

    def mark_queued() -> dict[str, Any]:
        return AITaskOperationService().mark_queued(operation_id, persisted_task_id)

    try:
        transition = await _run_with_timeout(mark_queued, 3, "ai_queue_timeout")
        if (
            not transition.get("updated", True)
            and transition.get("operation_status") == "CREATED"
        ):
            raise AITaskOperationError("AI operation was not marked queued")
    except HTTPException:
        # Celery has accepted the task, but durable state did not advance.
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ai_queue_timeout",
                "message": "AI queue metadata unavailable",
            },
        ) from exc

    await asyncio.to_thread(
        _register_manager_ai_task,
        persisted_task_id,
        current_user,
        task_type,
        operation_id,
    )
    return ManagerAIQueuedResponse(task_id=persisted_task_id, status="queued")


@router.post("/generate-recommendations", status_code=status.HTTP_202_ACCEPTED)
async def generate_recommendations(
    request_data: RecommendationRequest,
    _rate_limit: None = Depends(check_ai_request_rate_limit),
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Queue AI-powered lesson recommendations for background processing (async, 202 Accepted).

    - **lesson_id**: Current lesson UUID
    - **pre_test_score**: Pre-test score (0-100)
    - **post_test_score**: Post-test score (0-100)

    Returns task_id for polling via GET /api/ai/task/{task_id}.
    """
    try:
        # Validate scores
        if request_data.pre_test_score < 0 or request_data.pre_test_score > 100:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Pre-test score must be between 0 and 100",
            )

        if request_data.post_test_score < 0 or request_data.post_test_score > 100:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Post-test score must be between 0 and 100",
            )

        # Get current lesson info
        lesson_response = (
            db.table("lessons")
            .select("id, title, track_id")
            .eq("id", str(request_data.lesson_id))
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )

        if not (lesson_response.data or []):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        lesson = lesson_response.data[0]

        # Get available lessons from same track (excluding current)
        available_lessons_response = (
            db.table("lessons")
            .select("id, title, description")
            .eq("track_id", lesson["track_id"])
            .neq("id", str(request_data.lesson_id))
            .is_("deleted_at", "null")
            .limit(10)
            .execute()
        )

        available_lessons = available_lessons_response.data or []

        if not available_lessons:
            # Return immediate response for empty case
            return {
                "task_id": None,
                "status": "completed",
                "result": {"recommendations": []},
                "message": "No available lessons to recommend",
            }

        # Queue recommendation generation task
        from tasks.ai_tasks import recommend_lessons_task

        task = recommend_lessons_task.delay(
            str(request_data.lesson_id),
            request_data.pre_test_score,
            request_data.post_test_score,
            lesson["title"],
            available_lessons,
        )
        register_task(task.id, current_user["user_id"])

        logger.info(
            f"Queued recommendation task {task.id} for lesson {request_data.lesson_id} "
            f"(user: {current_user['email']})"
        )

        return {
            "task_id": task.id,
            "status": "PENDING",
            "message": "Recommendations are being generated in the background.",
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error queueing recommendations: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to queue recommendation task",
        )


@router.post("/assistant", status_code=status.HTTP_202_ACCEPTED)
async def chat_with_assistant(
    request_data: AssistantRequest,
    current_user: dict = Depends(require_role("manager")),
):
    """
    Queue AI assistant chat for background processing (async, 202 Accepted).

    - **messages**: Chat history with user messages
    - **context**: Optional hospital/domain context

    Available for: manager role.

    Manager assistant: team organization, performance analysis, training management

    Returns task_id for polling via GET /api/ai/task/{task_id}.
    """
    try:
        user_role = current_user.get("role")

        # Validate at least one message
        if not request_data.messages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="At least one message is required",
            )

        # Convert ChatMessage objects to dicts for AI service
        messages_dicts = [
            {"role": msg.role, "content": msg.content} for msg in request_data.messages
        ]

        # Queue assistant chat task
        from tasks.ai_tasks import assistant_chat_task

        task = assistant_chat_task.delay(
            messages_dicts,
            user_role,
            request_data.context,
        )
        register_task(task.id, current_user["user_id"])

        logger.info(
            f"Queued assistant chat task {task.id} for {user_role} ({current_user['email']})"
        )

        return {
            "task_id": task.id,
            "status": "PENDING",
            "message": "Assistant is processing your request in the background.",
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error queueing assistant chat: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to queue assistant chat task",
        )


@router.post(
    "/manager/intervention-suggestions",
    response_model=ManagerAIQueuedResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def queue_manager_intervention_suggestion(
    request_data: ManagerAIInterventionSuggestionRequest,
    _rate_limit: None = Depends(check_ai_request_rate_limit),
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """
    Queue a reviewable managerial AI intervention draft.

    The task only returns a suggestion. It does not create educational_interventions
    and does not mutate doubts, tracks, schedules, or users.
    """
    try:
        _require_source_identifier(request_data)
        from tasks.ai_tasks import manager_intervention_suggestion_task

        key = _require_idempotency_key(idempotency_key)
        return await _queue_manager_ai_task(
            request_data=request_data,
            current_user=current_user,
            task_type="manager_intervention_suggestion",
            endpoint="/api/ai/manager/intervention-suggestions",
            idempotency_key=key,
            task=manager_intervention_suggestion_task,
            validate=lambda: ManagerAIService().validate_intervention_request(
                hospital_id=current_user["hospital_id"],
                payload=request_data,
            ),
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Error queueing manager AI intervention suggestion",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to queue manager AI intervention suggestion",
        )


@router.post(
    "/manager/pattern-summary",
    response_model=ManagerAIQueuedResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def queue_manager_pattern_summary(
    request_data: ManagerAIPatternSummaryRequest,
    _rate_limit: None = Depends(check_ai_request_rate_limit),
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """Queue a managerial summary of recurring doubts and educational patterns."""
    try:
        if request_data.period_start and request_data.period_end:
            if request_data.period_start > request_data.period_end:
                raise HTTPException(
                    status_code=422,
                    detail="period_start must be before period_end",
                )

        from tasks.ai_tasks import manager_pattern_summary_task

        key = _require_idempotency_key(idempotency_key)
        return await _queue_manager_ai_task(
            request_data=request_data,
            current_user=current_user,
            task_type="manager_pattern_summary",
            endpoint="/api/ai/manager/pattern-summary",
            idempotency_key=key,
            task=manager_pattern_summary_task,
            validate=lambda: ManagerAIService().validate_pattern_summary_request(
                hospital_id=current_user["hospital_id"],
                payload=request_data,
            ),
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Error queueing manager AI pattern summary",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to queue manager AI pattern summary",
        )


@router.get("/task/{task_id}", response_model=TaskStatusResponse)
async def get_task_status(
    task_id: str,
    current_user: dict = Depends(require_role("manager")),
):
    """
    Poll the status of a background AI task (recommendations, assistant, etc).

    Possible statuses:
    - PENDING:    Task is waiting in the queue
    - PROCESSING: Task is actively running
    - SUCCESS:    Task completed — result in 'result' field
    - FAILURE:    Task failed — error message in 'error' field
    - RETRY:      Task is being retried after transient error
    """
    from utils.celery_status import poll_task

    try:
        data = await asyncio.wait_for(
            asyncio.to_thread(
                poll_task,
                task_id,
                owner_user_id=current_user["user_id"],
                owner_hospital_id=current_user["hospital_id"],
                require_registered=True,
            ),
            2,
        )
    except asyncio.TimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AI_QUEUE_UNAVAILABLE",
                "message": "AI task status unavailable",
            },
        ) from exc
    logger.info(
        f"Task status polled: {task_id} → {data['status']} (user: {current_user['email']})"
    )
    return TaskStatusResponse(**data)
