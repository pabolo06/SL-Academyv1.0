"""
SL Academy Platform - AI Routes
Handles AI-powered recommendations
"""

import logging
from typing import Any, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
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
    status: str  # PENDING, PROCESSING, SUCCESS, FAILURE, RETRY
    result: Optional[Any] = None
    error: Optional[str] = None


def _require_source_identifier(request_data: ManagerAIInterventionSuggestionRequest) -> None:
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


def _register_manager_ai_task(task_id: str, current_user: dict, task_type: str) -> None:
    register_task(
        task_id,
        current_user["user_id"],
        metadata={
            "task_scope": "manager_ai",
            "task_type": task_type,
            "hospital_id": str(current_user["hospital_id"]),
        },
    )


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
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found")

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
    request_data: AssistantRequest, current_user: dict = Depends(require_role("manager"))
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
                status_code=status.HTTP_400_BAD_REQUEST, detail="At least one message is required"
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
):
    """
    Queue a reviewable managerial AI intervention draft.

    The task only returns a suggestion. It does not create educational_interventions
    and does not mutate doubts, tracks, schedules, or users.
    """
    try:
        _require_source_identifier(request_data)
        ManagerAIService().validate_intervention_request(
            hospital_id=current_user["hospital_id"],
            payload=request_data,
        )

        from tasks.ai_tasks import manager_intervention_suggestion_task

        task = manager_intervention_suggestion_task.delay(
            str(current_user["hospital_id"]),
            request_data.model_dump(mode="json"),
        )
        _register_manager_ai_task(
            task.id,
            current_user=current_user,
            task_type="manager_intervention_suggestion",
        )

        logger.info(
            "Queued manager AI intervention suggestion task",
            extra={
                "task_id": task.id,
                "hospital_id": current_user["hospital_id"],
                "source_type": request_data.source_type.value,
            },
        )
        return ManagerAIQueuedResponse(task_id=task.id, status="queued")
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
):
    """Queue a managerial summary of recurring doubts and educational patterns."""
    try:
        if request_data.period_start and request_data.period_end:
            if request_data.period_start > request_data.period_end:
                raise HTTPException(
                    status_code=422,
                    detail="period_start must be before period_end",
                )

        ManagerAIService().validate_pattern_summary_request(
            hospital_id=current_user["hospital_id"],
            payload=request_data,
        )

        from tasks.ai_tasks import manager_pattern_summary_task

        task = manager_pattern_summary_task.delay(
            str(current_user["hospital_id"]),
            request_data.model_dump(mode="json"),
        )
        _register_manager_ai_task(
            task.id,
            current_user=current_user,
            task_type="manager_pattern_summary",
        )

        logger.info(
            "Queued manager AI pattern summary task",
            extra={
                "task_id": task.id,
                "hospital_id": current_user["hospital_id"],
            },
        )
        return ManagerAIQueuedResponse(task_id=task.id, status="queued")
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
    - SUCCESS:    Task completed â€” result in 'result' field
    - FAILURE:    Task failed â€” error message in 'error' field
    - RETRY:      Task is being retried after transient error
    """
    from utils.celery_status import poll_task

    data = poll_task(
        task_id,
        owner_user_id=current_user["user_id"],
        owner_hospital_id=current_user["hospital_id"],
    )
    logger.info(f"Task status polled: {task_id} â†’ {data['status']} (user: {current_user['email']})")
    return TaskStatusResponse(**data)
