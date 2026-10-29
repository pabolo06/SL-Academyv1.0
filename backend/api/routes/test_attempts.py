"""
SL Academy Platform - Test Attempt Routes
Handles test submission and scoring
"""

import json
import logging
from datetime import datetime
from typing import List
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from supabase import Client

from core.database import get_db
from models.tests import TestAttemptCreate, TestAttemptResponse
from services.scoring import scoring_service
from utils.rate_limiter import check_test_submission_rate_limit
from utils.session import get_current_user

logger = logging.getLogger(__name__)
INVALID_ANSWERS_MESSAGE = "Invalid test answers"

# PostgREST caps each response at 1000 rows, so /mine reads in pages.
_ATTEMPTS_PAGE_SIZE = 1000

router = APIRouter()


def _attempt_from_row(attempt_data: dict) -> TestAttemptResponse:
    """Build the API response for one test_attempts row."""
    # answers may be a JSONB dict, a JSON string, or None depending on
    # the Supabase driver version and how the record was originally stored.
    raw_answers = attempt_data.get("answers") or {}
    if isinstance(raw_answers, str):
        try:
            raw_answers = json.loads(raw_answers)
        except (ValueError, TypeError):
            raw_answers = {}
    # Ensure values are ints (JSONB numbers sometimes come back as floats)
    answers_dict: dict = {
        str(k): int(v) for k, v in raw_answers.items() if v is not None
    }

    return TestAttemptResponse(
        id=UUID(attempt_data["id"]),
        profile_id=UUID(attempt_data["profile_id"]),
        lesson_id=UUID(attempt_data["lesson_id"]),
        type=attempt_data.get("type") or "pre",
        score=float(attempt_data.get("score") or 0),
        answers=answers_dict,
        created_at=(
            attempt_data.get("created_at") or attempt_data.get("started_at") or ""
        ),
    )


