"""
SL Academy Platform - Lesson Management Routes
Handles lesson CRUD operations with ordering and RBAC
"""

import logging
from datetime import datetime
from typing import List, Optional, Union
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from postgrest.types import ReturnMethod
from pydantic import BaseModel, Field
from supabase import Client

from core.cache import cached, invalidate_cache
from core.database import Database, get_admin_db, get_db
from middleware.auth import require_role
from models.mandatory_campaigns import LessonCompletionCreate, LessonCompletionResponse
from models.tracks import Lesson, LessonCreate, LessonDetail, LessonUpdate
from services.audit_logger import audit_logger
from services.lesson_learning_service import LessonLearningService
from utils.session import get_current_user

from .manager import _validate_mutation_source

logger = logging.getLogger(__name__)

router = APIRouter()


def _assert_module_belongs_to_track(
    db: Client, module_id: Optional[UUID], track_id: Union[UUID, str]
) -> None:
    """Reject a module that does not exist or belongs to another track.

    O trigger validate_lesson_module_track (migration 064) já fecha essa porta no
    banco, mas ali o erro chega como 500. Aqui vira 400/404 com mensagem útil.
    """
    if module_id is None:
        return

    response = (
        db.table("track_modules")
        .select("id")
        .eq("id", str(module_id))
        .eq("track_id", str(track_id))
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Module not found in this track",
        )


def _assert_position_available(
    db: Client,
    track_id: Union[UUID, str],
    module_id: Union[UUID, str, None],
    position: int,
    exclude_lesson_id: Optional[UUID] = None,
) -> None:
    """Enforce one lesson per position within the same module.

    A unicidade é por (trilha, módulo), não por trilha: duas aulas em módulos
    diferentes podem — e devem — ocupar a posição 1.
    """
    query = (
        db.table("lessons")
        .select("id")
        .eq("track_id", str(track_id))
        .eq("position", position)
        .is_("deleted_at", "null")
    )
    if module_id is None:
        query = query.is_("module_id", "null")
    else:
        query = query.eq("module_id", str(module_id))
    if exclude_lesson_id is not None:
        query = query.neq("id", str(exclude_lesson_id))

    if query.execute().data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Lesson with position {position} already exists in this module",
        )


def _require_completion_idempotency_key(value: Optional[str]) -> str:
    if not value or not value.strip():
        raise HTTPException(
            status_code=400, detail="Idempotency-Key header is required"
        )
    key = value.strip()
    if len(key) > 255:
        raise HTTPException(status_code=422, detail="Idempotency-Key is too long")
    return key


