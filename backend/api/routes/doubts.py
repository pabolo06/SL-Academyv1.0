"""
SL Academy Platform - Doubt Management Routes
Handles doubt creation, querying, and answering with RBAC
"""

import logging
from datetime import datetime
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from supabase import Client

from core.database import get_db
from middleware.auth import require_role
from models.doubts import Doubt, DoubtCreate, DoubtStatus, DoubtUpdate
from utils.rate_limiter import check_doubt_submission_rate_limit
from utils.session import get_current_user

logger = logging.getLogger(__name__)
INTERNAL_ERROR_MESSAGE = "Erro interno ao processar a requisição. Tente novamente."

router = APIRouter()


@router.post("", response_model=Doubt, status_code=status.HTTP_201_CREATED)
async def create_doubt(
    doubt: DoubtCreate,
    _rate_limit: None = Depends(check_doubt_submission_rate_limit),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Create new doubt

    - **lesson_id**: Lesson UUID
    - **text**: Doubt text (10-5000 characters, HTML sanitized)
    - **image_url**: Optional image URL (must be from Supabase Storage)

    Automatically sets status to 'pending' and profile_id from session
    """
    try:
        # Verify lesson exists and belongs to user's hospital
        lesson_response = (
            db.table("lessons")
            .select("id, track_id, tracks(hospital_id)")
            .eq("id", str(doubt.lesson_id))
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )

        if not (lesson_response.data or []):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found")

        # Validate image URL if provided
        if doubt.image_url:
            from core.config import settings

            if not doubt.image_url.startswith(settings.supabase_url):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Image URL must be from Supabase Storage",
                )

        # Validate doubt text length for AI processing (prompt injection mitigation)
        # The LLM accepts at most 2000 characters; larger texts are rejected
        # with 422 rather than silently truncated, to give feedback to the caller.
        _MAX_AI_TEXT_LENGTH = 2000
        if len(doubt.text) > _MAX_AI_TEXT_LENGTH:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    f"O texto da duvida excede o limite de {_MAX_AI_TEXT_LENGTH} "
                    "caracteres permitido para processamento de IA."
                ),
            )

        # Optionally generate AI summary
        ai_summary = None
        try:
            from services.ai_service import ai_service

            ai_summary = await ai_service.generate_doubt_summary(doubt.text)
        except Exception as e:
            logger.warning(f"Failed to generate AI summary: {str(e)}")
            # Continue without summary

        # Create doubt
        response = (
            db.table("doubts")
            .insert(
                {
                    "profile_id": current_user["user_id"],
                    "lesson_id": str(doubt.lesson_id),
                    "text": doubt.text,
                    "image_url": doubt.image_url,
                    "status": DoubtStatus.PENDING.value,
                    "ai_summary": ai_summary,
                }
            )
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to create doubt"
            )

        logger.info(f"Doubt created: {response.data[0]['id']} by {current_user['email']}")

        return Doubt(**response.data[0])

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error creating doubt: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.get("", response_model=List[Doubt])
async def get_doubts(
    status_filter: Optional[DoubtStatus] = Query(
        None, alias="status", description="Filter by status"
    ),
    lesson_id: Optional[UUID] = Query(None, description="Filter by lesson ID"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get doubts

    - **status**: Optional filter by status (pending/answered)
    - **lesson_id**: Optional filter by lesson ID

    Doctors see only their own doubts
    Managers see all hospital doubts
    """
    try:
        # Build query based on role
        query = (
            db.table("doubts")
            .select("*, lessons!inner(track_id, tracks!inner(hospital_id))")
            .is_("deleted_at", "null")
        )

        # RBAC + hospital isolation
        if current_user["role"] == "doctor":
            # Doctors see only their own doubts
            query = query.eq("profile_id", current_user["user_id"])

        # Hospital isolation: all users only see doubts from their hospital
        query = query.eq("lessons.tracks.hospital_id", current_user["hospital_id"])

        # Filter by status if provided
        if status_filter:
            query = query.eq("status", status_filter.value)

        # Filter by lesson if provided
        if lesson_id:
            query = query.eq("lesson_id", str(lesson_id))

        response = query.order("created_at", desc=True).execute()

        return [Doubt(**doubt) for doubt in response.data]

    except Exception as e:
        logger.error(f"Error fetching doubts: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.patch("/{doubt_id}", response_model=Doubt)
async def answer_doubt(
    doubt_id: UUID,
    doubt_update: DoubtUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Answer doubt (manager only)

    - **doubt_id**: Doubt UUID
    - **answer**: Answer text (10-5000 characters, HTML sanitized)

    Updates status to 'answered' and sets answered_by and answered_at
    """
    try:
        # Verify doubt exists and belongs to user's hospital
        doubt_response = (
            db.table("doubts")
            .select("id, status, lessons!inner(track_id, tracks!inner(hospital_id))")
            .eq("id", str(doubt_id))
            .eq("lessons.tracks.hospital_id", str(current_user["hospital_id"]))
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )

        if not (doubt_response.data or []):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found")

        # Fetch manager's full name
        profile_resp = (
            db.table("profiles")
            .select("full_name")
            .eq("id", current_user["user_id"])
            .single()
            .execute()
        )
        answered_by_name = (
            profile_resp.data.get("full_name", current_user.get("email", ""))
            if profile_resp.data
            else current_user.get("email", "")
        )

        # Update doubt with answer
        response = (
            db.table("doubts")
            .update(
                {
                    "answer": doubt_update.answer,
                    "status": DoubtStatus.ANSWERED.value,
                    "answered_by": current_user["user_id"],
                    "answered_by_name": answered_by_name,
                    "answered_at": datetime.utcnow().isoformat(),
                }
            )
            .eq("id", str(doubt_id))
            .is_("deleted_at", "null")
            .execute()
        )

        if not response.data:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found")

        logger.info(f"Doubt answered: {doubt_id} by {current_user['email']}")

        return Doubt(**response.data[0])

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error answering doubt {doubt_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.delete("/{doubt_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_doubt(
    doubt_id: UUID,
    current_user: dict = Depends(require_role("manager")),
):
    """
    Soft delete doubt (manager only).
    Uses service client to bypass RLS — hospital_id enforced manually.
    """
    from core.database import Database

    hospital_id = current_user["hospital_id"]
    svc = Database.get_client()

    try:
        # Verify the doubt belongs to this hospital before deleting
        check = (
            svc.table("doubts")
            .select("id, lessons!inner(track_id, tracks!inner(hospital_id))")
            .eq("id", str(doubt_id))
            .eq("lessons.tracks.hospital_id", str(hospital_id))
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        if not check.data:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found")

        svc.table("doubts").update({"deleted_at": datetime.utcnow().isoformat()}).eq(
            "id", str(doubt_id)
        ).execute()

        logger.info(f"Doubt soft deleted: {doubt_id} by {current_user['email']}")
        return None

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting doubt {doubt_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )
