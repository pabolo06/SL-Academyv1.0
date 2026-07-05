"""
SL Academy Platform - AI Celery Tasks
Background tasks for long-running AI operations (embeddings, bulk processing,
clinical Q&A, and AI rostering chat).

These tasks wrap async service methods so they can be executed by the Celery
worker outside the FastAPI event loop.
"""

import asyncio
import logging

import httpx
from groq import APIConnectionError, RateLimitError

from core.celery_app import celery_app

logger = logging.getLogger(__name__)
TRANSIENT_TASK_EXCEPTIONS = (
    httpx.TimeoutException,
    httpx.ConnectError,
    APIConnectionError,
    RateLimitError,
)
PERMANENT_TASK_EXCEPTIONS = (ValueError, KeyError, AttributeError, TypeError)


def _run_async(coro):
    """Run an async coroutine in a new event loop (for Celery workers)."""
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


def _handle_task_error(task, task_name: str, exc: Exception):
    logger.exception(
        "Celery task failed",
        extra={"task_name": task_name, "error_type": type(exc).__name__},
    )
    if isinstance(exc, TRANSIENT_TASK_EXCEPTIONS):
        raise task.retry(exc=exc)
    if isinstance(exc, PERMANENT_TASK_EXCEPTIONS):
        raise exc
    raise exc


@celery_app.task(
    bind=True,
    name="tasks.embed_single_lesson",
    max_retries=3,
    default_retry_delay=60,
    acks_late=True,
)
def embed_single_lesson_task(self, lesson_id: str) -> dict:
    """
    Generate and persist the vector embedding for a single lesson.

    Args:
        lesson_id: UUID string of the lesson to embed.

    Returns:
        dict with {"lesson_id": str, "status": "embedded"|"error", ...}
    """
    try:
        logger.info(f"Celery task: embedding lesson {lesson_id}")
        from services.cdss_service import cdss_service

        result = _run_async(cdss_service.embed_lesson(lesson_id))
        logger.info(f"Celery task: lesson {lesson_id} → {result['status']}")
        return result

    except Exception as exc:
        _handle_task_error(self, "embed_single_lesson", exc)


@celery_app.task(
    bind=True,
    name="tasks.embed_all_lessons",
    max_retries=2,
    default_retry_delay=120,
    acks_late=True,
    time_limit=600,  # hard kill after 10 minutes
    soft_time_limit=540,  # soft warning at 9 minutes
)
def embed_all_lessons_task(self, hospital_id: str) -> dict:
    """
    Embed all unembedded lessons for a hospital.

    This is a potentially long-running task — it iterates over all lessons
    and calls OpenAI for each. Time-limited to 10 minutes.

    Args:
        hospital_id: UUID string of the hospital.

    Returns:
        dict with {"status": "ok", "embedded": int, "errors": int}
    """
    try:
        logger.info(f"Celery task: bulk embed for hospital {hospital_id}")

        # Update task state to show progress
        self.update_state(
            state="PROCESSING",
            meta={"hospital_id": hospital_id, "message": "Embedding lessons..."},
        )

        from services.cdss_service import cdss_service

        result = _run_async(cdss_service.embed_all_lessons(hospital_id))
        logger.info(
            f"Celery task: bulk embed completed for hospital {hospital_id} — "
            f"{result.get('embedded', 0)} embedded, {result.get('errors', 0)} errors"
        )
        return result

    except Exception as exc:
        _handle_task_error(self, "embed_all_lessons", exc)


@celery_app.task(
    bind=True,
    name="tasks.cdss_ask",
    max_retries=2,
    default_retry_delay=30,
    acks_late=True,
    time_limit=120,
    soft_time_limit=100,
)
def cdss_ask_task(
    self,
    question: str,
    hospital_id: str,
    top_k: int = 5,
    chat_history: list | None = None,
) -> dict:
    """
    Process a CDSS clinical question in the background (embed + RAG + generate).

    Args:
        question:     Clinical question string (already rate-limited at API layer).
        hospital_id:  Hospital UUID for data isolation.
        top_k:        Number of protocol sources to retrieve (default 5).
        chat_history: Optional prior conversation turns for multi-turn context.

    Returns:
        {"answer": str, "citations": [...], "confidence": str, "sources_found": int}
    """
    try:
        logger.info(f"Celery task: CDSS ask for hospital {hospital_id}")
        self.update_state(
            state="PROCESSING",
            meta={"hospital_id": hospital_id, "message": "Processing clinical question…"},
        )

        from services.cdss_service import cdss_service

        result = _run_async(
            cdss_service.ask(
                question=question,
                hospital_id=hospital_id,
                top_k=top_k,
                chat_history=chat_history,
            )
        )
        logger.info(
            f"Celery task: CDSS ask completed for hospital {hospital_id} — "
            f"confidence={result.get('confidence')} sources={result.get('sources_found')}"
        )
        return result

    except Exception as exc:
        _handle_task_error(self, "cdss_ask", exc)