@router.post(
    "/{lesson_id}/completion",
    response_model=LessonCompletionResponse,
)
async def complete_lesson(
    lesson_id: UUID,
    payload: LessonCompletionCreate,
    request: Request,
    response: Response,
    current_user: dict = Depends(require_role("doctor")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """Record one doctor-owned lesson completion through the authorized RPC."""
    _validate_mutation_source(request)
    key = _require_completion_idempotency_key(idempotency_key)
    if payload.lesson_id != lesson_id:
        raise HTTPException(status_code=422, detail="lesson_id must match the URL")

    hospital_id = current_user["hospital_id"]
    doctor_id = current_user["user_id"]
    endpoint = f"lessons:{lesson_id}:completion:{hospital_id}:{doctor_id}"
    audit_created_at = datetime.utcnow().isoformat()
    audit_new_value = {
        "lesson_id": str(lesson_id),
        "completion_method": payload.completion_method.value,
        "test_attempt_id": str(payload.test_attempt_id)
        if payload.test_attempt_id
        else None,
    }
    audit = {
        "event_type": "lesson.completed",
        "resource_type": "lesson",
        "resource_id": str(lesson_id),
        "old_value": None,
        "new_value": audit_new_value,
        "ip_address": request.client.host if request.client else None,
        "user_agent": request.headers.get("user-agent"),
        "created_at": audit_created_at,
        "signature": audit_logger.build_mutation_signature(
            event_type="lesson.completed",
            actor_id=doctor_id,
            hospital_id=hospital_id,
            resource_type="lesson",
            resource_id=str(lesson_id),
            old_value=None,
            new_value=audit_new_value,
            ip_address=request.client.host if request.client else None,
            created_at=audit_created_at,
        ),
    }

    mutation = LessonLearningService().complete_lesson(
        payload=payload,
        hospital_id=hospital_id,
        doctor_id=doctor_id,
        idempotency_key=key,
        endpoint=endpoint,
        audit=audit,
    )
    result = mutation.get("response")
    if not isinstance(result, dict):
        raise HTTPException(
            status_code=500, detail="Lesson completion returned no result"
        )
    response.status_code = (
        status.HTTP_200_OK if mutation.get("replayed") else status.HTTP_201_CREATED
    )
    return result


@router.get("", response_model=List[Lesson])
@cached(ttl=600, prefix="lessons")
async def get_all_lessons(
    current_user: dict = Depends(get_current_user), db: Client = Depends(get_db)
):
    """Get all lessons for the current user's hospital (filtered by RLS)"""
    try:
        response = (
            db.table("lessons")
            .select("*")
            .is_("deleted_at", "null")
            .order("position", desc=False)
            .execute()
        )
        return [Lesson(**lesson) for lesson in response.data]
    except Exception as e:
        logger.error(f"Error fetching all lessons: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while fetching lessons",
        )


@router.get("/tracks/{track_id}/lessons", response_model=List[Lesson])
@cached(ttl=600, prefix="lessons")  # 10 minutes cache
async def get_track_lessons(
    track_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get all lessons for a track

    Returns lessons ordered by module then position; ungrouped lessons come
    first, which is how they are rendered under "Geral".
    Automatically filtered by hospital_id via RLS
    Cached for 10 minutes
    """
    try:
        # Verify track exists and belongs to user's hospital
        track_response = (
            db.table("tracks")
            .select("id")
            .eq("id", str(track_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not track_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Track not found"
            )

        # Agrupa por módulo com as aulas sem módulo ("Geral") no topo. A ordem
        # entre módulos não sai daqui — é o frontend que ordena os grupos por
        # track_modules.position; aqui só garantimos a ordem dentro do grupo.
        response = (
            db.table("lessons")
            .select("*")
            .eq("track_id", str(track_id))
            .is_("deleted_at", "null")
            .order("module_id", desc=False, nullsfirst=True)
            .order("position", desc=False)
            .execute()
        )

        return [Lesson(**lesson) for lesson in response.data]

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching lessons for track {track_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while fetching lessons",
        )


@router.get("/{lesson_id}", response_model=LessonDetail)
@cached(ttl=600, prefix="lessons")  # 10 minutes cache
async def get_lesson(
    lesson_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get lesson by ID with track info and question counts

    Automatically filtered by hospital_id via RLS
    Cached for 10 minutes
    """
    try:
        response = (
            db.table("lessons")
            .select("*, tracks(*), questions(count)")
            .eq("id", str(lesson_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        lesson_data = response.data

        # Count pre and post test questions
        pre_test_count = 0
        post_test_count = 0
        if lesson_data.get("questions"):
            # questions table does NOT have deleted_at column
            questions_response = (
                db.table("questions")
                .select("type")
                .eq("lesson_id", str(lesson_id))
                .execute()
            )

            for q in questions_response.data:
                if q["type"] == "pre":
                    pre_test_count += 1
                elif q["type"] == "post":
                    post_test_count += 1

        return LessonDetail(
            **lesson_data,
            track=lesson_data.get("tracks"),
            pre_test_questions_count=pre_test_count,
            post_test_questions_count=post_test_count,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching lesson {lesson_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while fetching lesson",
        )


@router.post("", response_model=Lesson, status_code=status.HTTP_201_CREATED)
async def create_lesson(
    lesson: LessonCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Create new lesson (manager only)

    Enforces unique ordering within track
    Automatically filtered by hospital_id via RLS
    """
    try:
        # Verify track exists and belongs to user's hospital
        track_response = (
            db.table("tracks")
            .select("id")
            .eq("id", str(lesson.track_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not track_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Track not found"
            )

        _assert_module_belongs_to_track(db, lesson.module_id, lesson.track_id)

        _assert_position_available(
            db,
            track_id=lesson.track_id,
            module_id=lesson.module_id,
            position=lesson.position,
        )

        # Create lesson
        response = (
            db.table("lessons")
            .insert(
                {
                    "track_id": str(lesson.track_id),
                    "module_id": str(lesson.module_id) if lesson.module_id else None,
                    "title": lesson.title,
                    "description": lesson.description,
                    "video_url": lesson.video_url,
                    "duration_seconds": lesson.duration_seconds,
                    "position": lesson.position,
                }
            )
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to create lesson",
            )

        # Invalidate lessons cache for this track
        await invalidate_cache(f"lessons:get_track_lessons:*{lesson.track_id}*")
        await invalidate_cache(f"tracks:get_tracks:*")

        logger.info(
            f"Lesson created: {response.data[0]['id']} by {current_user['email']}"
        )

        return Lesson(**response.data[0])

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error creating lesson: {str(e)}", exc_info=True)
        logger.error(
            f"Lesson data: track_id={lesson.track_id}, title={lesson.title}, duration={lesson.duration_seconds}, position={lesson.position}"
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while creating lesson",
        )


@router.patch("/{lesson_id}", response_model=Lesson)
async def update_lesson(
    lesson_id: UUID,
    lesson_update: LessonUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Update lesson (manager only)

    Enforces unique ordering within track if position is updated
    Automatically filtered by hospital_id via RLS
    """
    try:
        # Get current lesson
        current_lesson = (
            db.table("lessons")
            .select("track_id, module_id, position")
            .eq("id", str(lesson_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not current_lesson.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        track_id = current_lesson.data["track_id"]

        # Build update data
        update_data = {}
        if lesson_update.title is not None:
            update_data["title"] = lesson_update.title
        if lesson_update.description is not None:
            update_data["description"] = lesson_update.description
        if lesson_update.video_url is not None:
            update_data["video_url"] = lesson_update.video_url
        if lesson_update.duration_seconds is not None:
            update_data["duration_seconds"] = lesson_update.duration_seconds

        # Omitir module_id mantém o módulo atual; enviar null move para "Geral".
        module_changed = "module_id" in lesson_update.model_fields_set
        if module_changed:
            _assert_module_belongs_to_track(db, lesson_update.module_id, track_id)
            update_data["module_id"] = (
                str(lesson_update.module_id) if lesson_update.module_id else None
            )

        target_module_id = (
            lesson_update.module_id
            if module_changed
            else current_lesson.data["module_id"]
        )

        if lesson_update.position is not None:
            update_data["position"] = lesson_update.position

        # Revalida a posição sempre que a aula muda de módulo, mesmo com a
        # posição inalterada: a posição 1 pode já estar ocupada no destino.
        target_position = (
            lesson_update.position
            if lesson_update.position is not None
            else current_lesson.data["position"]
        )
        if module_changed or (
            lesson_update.position is not None
            and lesson_update.position != current_lesson.data["position"]
        ):
            _assert_position_available(
                db,
                track_id=track_id,
                module_id=target_module_id,
                position=target_position,
                exclude_lesson_id=lesson_id,
            )

        if not update_data:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update"
            )

        response = (
            db.table("lessons")
            .update(update_data)
            .eq("id", str(lesson_id))
            .is_("deleted_at", "null")
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        # Invalidate lessons cache
        await invalidate_cache(
            f"lessons:get_track_lessons:*{current_lesson.data['track_id']}*"
        )
        await invalidate_cache(f"lessons:get_lesson:*{lesson_id}*")
        await invalidate_cache(f"tracks:get_tracks:*")

        logger.info(f"Lesson updated: {lesson_id} by {current_user['email']}")

        return Lesson(**response.data[0])

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating lesson {lesson_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while updating lesson",
        )


@router.delete("/{lesson_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_lesson(
    lesson_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """
    Soft delete lesson (manager only)

    Sets deleted_at timestamp instead of permanent deletion
    Automatically filtered by hospital_id via RLS
    """
    try:
        from datetime import datetime

        # Existence + tenant check via RLS client (lessons are scoped to the
        # user's hospital through their track). Also gives us track_id for cache.
        lesson_response = (
            db.table("lessons")
            .select("track_id")
            .eq("id", str(lesson_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not lesson_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        track_id = lesson_response.data["track_id"]

        # Perform the soft delete with the service-role client using a minimal
        # return: an RLS-scoped update with the default return=representation
        # would try to SELECT the row back, but the SELECT policy hides rows
        # where deleted_at IS NOT NULL, yielding a false 404 / 500.
        (
            admin_db.table("lessons")
            .update(
                {"deleted_at": datetime.utcnow().isoformat()},
                returning=ReturnMethod.minimal,
            )
            .eq("id", str(lesson_id))
            .is_("deleted_at", "null")
            .execute()
        )

        # Invalidate lessons cache
        await invalidate_cache(f"lessons:get_track_lessons:*{track_id}*")
        await invalidate_cache(f"lessons:get_lesson:*{lesson_id}*")
        await invalidate_cache(f"tracks:get_tracks:*")

        logger.info(f"Lesson soft deleted: {lesson_id} by {current_user['email']}")

        return None

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting lesson {lesson_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while deleting lesson",
        )


class FeedbackCreate(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    comment: Optional[str] = None


@router.post("/{lesson_id}/feedback", status_code=status.HTTP_201_CREATED)
async def submit_lesson_feedback(
    lesson_id: UUID,
    payload: FeedbackCreate,
    current_user: dict = Depends(get_current_user),
):
    """Submit or update a rating (1-5) and optional comment for a lesson."""
    hospital_id = current_user.get("hospital_id")
    if not hospital_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Hospital context required"
        )

    # The service-role writer bypasses RLS, so session identity alone is not
    # enough: authorize the lesson through its track before allowing any write.
    admin_db = Database.get_client()
    try:
        lesson_response = (
            admin_db.table("lessons")
            .select("id, tracks!inner(hospital_id)")
            .eq("id", str(lesson_id))
            .eq("tracks.hospital_id", str(hospital_id))
            .is_("deleted_at", "null")
            .is_("tracks.deleted_at", "null")
            .limit(1)
            .execute()
        )
        if not lesson_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        # Upsert — if the user already rated this lesson, update it
        response = (
            admin_db.table("lesson_feedbacks")
            .upsert(
                {
                    "lesson_id": str(lesson_id),
                    "user_id": current_user["user_id"],
                    "rating": payload.rating,
                    "comment": payload.comment,
                },
                on_conflict="lesson_id,user_id",
            )
            .execute()
        )
        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save feedback",
            )

        logger.info(
            f"Feedback saved: lesson={lesson_id} user={current_user['user_id']} rating={payload.rating}"
        )
        return {"id": response.data[0]["id"], "rating": payload.rating}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error saving feedback for lesson {lesson_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while saving feedback",
        )
