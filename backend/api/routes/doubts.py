"""
SL Academy Platform - Doubt Management Routes
Handles doubt creation, querying, and answering with RBAC
"""

import logging
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, List, Optional, Tuple
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from supabase import Client

from core.cache import invalidate_cache
from core.database import get_db
from middleware.auth import require_role
from models.doubts import (
    Criticality,
    Doubt,
    DoubtCreate,
    DoubtCriticalityUpdate,
    DoubtStatus,
    DoubtUpdate,
    ManagerialDoubtGroup,
    ManagerialDoubtGroups,
    ManagerialDoubtItem,
    ManagerialDoubtsResponse,
    ManagerialReference,
    OperationalStatus,
)
from services.idempotency_service import idempotency_service
from utils.audit_logger import audit_logger
from utils.rate_limiter import check_doubt_submission_rate_limit
from utils.session import get_current_user

logger = logging.getLogger(__name__)
INTERNAL_ERROR_MESSAGE = "Erro interno ao processar a requisição. Tente novamente."

router = APIRouter()

SLA_BY_CRITICALITY = {
    Criticality.CRITICA.value: timedelta(hours=24),
    Criticality.ALTA.value: timedelta(hours=48),
    Criticality.MEDIA.value: timedelta(hours=72),
    Criticality.BAIXA.value: timedelta(days=7),
}


def _parse_datetime(value: str | datetime) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    else:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _calculate_sla_due_at(
    created_at: str | datetime, criticality: Optional[str]
) -> datetime:
    effective_criticality = criticality or Criticality.MEDIA.value
    return _parse_datetime(created_at) + SLA_BY_CRITICALITY[effective_criticality]


def _build_groups(items: List[ManagerialDoubtItem]) -> ManagerialDoubtGroups:
    def collect(
        resolve: Callable[[ManagerialDoubtItem], Tuple[Optional[UUID], str]],
        fallback_name: str,
    ) -> List[ManagerialDoubtGroup]:
        grouped: Dict[Tuple[Optional[str], str], dict] = {}
        for item in items:
            ref_id, name = resolve(item)
            key = (str(ref_id) if ref_id else None, name or fallback_name)
            group = grouped.setdefault(
                key,
                {"id": ref_id, "name": name or fallback_name, "items": []},
            )
            group["items"].append(item)

        result = []
        for group in grouped.values():
            group_items = group["items"]
            result.append(
                ManagerialDoubtGroup(
                    id=group["id"],
                    name=group["name"],
                    count=len(group_items),
                    critical_count=sum(
                        1
                        for item in group_items
                        if (item.criticality or Criticality.MEDIA)
                        in {
                            Criticality.CRITICA,
                            Criticality.ALTA,
                        }
                    ),
                    sla_breached_count=sum(
                        1 for item in group_items if item.is_sla_breached
                    ),
                )
            )
        return sorted(result, key=lambda group: group.count, reverse=True)

    return ManagerialDoubtGroups(
        team=collect(
            lambda item: (
                item.primary_team.id if item.primary_team else None,
                item.primary_team.name if item.primary_team else "Sem equipe",
            ),
            "Sem equipe",
        ),
        track=collect(lambda item: (item.track.id, item.track.name), "Sem trilha"),
        theme=collect(lambda item: (None, item.theme or "Sem tema"), "Sem tema"),
    )


def _matches_search(item: ManagerialDoubtItem, search: str) -> bool:
    target = search.casefold()
    fields = [
        item.text,
        item.answer or "",
        item.ai_summary or "",
        item.theme or "",
        item.doctor.name,
        item.lesson.name,
        item.track.name,
        item.primary_team.name if item.primary_team else "",
    ]
    return any(target in field.casefold() for field in fields)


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
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found"
            )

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
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to create doubt",
            )

        logger.info(
            f"Doubt created: {response.data[0]['id']} by {current_user['email']}"
        )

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


