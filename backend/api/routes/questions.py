"""
SL Academy Platform - Question Management Routes
Handles question retrieval with security (excludes correct answers)
"""

import logging
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, validator
from supabase import Client

from core.database import Database, get_db
from middleware.auth import require_role
from models.tests import Question, QuestionCreate, QuestionPublic, QuestionType
from utils.session import get_current_user


class QuestionUpdate(BaseModel):
    """Partial-update payload for a question."""

    type: Optional[QuestionType] = None
    question_text: Optional[str] = Field(None, min_length=1, max_length=1000)
    options: Optional[List[str]] = Field(None, min_items=2, max_items=6)
    correct_option_index: Optional[int] = Field(None, ge=0)

    @validator("correct_option_index")
    def validate_correct_option(cls, v, values):
        if (
            v is not None
            and values.get("options") is not None
            and v >= len(values["options"])
        ):
            raise ValueError("correct_option_index must be within options range")
        return v


logger = logging.getLogger(__name__)
INTERNAL_ERROR_MESSAGE = "Erro interno ao processar a requisição. Tente novamente."

router = APIRouter()


def _get_admin_db() -> Client:
    return Database.get_client()


def _assert_lesson_in_user_hospital(
    admin_db: Client, lesson_id: UUID, hospital_id: str
) -> None:
    lesson_response = (
        admin_db.table("lessons")
        .select("id, tracks!inner(hospital_id)")
        .eq("id", str(lesson_id))
        .eq("tracks.hospital_id", str(hospital_id))
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    if not (lesson_response.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
        )


def _assert_question_in_user_hospital(
    admin_db: Client, question_id: UUID, hospital_id: str
) -> None:
    question_response = (
        admin_db.table("questions")
        .select("id, lessons!inner(track_id, tracks!inner(hospital_id))")
        .eq("id", str(question_id))
        .eq("lessons.tracks.hospital_id", str(hospital_id))
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    if not (question_response.data or []):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Question not found"
        )


@router.get("/lessons/{lesson_id}/questions", response_model=List[QuestionPublic])
async def get_lesson_questions(
    lesson_id: UUID,
    type: Optional[QuestionType] = Query(
        None, description="Filter by question type (pre/post)"
    ),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get questions for a lesson

    - **lesson_id**: Lesson UUID
    - **type**: Optional filter by question type (pre or post)

    Security: Excludes correct_option_index from response
    Automatically filtered by hospital_id via RLS
    """
    try:
        # Verify lesson exists and belongs to user's hospital
        lesson_response = (
            db.table("lessons")
            .select("id, track_id, tracks(hospital_id)")
            .eq("id", str(lesson_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not lesson_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        # Build query - questions table does NOT have deleted_at column
        query = (
            db.table("questions")
            .select("id, lesson_id, type, question_text, options")
            .eq("lesson_id", str(lesson_id))
        )

        # Filter by type if provided
        if type:
            query = query.eq("type", type.value)

        response = query.order("created_at").execute()

        logger.debug(f"Questions data for lesson {lesson_id}: {response.data}")

        return [QuestionPublic(**question) for question in response.data]

    except HTTPException:
        raise
    except Exception as e:
        logger.error(
            f"Error fetching questions for lesson {lesson_id}: {e}", exc_info=True
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.get("/lessons/{lesson_id}/questions/admin", response_model=List[Question])
async def get_lesson_questions_admin(
    lesson_id: UUID,
    type: Optional[QuestionType] = Query(None),
    current_user: dict = Depends(require_role("manager")),
):
    """Manager-only: list questions for a lesson INCLUDING correct_option_index."""
    admin_db = _get_admin_db()
    _assert_lesson_in_user_hospital(admin_db, lesson_id, current_user["hospital_id"])
    query = (
        admin_db.table("questions")
        .select(
            "id, lesson_id, type, question_text, options, correct_option_index, created_at"
        )
        .eq("lesson_id", str(lesson_id))
        .is_("deleted_at", "null")
    )
    if type:
        query = query.eq("type", type.value)
    response = query.order("created_at").execute()
    return [Question(**q) for q in (response.data or [])]


@router.post(
    "/lessons/questions", response_model=Question, status_code=status.HTTP_201_CREATED
)
async def create_question(
    payload: QuestionCreate,
    current_user: dict = Depends(require_role("manager")),
):
    """Manager-only: create a new question for a lesson."""
    admin_db = _get_admin_db()
    _assert_lesson_in_user_hospital(
        admin_db, payload.lesson_id, current_user["hospital_id"]
    )
    response = (
        admin_db.table("questions")
        .insert(
            {
                "lesson_id": str(payload.lesson_id),
                "type": payload.type.value,
                "question_text": payload.question_text,
                "options": payload.options,
                "correct_option_index": payload.correct_option_index,
            }
        )
        .execute()
    )
    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create question",
        )
    return Question(**response.data[0])


@router.patch("/lessons/questions/{question_id}", response_model=Question)
async def update_question(
    question_id: UUID,
    payload: QuestionUpdate,
    current_user: dict = Depends(require_role("manager")),
):
    """Manager-only: update fields of an existing question."""
    admin_db = _get_admin_db()
    _assert_question_in_user_hospital(
        admin_db, question_id, current_user["hospital_id"]
    )
    update: dict = {}
    if payload.type is not None:
        update["type"] = payload.type.value
    if payload.question_text is not None:
        update["question_text"] = payload.question_text
    if payload.options is not None:
        update["options"] = payload.options
    if payload.correct_option_index is not None:
        update["correct_option_index"] = payload.correct_option_index
    if not update:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No fields provided to update",
        )

    response = (
        admin_db.table("questions").update(update).eq("id", str(question_id)).execute()
    )
    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Question not found"
        )
    return Question(**response.data[0])


@router.delete(
    "/lessons/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_question(
    question_id: UUID,
    current_user: dict = Depends(require_role("manager")),
):
    """Manager-only: soft-delete a question."""
    from datetime import datetime, timezone

    admin_db = _get_admin_db()
    _assert_question_in_user_hospital(
        admin_db, question_id, current_user["hospital_id"]
    )
    response = (
        admin_db.table("questions")
        .update({"deleted_at": datetime.now(timezone.utc).isoformat()})
        .eq("id", str(question_id))
        .execute()
    )
    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Question not found"
        )
    return None