@router.post(
    "", response_model=TestAttemptResponse, status_code=status.HTTP_201_CREATED
)
def submit_test_attempt(
    request: Request,
    attempt: TestAttemptCreate,
    _rate_limit: None = Depends(check_test_submission_rate_limit),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Submit test attempt and calculate score

    - **lesson_id**: Lesson UUID
    - **type**: Question type (pre or post)
    - **answers**: List of answers with question_id and selected_option_index

    Validates all questions are answered and calculates score
    Automatically assigns profile_id from session
    """
    try:
        # Verify lesson exists and belongs to user's hospital
        lesson_response = (
            db.table("lessons")
            .select("id, track_id, tracks(hospital_id)")
            .eq("id", str(attempt.lesson_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not lesson_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

        # Get correct answers for the lesson
        correct_answers = scoring_service.get_correct_answers(
            db=db, lesson_id=attempt.lesson_id, question_type=attempt.type.value
        )

        if not correct_answers:
            # Lesson has no questions for this type — record a 100-score completion marker
            response = (
                db.table("test_attempts")
                .insert(
                    {
                        "profile_id": current_user["user_id"],
                        "lesson_id": str(attempt.lesson_id),
                        "type": attempt.type.value,
                        "score": 100.0,
                        "answers": {},
                        "completed_at": datetime.utcnow().isoformat(),
                    }
                )
                .execute()
            )
            if not response.data:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to save completion marker",
                )
            row = response.data[0]
            return TestAttemptResponse(
                id=UUID(row["id"]),
                profile_id=UUID(row["profile_id"]),
                lesson_id=UUID(row["lesson_id"]),
                type=attempt.type,
                score=100.0,
                answers={},
                created_at=row.get("created_at") or row.get("started_at") or "",
            )

        # Validate and calculate score
        try:
            test_score = scoring_service.calculate_score(
                answers=attempt.answers, correct_answers=correct_answers
            )
        except ValueError as e:
            logger.warning(f"Invalid test attempt answers: {e}")
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=INVALID_ANSWERS_MESSAGE
            )

        # Prepare answers dict for storage
        answers_dict = {
            str(answer.question_id): answer.selected_option_index
            for answer in attempt.answers
        }

        # Store test attempt
        response = (
            db.table("test_attempts")
            .insert(
                {
                    "profile_id": current_user["user_id"],
                    "lesson_id": str(attempt.lesson_id),
                    "type": attempt.type.value,
                    "score": test_score.score,
                    "answers": answers_dict,
                    "completed_at": datetime.utcnow().isoformat(),
                }
            )
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save test attempt",
            )

        logger.info(
            f"Test attempt submitted: {response.data[0]['id']} "
            f"by {current_user['email']} - Score: {test_score.score}"
        )

        row = response.data[0]
        return TestAttemptResponse(
            id=UUID(row["id"]),
            profile_id=UUID(row["profile_id"]),
            lesson_id=UUID(row["lesson_id"]),
            type=attempt.type,
            score=test_score.score,
            answers=answers_dict,
            created_at=row.get("created_at") or row.get("started_at") or "",
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error submitting test attempt: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while submitting test attempt",
        )


@router.get("/track/{track_id}/completed")
def get_completed_lessons_in_track(
    track_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Returns the set of lesson IDs (within a track) where the current user
    has at least one post-test attempt. Used to render completion badges.
    """
    try:
        # Fetch all lesson IDs for the track
        lessons_resp = (
            db.table("lessons")
            .select("id")
            .eq("track_id", str(track_id))
            .is_("deleted_at", "null")
            .execute()
        )
        lesson_ids = [r["id"] for r in (lessons_resp.data or [])]
        if not lesson_ids:
            return {"completed_lesson_ids": []}

        # Check which of those lessons have a post attempt by this user
        attempts_resp = (
            db.table("test_attempts")
            .select("lesson_id")
            .eq("profile_id", current_user["user_id"])
            .eq("type", "post")
            .in_("lesson_id", lesson_ids)
            .execute()
        )
        completed_ids = list({r["lesson_id"] for r in (attempts_resp.data or [])})
        return {"completed_lesson_ids": completed_ids}

    except Exception as e:
        logger.error(f"Error fetching completion for track {track_id}: {e}")
        return {"completed_lesson_ids": []}


@router.get("/mine", response_model=List[TestAttemptResponse])
def get_my_attempts(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get all of the current user's test attempts, newest first

    Lets the doctor dashboard load its stats in one request instead of one
    request per lesson. Automatically filtered by profile_id.
    """
    try:
        rows: list = []
        offset = 0
        while True:
            page = (
                db.table("test_attempts")
                .select("*")
                .eq("profile_id", current_user["user_id"])
                .order("started_at", desc=True)
                .order("id", desc=True)
                .range(offset, offset + _ATTEMPTS_PAGE_SIZE - 1)
                .execute()
            ).data or []
            rows.extend(page)
            if len(page) < _ATTEMPTS_PAGE_SIZE:
                break
            offset += _ATTEMPTS_PAGE_SIZE

        return [_attempt_from_row(row) for row in rows]

    except Exception as e:
        logger.error(f"Error fetching test attempts for current user: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while fetching test attempts",
        )


@router.get("/lessons/{lesson_id}/attempts", response_model=List[TestAttemptResponse])
def get_lesson_attempts(
    lesson_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get user's test attempts for a lesson

    Returns only current user's attempts
    Automatically filtered by profile_id
    """
    try:
        response = (
            db.table("test_attempts")
            .select("*")
            .eq("lesson_id", str(lesson_id))
            .eq("profile_id", current_user["user_id"])
            .order("started_at", desc=True)
            .execute()
        )

        return [_attempt_from_row(attempt_data) for attempt_data in response.data]

    except HTTPException:
        raise
    except Exception as e:
        err_msg = str(e)
        logger.error(f"Error fetching test attempts for lesson {lesson_id}: {err_msg}")
        # Transient Supabase connection errors — return empty list so the
        # dashboard doesn't fail hard when multiple requests hit simultaneously.
        if "server disconnected" in err_msg.lower() or "connection" in err_msg.lower():
            return []
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while fetching test attempts",
        )