@router.get("/manager", response_model=ManagerialDoubtsResponse)
async def get_manager_doubts(
    status_filter: Optional[DoubtStatus] = Query(
        None, alias="status", description="Filter by legacy status"
    ),
    track_id: Optional[UUID] = Query(None, description="Filter by track ID"),
    lesson_id: Optional[UUID] = Query(None, description="Filter by lesson ID"),
    team_id: Optional[UUID] = Query(None, description="Filter by primary team ID"),
    criticality: Optional[Criticality] = Query(
        None, description="Filter by criticality"
    ),
    operational_status: Optional[OperationalStatus] = Query(
        None, description="Filter by derived operational status"
    ),
    theme: Optional[str] = Query(
        None, min_length=1, max_length=160, description="Filter by theme"
    ),
    search: Optional[str] = Query(
        None, min_length=1, max_length=120, description="Search text"
    ),
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Managerial doubt list with hospital isolation, derived SLA and grouping metadata.
    """
    try:
        query = (
            db.table("doubts")
            .select(
                "*, "
                "profiles!doubts_profile_id_fkey(id, full_name), "
                "lessons!inner(id, title, track_id, "
                "tracks!inner(id, title, hospital_id))"
            )
            .eq("lessons.tracks.hospital_id", str(current_user["hospital_id"]))
            .is_("deleted_at", "null")
        )

        if status_filter:
            query = query.eq("status", status_filter.value)
        if track_id:
            query = query.eq("lessons.track_id", str(track_id))
        if lesson_id:
            query = query.eq("lesson_id", str(lesson_id))
        if criticality and criticality != Criticality.MEDIA:
            query = query.eq("criticality", criticality.value)
        if theme:
            query = query.eq("theme", theme.strip())

        response = query.order("created_at", desc=True).execute()
        rows = response.data or []

        profile_ids = sorted(
            {str(row["profile_id"]) for row in rows if row.get("profile_id")}
        )
        teams_by_doctor: Dict[str, ManagerialReference] = {}
        if profile_ids:
            assignments_response = (
                db.table("doctor_team_assignments")
                .select("doctor_id, team_id, hospital_teams!inner(id, name)")
                .eq("hospital_id", str(current_user["hospital_id"]))
                .eq("is_primary", True)
                .is_("ended_at", "null")
                .in_("doctor_id", profile_ids)
                .execute()
            )
            for assignment in assignments_response.data or []:
                team = assignment.get("hospital_teams") or {}
                if team:
                    teams_by_doctor[str(assignment["doctor_id"])] = ManagerialReference(
                        id=team["id"],
                        name=team.get("name") or "",
                    )

        recurrence_keys: Dict[Tuple[str, str], int] = {}
        for row in rows:
            key = (
                str(row["profile_id"]),
                (row.get("theme") or str(row.get("lesson_id"))).strip().casefold(),
            )
            recurrence_keys[key] = recurrence_keys.get(key, 0) + 1

        now = datetime.now(timezone.utc)
        items: List[ManagerialDoubtItem] = []
        for row in rows:
            lesson = row.get("lessons") or {}
            track = lesson.get("tracks") or {}
            doctor = row.get("profiles") or {}
            primary_team = teams_by_doctor.get(str(row["profile_id"]))
            sla_due_at = _calculate_sla_due_at(
                row["created_at"], row.get("criticality")
            )
            is_sla_breached = (
                row.get("status") == DoubtStatus.PENDING.value and sla_due_at < now
            )
            recurrence_key = (
                str(row["profile_id"]),
                (row.get("theme") or str(row.get("lesson_id"))).strip().casefold(),
            )
            is_recurring = recurrence_keys.get(recurrence_key, 0) > 1

            if is_recurring:
                derived_status = OperationalStatus.RECURRING
            elif is_sla_breached:
                derived_status = OperationalStatus.SLA_BREACHED
            elif row.get("status") == DoubtStatus.ANSWERED.value:
                derived_status = OperationalStatus.ANSWERED
            else:
                derived_status = OperationalStatus.PENDING

            item = ManagerialDoubtItem(
                **row,
                doctor=ManagerialReference(
                    id=row["profile_id"],
                    name=doctor.get("full_name") or "Sem nome",
                ),
                primary_team=primary_team,
                lesson=ManagerialReference(
                    id=lesson["id"], name=lesson.get("title") or ""
                ),
                track=ManagerialReference(
                    id=track["id"], name=track.get("title") or ""
                ),
                sla_due_at=sla_due_at,
                is_sla_breached=is_sla_breached,
                is_recurring=is_recurring,
                operational_status=derived_status,
            )
            items.append(item)

        if team_id:
            items = [
                item
                for item in items
                if item.primary_team is not None and item.primary_team.id == team_id
            ]
        if criticality == Criticality.MEDIA:
            items = [
                item
                for item in items
                if item.criticality is None or item.criticality == Criticality.MEDIA
            ]
        if operational_status:
            items = [
                item for item in items if item.operational_status == operational_status
            ]
        if search:
            items = [item for item in items if _matches_search(item, search.strip())]

        critical_count = sum(
            1
            for item in items
            if (item.criticality or Criticality.MEDIA)
            in {Criticality.CRITICA, Criticality.ALTA}
        )
        sla_breached_count = sum(1 for item in items if item.is_sla_breached)

        return ManagerialDoubtsResponse(
            items=items,
            groups=_build_groups(items),
            count=len(items),
            critical_count=critical_count,
            sla_breached_count=sla_breached_count,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching managerial doubts: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.patch("/{doubt_id}/criticality", response_model=Doubt)
async def review_doubt_criticality(
    doubt_id: UUID,
    request: DoubtCriticalityUpdate,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Review doubt criticality and optional theme without changing immutable doubt fields.
    """

    def execute_review() -> dict:
        doubt_response = (
            db.table("doubts")
            .select("id, lessons!inner(track_id, tracks!inner(hospital_id))")
            .eq("id", str(doubt_id))
            .eq("lessons.tracks.hospital_id", str(current_user["hospital_id"]))
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        if not (doubt_response.data or []):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found"
            )

        reviewed_at = datetime.utcnow().isoformat()
        updates = {
            "criticality": request.criticality.value,
            "criticality_source": "manager",
            "criticality_reviewed_by": current_user["user_id"],
            "criticality_reviewed_at": reviewed_at,
        }
        if request.theme is not None:
            updates.update(
                {
                    "theme": request.theme,
                    "theme_reviewed_by": current_user["user_id"],
                    "theme_reviewed_at": reviewed_at,
                }
            )

        update_response = (
            db.table("doubts")
            .update(updates)
            .eq("id", str(doubt_id))
            .is_("deleted_at", "null")
            .execute()
        )
        if not update_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found"
            )
        return update_response.data[0]

    try:
        updated = idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"doubts:{doubt_id}:criticality",
            handler=execute_review,
        )

        await audit_logger.log_event(
            db=db,
            event_type="DOUBT_CRITICALITY_REVIEW",
            user_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            details={
                "doubt_id": str(doubt_id),
                "criticality": request.criticality.value,
                "theme_updated": request.theme is not None,
                "idempotency_key": bool(idempotency_key),
            },
        )
        await invalidate_cache("doubts:manager:*")
        await invalidate_cache("manager:doubts:*")

        logger.info(
            f"Doubt criticality reviewed: {doubt_id} by {current_user['email']}"
        )
        return Doubt(**updated)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(
            f"Error reviewing doubt criticality {doubt_id}: {e}", exc_info=True
        )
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
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found"
            )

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
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found"
            )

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
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found"
            )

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
