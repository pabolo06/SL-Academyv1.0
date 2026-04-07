"""
SL Academy Platform - AI Routes
Handles AI-powered recommendations
"""

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from typing import List, Optional, Any
from uuid import UUID
from utils.session import get_current_user
from utils.rate_limiter import check_ai_request_rate_limit
from services.ai_service import ai_service
from core.database import get_db
from models.ai import AssistantRequest, AssistantResponse, ChatMessage
from supabase import Client
import logging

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


@router.post("/generate-recommendations", status_code=status.HTTP_202_ACCEPTED)
async def generate_recommendations(
    request_data: RecommendationRequest,
    _rate_limit: None = Depends(check_ai_request_rate_limit),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db)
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
                detail="Pre-test score must be between 0 and 100"
            )

        if request_data.post_test_score < 0 or request_data.post_test_score > 100:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Post-test score must be between 0 and 100"
            )

        # Get current lesson info
        lesson_response = db.table("lessons").select(
            "id, title, track_id"
        ).eq("id", str(request_data.lesson_id)).is_("deleted_at", "null").limit(1).execute()

        if not (lesson_response.data or []):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Lesson not found"
            )

        lesson = lesson_response.data[0]

        # Get available lessons from same track (excluding current)
        available_lessons_response = db.table("lessons").select(
            "id, title, description"
        ).eq("track_id", lesson["track_id"]).neq(
            "id", str(request_data.lesson_id)
        ).is_("deleted_at", "null").limit(10).execute()

        available_lessons = available_lessons_response.data or []

        if not available_lessons:
            # Return immediate response for empty case
            return {
                "task_id": None,
                "status": "completed",
                "result": {"recommendations": []},
                "message": "No available lessons to recommend"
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

        logger.info(
            f"Queued recommendation task {task.id} for lesson {request_data.lesson_id} "
            f"(user: {current_user['email']})"
        )

        return {
            "task_id": task.id,
            "status": "PENDING",
            "message": "Recommendations are being generated in the background."
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error queueing recommendations: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to queue recommendation task"
        )


@router.post("/assistant", status_code=status.HTTP_202_ACCEPTED)
async def chat_with_assistant(
    request_data: AssistantRequest,
    current_user: dict = Depends(get_current_user)
):
    """
    Queue AI assistant chat for background processing (async, 202 Accepted).

    - **messages**: Chat history with user messages
    - **context**: Optional hospital/domain context

    Available for: doctor and manager roles

    Doctor assistant: Medical education, lessons, clinical concepts
    Manager assistant: Team organization, performance analysis, training management

    Returns task_id for polling via GET /api/ai/task/{task_id}.
    """
    try:
        # Get user role from session
        user_role = current_user.get("role")

        if user_role not in ["doctor", "manager"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only doctors and managers can use the assistant"
            )

        # Validate at least one message
        if not request_data.messages:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="At least one message is required"
            )

        # Convert ChatMessage objects to dicts for AI service
        messages_dicts = [
            {"role": msg.role, "content": msg.content}
            for msg in request_data.messages
        ]

        # Queue assistant chat task
        from tasks.ai_tasks import assistant_chat_task

        task = assistant_chat_task.delay(
            messages_dicts,
            user_role,
            request_data.context,
        )

        logger.info(
            f"Queued assistant chat task {task.id} for {user_role} ({current_user['email']})"
        )

        return {
            "task_id": task.id,
            "status": "PENDING",
            "message": "Assistant is processing your request in the background."
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error queueing assistant chat: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to queue assistant chat task"
        )


@router.get("/task/{task_id}", response_model=TaskStatusResponse)
async def get_task_status(
    task_id: str,
    current_user: dict = Depends(get_current_user),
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
    from celery.result import AsyncResult
    from core.celery_app import celery_app

    try:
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

        logger.info(
            f"Task status polled: {task_id} → {result.status} (user: {current_user['email']})"
        )
        return response

    except Exception as e:
        logger.error(f"Error polling task status: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve task status"
        )