@celery_app.task(
    bind=True,
    name="tasks.recommend_lessons",
    max_retries=2,
    default_retry_delay=10,
    acks_late=True,
    time_limit=30,
    soft_time_limit=25,
)
def recommend_lessons_task(
    self,
    lesson_id: str,
    pre_test_score: float,
    post_test_score: float,
    lesson_title: str,
    available_lessons: list,
) -> dict:
    """
    Generate AI-powered lesson recommendations in the background.

    Args:
        lesson_id:          UUID of the current lesson.
        pre_test_score:     Pre-test score (0-100).
        post_test_score:    Post-test score (0-100).
        lesson_title:       Title of the current lesson.
        available_lessons:  List of available lessons to recommend from.

    Returns:
        {"recommendations": [{"lesson_id": str, "lesson_title": str, "reason": str}]}
    """
    try:
        logger.info(f"Celery task: generating recommendations for lesson {lesson_id}")
        self.update_state(
            state="PROCESSING",
            meta={"lesson_id": lesson_id, "message": "Generating recommendations…"},
        )

        from services.ai_service import ai_service

        recommendations = _run_async(
            ai_service.generate_recommendations(
                pre_test_score=pre_test_score,
                post_test_score=post_test_score,
                lesson_title=lesson_title,
                available_lessons=available_lessons,
            )
        )

        # Enrich recommendations with lesson titles
        recommendation_items = []
        for rec in recommendations:
            lesson_data = next(
                (item for item in available_lessons if item["id"] == rec["lesson_id"]),
                None,
            )
            if lesson_data:
                recommendation_items.append(
                    {
                        "lesson_id": rec["lesson_id"],
                        "lesson_title": lesson_data["title"],
                        "reason": rec.get("reason", "Recommended based on your performance."),
                    }
                )

        logger.info(
            "Celery task: generated recommendations",
            extra={"lesson_id": lesson_id, "count": len(recommendation_items)},
        )
        return {"recommendations": recommendation_items}

    except Exception as exc:
        _handle_task_error(self, "recommend_lessons", exc)


@celery_app.task(
    bind=True,
    name="tasks.assistant_chat",
    max_retries=2,
    default_retry_delay=10,
    acks_late=True,
    time_limit=60,
    soft_time_limit=50,
)
def assistant_chat_task(
    self,
    messages: list,
    role: str,
    hospital_context: str | None = None,
) -> dict:
    """
    Generate AI assistant response in the background (role-specific context).

    Args:
        messages:           Chat history [{"role": ..., "content": ...}].
        role:               User role ('doctor' or 'manager').
        hospital_context:   Optional hospital/domain context.

    Returns:
        {"response": str, "role": str}
    """
    try:
        logger.info(f"Celery task: assistant chat for role={role}")
        self.update_state(
            state="PROCESSING",
            meta={"role": role, "message": "Generating response…"},
        )

        from services.ai_service import ai_service

        response_text = _run_async(
            ai_service.generate_assistant_response(
                messages=messages,
                role=role,
                hospital_context=hospital_context,
            )
        )

        logger.info(f"Celery task: assistant response generated for role={role}")
        return {"response": response_text, "role": role}

    except Exception as exc:
        _handle_task_error(self, "assistant_chat", exc)


@celery_app.task(
    bind=True,
    name="tasks.manager_intervention_suggestion",
    max_retries=2,
    default_retry_delay=20,
    acks_late=True,
    time_limit=90,
    soft_time_limit=75,
)
def manager_intervention_suggestion_task(
    self,
    hospital_id: str,
    payload: dict,
) -> dict:
    """
    Generate a reviewable managerial educational intervention draft.

    This task does not create rows in educational_interventions and does not
    mutate doubts, tracks, schedules, users, or teams.
    """
    try:
        logger.info("Celery task: manager intervention suggestion")
        self.update_state(
            state="PROCESSING",
            meta={
                "hospital_id": hospital_id,
                "task_type": "manager_intervention_suggestion",
                "message": "Generating managerial intervention suggestion...",
            },
        )

        from models.ai import ManagerAIInterventionSuggestionRequest
        from services.manager_ai_service import ManagerAIService

        request_data = ManagerAIInterventionSuggestionRequest.model_validate(payload)
        result = _run_async(
            ManagerAIService().generate_intervention_suggestion(
                hospital_id=hospital_id,
                payload=request_data,
            )
        )
        return result

    except Exception as exc:
        _handle_task_error(self, "manager_intervention_suggestion", exc)


@celery_app.task(
    bind=True,
    name="tasks.manager_pattern_summary",
    max_retries=2,
    default_retry_delay=20,
    acks_late=True,
    time_limit=90,
    soft_time_limit=75,
)
def manager_pattern_summary_task(
    self,
    hospital_id: str,
    payload: dict,
) -> dict:
    """
    Generate a managerial summary of recurring doubts and educational patterns.

    The task reads hospital-scoped managerial data only and returns text for
    review; it never mutates operational state.
    """
    try:
        logger.info("Celery task: manager pattern summary")
        self.update_state(
            state="PROCESSING",
            meta={
                "hospital_id": hospital_id,
                "task_type": "manager_pattern_summary",
                "message": "Generating managerial pattern summary...",
            },
        )

        from models.ai import ManagerAIPatternSummaryRequest
        from services.manager_ai_service import ManagerAIService

        request_data = ManagerAIPatternSummaryRequest.model_validate(payload)
        result = _run_async(
            ManagerAIService().generate_pattern_summary(
                hospital_id=hospital_id,
                payload=request_data,
            )
        )
        return result

    except Exception as exc:
        _handle_task_error(self, "manager_pattern_summary", exc)
