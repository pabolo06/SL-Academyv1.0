"""
SL Academy Platform - Schedule Routes
On-call doctor scheduling with Kanban board
"""

import logging
from calendar import monthrange
from datetime import date, datetime, time, timedelta
from typing import List, Optional
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from supabase import Client

from core.database import get_admin_db, get_db
from models.schedule import (
    NextShiftResponse,
    ScheduleBulkResult,
    ScheduleCopyRequest,
    ScheduleResponse,
    ScheduleSlotBulkCreate,
    ScheduleSlotCreate,
    ScheduleSlotResponse,
    ScheduleSlotTeamUpdate,
    ScheduleSlotUpdate,
)
from models.calendar_feed import (
    CalendarTokenIssuedResponse,
    CalendarTokenStatusResponse,
)
from models.shifts import HospitalShiftsListResponse
from services.calendar_feed_service import CalendarFeedService
from services.schedule_billing_export_service import (
    ExportRowLimitExceededError,
    ScheduleBillingExportService,
)
from services.team_service import INACTIVE_TEAM_OPERATION_MESSAGE
from services.shift_service import ShiftService
from middleware.auth import require_role
from utils.session import get_current_user
from utils.csrf import validate_mutation_source as _validate_shared_mutation_source
from utils.rate_limiter import rate_limit_by_user_and_hospital

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/schedule", tags=["schedule"])

_SCHEDULE_WITH_SLOTS_SELECT = (
    "*, " "schedule_slots(id, schedule_id, doctor_id, team_id, slot_date, shift, notes, created_at)"
)

_billing_export_manager_role = require_role("manager")


def _get_billing_export_manager(
    current_user: dict = Depends(get_current_user),
    authorized_user: dict = Depends(_billing_export_manager_role),
) -> dict:
    """Require the official session dependency and a revalidated manager role."""
    del current_user
    return authorized_user


check_billing_export_rate_limit = rate_limit_by_user_and_hospital(
    max_requests=10,
    window_seconds=5 * 60,
    prefix="schedule_billing_export",
    user_dependency=_get_billing_export_manager,
)


def _get_billing_export_period(
    request: Request,
    year: int = Query(..., ge=1, le=9999),
    month: int = Query(..., ge=1, le=12),
) -> tuple[date, date]:
    """Validate the fixed monthly export contract and derive its inclusive range."""
    allowed_parameters = {"year", "month"}
    supplied_parameters = [key for key, _ in request.query_params.multi_items()]
    if (
        any(key not in allowed_parameters for key in supplied_parameters)
        or len(supplied_parameters) != len(allowed_parameters)
        or set(supplied_parameters) != allowed_parameters
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "REQUEST_VALIDATION_ERROR",
                "message": "Only year and month may be supplied for billing exports",
            },
        )

    period_start = date(year, month, 1)
    period_end = date(year, month, monthrange(year, month)[1])
    return period_start, period_end


# ── CREDENTIALING ENGINE ───────────────────────────────────────────────────────


def _validate_doctor_credentials(db: Client, doctor_id: str, track_id: str) -> None:
    """
    Validates that a doctor holds active certification for a given track.

    Certification = best POST-test score on EVERY non-deleted lesson in the track
                    must be >= the track's required_score.

    Raises HTTP 403 with a structured, human-readable error if the doctor
    does not meet the requirement.  Raises HTTP 404/422 on data anomalies.

    This implements the Frappe LMS "active credentialing" pattern:
    certification is tied to demonstrated test performance, not self-reporting.
    """
    # 1. Fetch track and its required_score
    track_resp = (
        db.table("tracks")
        .select("title, required_score")
        .eq("id", track_id)
        .is_("deleted_at", "null")
        .single()
        .execute()
    )

    if not track_resp.data:
        raise HTTPException(status_code=404, detail="Required track not found")

    track_title: str = track_resp.data["title"]
    required_score = track_resp.data.get("required_score")

    # Track exists but has no score requirement — no credentialing needed
    if required_score is None:
        return

    # 2. Fetch all active lessons in the track
    lessons_resp = (
        db.table("lessons")
        .select("id, title")
        .eq("track_id", track_id)
        .is_("deleted_at", "null")
        .execute()
    )

    if not lessons_resp.data:
        raise HTTPException(
            status_code=422,
            detail=f"Track '{track_title}' has no active lessons. "
            "Cannot validate credentialing.",
        )

    lesson_ids = [lesson["id"] for lesson in lessons_resp.data]
    lesson_titles = {lesson["id"]: lesson["title"] for lesson in lessons_resp.data}

    # 3. Fetch doctor's best POST-test score per lesson
    attempts_resp = (
        db.table("test_attempts")
        .select("lesson_id, score")
        .eq("profile_id", doctor_id)
        .eq("type", "post")
        .in_("lesson_id", lesson_ids)
        .execute()
    )

    # Map lesson_id → best score achieved
    best_scores: dict[str, float] = {}
    for attempt in attempts_resp.data or []:
        lid = attempt["lesson_id"]
        if lid not in best_scores or attempt["score"] > best_scores[lid]:
            best_scores[lid] = float(attempt["score"])

    # 4. Identify lessons where the doctor is not yet certified
    failed: list[str] = []
    for lid in lesson_ids:
        score = best_scores.get(lid)
        if score is None or score < float(required_score):
            status_str = f"{score:.1f}%" if score is not None else "not attempted"
            failed.append(f"  • {lesson_titles[lid]}: {status_str} (required: {required_score}%)")

    if failed:
        failed_list = "\n".join(failed)
        raise HTTPException(
            status_code=403,
            detail=(
                f"Credentialing failed: Doctor has not met the minimum certification "
                f"requirement of {required_score}% for track '{track_title}'.\n\n"
                f"Uncertified lessons ({len(failed)}/{len(lesson_ids)}):\n{failed_list}\n\n"
                "The doctor must complete the required post-tests before being "
                "scheduled for this sector."
            ),
        )

    logger.info(
        f"Credentialing passed: doctor {doctor_id} certified for track '{track_title}' "
        f"(required: {required_score}%, lessons: {len(lesson_ids)})"
    )


# ──────────────────────────────────────────────────────────────────────────────


def get_week_start(date_obj: date) -> date:
    """Get Monday of the week containing date_obj"""
    weekday = date_obj.weekday()  # Monday = 0
    return date_obj - timedelta(days=weekday)


def _validate_mutation_source(request: Request) -> None:
    """Apply the shared origin and cookie-session CSRF contract."""
    _validate_shared_mutation_source(request, getattr(request.state, "session", None))


# A published schedule spans at most a couple of years of slots per doctor; the
# cap keeps a crafted range from pulling the whole table into one response.
_MAX_SLOT_RANGE_DAYS = 400
_MAX_SLOTS_PER_QUERY = 2000


def _parse_slot_range(start: Optional[str], end: Optional[str]) -> tuple[date, date]:
    """Resolve an optional YYYY-MM-DD window, defaulting to the current week."""
    if start is None and end is None:
        week_monday = get_week_start(date.today())
        return week_monday, week_monday + timedelta(days=6)

    if start is None or end is None:
        raise HTTPException(status_code=400, detail="Both start and end are required")

    try:
        range_start = date.fromisoformat(start)
        range_end = date.fromisoformat(end)
    except ValueError:
        raise HTTPException(status_code=400, detail="Dates must be in YYYY-MM-DD format")

    if range_end < range_start:
        raise HTTPException(status_code=400, detail="end must not be before start")
    if (range_end - range_start).days > _MAX_SLOT_RANGE_DAYS:
        raise HTTPException(
            status_code=400,
            detail=f"Range must not exceed {_MAX_SLOT_RANGE_DAYS} days",
        )
    return range_start, range_end


def _normalize_slot_for_response(slot: dict) -> dict:
    """Expose shift_type while keeping the database column name private."""
    normalized = dict(slot)
    normalized["shift_type"] = normalized.get("shift_type") or normalized.get("shift")
    normalized.pop("shift", None)
    normalized["is_unclassified"] = normalized.get("team_id") is None
    return normalized


_DEFAULT_HOSPITAL_TIMEZONE = "America/Sao_Paulo"


def _get_hospital_timezone(db: Client, hospital_id: str) -> ZoneInfo:
    """Load the hospital timezone, falling back safely for legacy records."""
    response = (
        db.table("hospitals")
        .select("timezone")
        .eq("id", hospital_id)
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    rows = response.data or []
    timezone_name = (
        rows[0].get("timezone") or _DEFAULT_HOSPITAL_TIMEZONE
        if rows
        else _DEFAULT_HOSPITAL_TIMEZONE
    )

    try:
        return ZoneInfo(timezone_name)
    except ZoneInfoNotFoundError:
        logger.warning(
            "Invalid hospital timezone; using fallback",
            extra={"hospital_id": hospital_id},
        )
        return ZoneInfo(_DEFAULT_HOSPITAL_TIMEZONE)


def _is_shift_eligible(
    slot: dict, now_local: datetime, shift_windows: dict[str, tuple[int, int]]
) -> bool:
    """Exclude dates and configured start times that have already begun."""
    slot_date = date.fromisoformat(str(slot["slot_date"]).split("T", 1)[0])
    if slot_date > now_local.date():
        return True
    if slot_date < now_local.date():
        return False

    shift = str(slot.get("shift") or "")
    window = shift_windows.get(shift)
    if window is None:
        # Unknown shift: keep it as a candidate rather than silently hiding a
        # plantão the doctor is expected to work.
        return True

    start_minutes = window[0]
    start_at = datetime.combine(
        slot_date,
        time(hour=start_minutes // 60, minute=start_minutes % 60),
        tzinfo=now_local.tzinfo,
    )
    return now_local < start_at


def _next_shift_sort_key(slot: dict, shift_order: dict[str, int]) -> tuple:
    slot_date = date.fromisoformat(str(slot["slot_date"]).split("T", 1)[0])
    shift = str(slot.get("shift") or "")
    return (
        slot_date,
        shift_order.get(shift, len(shift_order)),
        shift,
        str(slot.get("id") or ""),
    )


def _get_next_shift_slot(db: Client, current_user: dict) -> Optional[dict]:
    hospital_id = current_user["hospital_id"]
    timezone_info = _get_hospital_timezone(db=db, hospital_id=hospital_id)
    now_local = datetime.now(timezone_info)

    # Read through the caller's RLS client: hospital_shifts_select already scopes
    # rows to the user's hospital, so the service role adds nothing here.
    shift_service = ShiftService(db=db)
    shift_windows = shift_service.get_shift_windows(hospital_id=hospital_id)
    shift_order = shift_service.get_shift_order(hospital_id=hospital_id)

    response = (
        db.table("schedule_slots")
        .select("id, slot_date, shift, team_id, schedules!inner(hospital_id, status)")
        .eq("doctor_id", current_user["user_id"])
        .eq("schedules.hospital_id", hospital_id)
        .eq("schedules.status", "published")
        .gte("slot_date", now_local.date().isoformat())
        .execute()
    )
    candidate_slots = [
        slot for slot in (response.data or []) if _is_shift_eligible(slot, now_local, shift_windows)
    ]
    if not candidate_slots:
        return None

    slot = min(candidate_slots, key=lambda item: _next_shift_sort_key(item, shift_order))
    team_id = slot.get("team_id")
    team = None
    sector = None
    if team_id:
        team_response = (
            db.table("hospital_teams")
            .select("id, name, sector_id")
            .eq("id", str(team_id))
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        team_rows = team_response.data or []
        if team_rows:
            team = {"id": team_rows[0]["id"], "name": team_rows[0].get("name")}
            sector_id = team_rows[0].get("sector_id")
            if sector_id:
                sector_response = (
                    db.table("hospital_sectors")
                    .select("id, name")
                    .eq("id", str(sector_id))
                    .eq("hospital_id", hospital_id)
                    .is_("deleted_at", "null")
                    .limit(1)
                    .execute()
                )
                sector_rows = sector_response.data or []
                if sector_rows:
                    sector = {
                        "id": sector_rows[0]["id"],
                        "name": sector_rows[0].get("name"),
                    }

    return {
        "id": slot["id"],
        "slot_date": slot["slot_date"],
        "shift": slot.get("shift") or "",
        "team": team or {"id": None, "name": None},
        "sector": sector or {"id": None, "name": None},
    }


def _validate_active_team(db: Client, team_id: UUID, hospital_id: str) -> dict:
    team_response = (
        db.table("hospital_teams")
        .select("id, name, sector_id, is_active")
        .eq("id", str(team_id))
        .eq("hospital_id", hospital_id)
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    team_rows = team_response.data or []
    if not team_rows:
        raise HTTPException(status_code=404, detail="Team not found")
    if not team_rows[0].get("is_active"):
        raise HTTPException(status_code=400, detail=INACTIVE_TEAM_OPERATION_MESSAGE)
    return team_rows[0]


def _get_sector_map(db: Client, sector_ids: list[str]) -> dict[str, dict]:
    if not sector_ids:
        return {}
    response = (
        db.table("hospital_sectors")
        .select("id, name")
        .in_("id", sector_ids)
        .is_("deleted_at", "null")
        .execute()
    )
    return {row["id"]: row for row in (response.data or [])}


def _enrich_slots(db: Client, slots: list[dict]) -> list[dict]:
    if not slots:
        return []

    doctor_ids = sorted({slot["doctor_id"] for slot in slots if slot.get("doctor_id")})
    doctor_map: dict[str, str] = {}
    if doctor_ids:
        doctors_response = (
            db.table("profiles").select("id, full_name").in_("id", doctor_ids).execute()
        )
        doctor_map = {doc["id"]: doc.get("full_name", "") for doc in (doctors_response.data or [])}

    team_ids = sorted({slot["team_id"] for slot in slots if slot.get("team_id")})
    team_map: dict[str, dict] = {}
    sector_map: dict[str, dict] = {}
    if team_ids:
        teams_response = (
            db.table("hospital_teams")
            .select("id, name, sector_id")
            .in_("id", team_ids)
            .is_("deleted_at", "null")
            .execute()
        )
        teams = teams_response.data or []
        team_map = {team["id"]: team for team in teams}
        sector_ids = sorted({team["sector_id"] for team in teams if team.get("sector_id")})
        sector_map = _get_sector_map(db, sector_ids)

    enriched = []
    for slot in slots:
        item = _normalize_slot_for_response(slot)
        item["doctor_email"] = doctor_map.get(slot.get("doctor_id"), "")
        team = team_map.get(slot.get("team_id"))
        if team:
            item["team_name"] = team.get("name")
            item["sector_id"] = team.get("sector_id")
            sector = sector_map.get(team.get("sector_id"))
            item["sector_name"] = sector.get("name") if sector else None
        else:
            item["team_name"] = None
            item["sector_id"] = None
            item["sector_name"] = None
        enriched.append(item)
    return enriched


def _get_schedule_or_404(db: Client, schedule_id: UUID, hospital_id: str) -> dict:
    response = (
        db.table("schedules")
        .select("id, hospital_id, required_track_id")
        .eq("id", str(schedule_id))
        .limit(1)
        .execute()
    )
    rows = response.data or []
    if not rows:
        raise HTTPException(status_code=404, detail="Schedule not found")
    if rows[0]["hospital_id"] != hospital_id:
        raise HTTPException(status_code=403, detail="Access denied")
    return rows[0]


def _get_slot_with_schedule_or_404(db: Client, slot_id: UUID, hospital_id: str) -> dict:
    slot_response = (
        db.table("schedule_slots")
        .select("id, schedule_id, doctor_id, team_id, slot_date, shift, notes, created_at")
        .eq("id", str(slot_id))
        .limit(1)
        .execute()
    )
    slot_rows = slot_response.data or []
    if not slot_rows:
        raise HTTPException(status_code=404, detail="Schedule slot not found")
    slot = slot_rows[0]
    schedule = _get_schedule_or_404(db, UUID(str(slot["schedule_id"])), hospital_id)
    slot["schedule"] = schedule
    return slot


def _get_or_create_schedule_for_date(db: Client, slot_date: date, current_user: dict) -> dict:
    week_monday = get_week_start(slot_date)
    response = (
        db.table("schedules")
        .select("id, hospital_id, required_track_id")
        .eq("hospital_id", current_user["hospital_id"])
        .eq("week_start", week_monday.isoformat())
        .limit(1)
        .execute()
    )
    rows = response.data or []
    if rows:
        return rows[0]

    db.table("schedules").insert(
        {
            "hospital_id": current_user["hospital_id"],
            "week_start": week_monday.isoformat(),
            "created_by": current_user["user_id"],
        }
    ).execute()

    fetch_response = (
        db.table("schedules")
        .select("id, hospital_id, required_track_id")
        .eq("hospital_id", current_user["hospital_id"])
        .eq("week_start", week_monday.isoformat())
        .limit(1)
        .execute()
    )
    created = fetch_response.data or []
    if not created:
        raise HTTPException(status_code=500, detail="Failed to create schedule")
    return created[0]


def _ensure_no_blocking_swap(db: Client, slot_id: UUID, hospital_id: str) -> None:
    response = (
        db.table("shift_swap_requests")
        .select("id, status")
        .eq("slot_id", str(slot_id))
        .eq("hospital_id", hospital_id)
        .in_(
            "status",
            ["PENDING_PEER", "PENDING_MANAGER", "APPROVED_MANUAL", "APPROVED_AUTO"],
        )
        .limit(1)
        .execute()
    )
    if response.data:
        raise HTTPException(
            status_code=409,
            detail="Slot has a pending or approved shift swap request and cannot be reclassified",
        )


def _create_schedule_slot(
    db: Client,
    schedule_id: UUID,
    slot: ScheduleSlotCreate,
    hospital_id: str,
) -> dict:
    # The shift is no longer a fixed enum, so the tenant's own configuration is
    # what decides whether this key is allowed.
    ShiftService(db=db).get_active_shift_or_400(hospital_id=hospital_id, key=slot.shift_type)

    try:
        insert_response = (
            db.table("schedule_slots")
            .insert(
                {
                    "schedule_id": str(schedule_id),
                    "hospital_id": hospital_id,
                    "doctor_id": str(slot.doctor_id),
                    "team_id": str(slot.team_id),
                    "slot_date": slot.slot_date.isoformat(),
                    "shift": slot.shift_type,
                    "notes": slot.notes,
                }
            )
            .execute()
        )

        if not insert_response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to create slot",
            )

        return _enrich_slots(db, insert_response.data)[0]

    except HTTPException:
        raise
    except Exception as e:
        if "duplicate key" in str(e).lower():
            # Idempotent: slot already exists, so return the existing record.
            existing = (
                db.table("schedule_slots")
                .select("id, schedule_id, doctor_id, team_id, slot_date, shift, notes, created_at")
                .eq("schedule_id", str(schedule_id))
                .eq("doctor_id", str(slot.doctor_id))
                .eq("slot_date", slot.slot_date.isoformat())
                .eq("shift", slot.shift_type)
                .limit(1)
                .execute()
            )

            if existing.data:
                return _enrich_slots(db, existing.data)[0]

        logger.error(f"Error adding schedule slot: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to add slot",
        )


def _create_slots_grouped_by_week(
    db: Client,
    slots: list[ScheduleSlotCreate],
    current_user: dict,
) -> dict:
    hospital_id = current_user["hospital_id"]
    target_weeks = sorted({get_week_start(slot.slot_date) for slot in slots})
    schedules_response = (
        db.table("schedules")
        .select("week_start, status, required_track_id")
        .eq("hospital_id", hospital_id)
        .in_("week_start", [week.isoformat() for week in target_weeks])
        .execute()
    )
    schedule_by_week = {
        date.fromisoformat(str(row["week_start"])[:10]): row
        for row in (schedules_response.data or [])
    }
    eligible_slots = [
        slot
        for slot in slots
        if schedule_by_week.get(get_week_start(slot.slot_date), {}).get("status") != "published"
    ]

    team_ids = sorted({str(slot.team_id) for slot in eligible_slots})
    if team_ids:
        teams_response = (
            db.table("hospital_teams")
            .select("id")
            .eq("hospital_id", hospital_id)
            .in_("id", team_ids)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .execute()
        )
        active_team_ids = {str(row["id"]) for row in (teams_response.data or [])}
        if active_team_ids != set(team_ids):
            raise HTTPException(status_code=400, detail=INACTIVE_TEAM_OPERATION_MESSAGE)

    shift_keys = sorted({slot.shift_type for slot in eligible_slots})
    if shift_keys:
        shifts_response = (
            db.table("hospital_shifts")
            .select("key")
            .eq("hospital_id", hospital_id)
            .in_("key", shift_keys)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .execute()
        )
        active_shift_keys = {str(row["key"]) for row in (shifts_response.data or [])}
        missing_shifts = sorted(set(shift_keys) - active_shift_keys)
        if missing_shifts:
            raise HTTPException(
                status_code=400,
                detail=f"Inactive or unknown shift: {missing_shifts[0]}",
            )

    doctor_ids = sorted({str(slot.doctor_id) for slot in eligible_slots})
    if doctor_ids:
        doctors_response = (
            db.table("profiles")
            .select("id")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .in_("id", doctor_ids)
            .is_("deleted_at", "null")
            .execute()
        )
        active_doctor_ids = {str(row["id"]) for row in (doctors_response.data or [])}
        if active_doctor_ids != set(doctor_ids):
            raise HTTPException(status_code=400, detail="Doctor is not active in this hospital")

    validated_credentials: set[tuple[UUID, str]] = set()
    for slot in eligible_slots:
        required_track_id = schedule_by_week.get(get_week_start(slot.slot_date), {}).get(
            "required_track_id"
        )
        credential_key = (slot.doctor_id, str(required_track_id))
        if required_track_id and credential_key not in validated_credentials:
            _validate_doctor_credentials(
                db=db,
                doctor_id=str(slot.doctor_id),
                track_id=str(required_track_id),
            )
            validated_credentials.add(credential_key)

    response = (
        get_admin_db()
        .rpc(
            "bulk_create_schedule_slots_atomic",
            {
                "p_hospital_id": hospital_id,
                "p_actor_id": current_user["user_id"],
                "p_slots": [slot.model_dump(mode="json") for slot in slots],
                "p_skip_published": True,
            },
        )
        .execute()
    )
    result = response.data or {}
    if isinstance(result, list):
        result = result[0] if result else {}
    if not isinstance(result, dict):
        raise HTTPException(status_code=500, detail="Invalid bulk schedule response")

    return {
        "created": _enrich_slots(db, result.get("created") or []),
        "skipped": int(result.get("skipped") or 0),
        "skipped_published_weeks": result.get("skipped_published_weeks") or [],
    }


@router.get("/export/billing")
async def export_monthly_billing_schedule(
    period: tuple[date, date] = Depends(_get_billing_export_period),
    current_user: dict = Depends(_get_billing_export_manager),
    _: None = Depends(check_billing_export_rate_limit),
    db: Client = Depends(get_db),
):
    """Export a manager's published monthly schedule as a private XLSX file."""
    period_start, period_end = period
    try:
        export = ScheduleBillingExportService(db=db, current_user=current_user).export(
            period_start=period_start,
            period_end=period_end,
        )
    except ExportRowLimitExceededError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": exc.code, "message": exc.message},
        ) from exc
    except Exception as exc:
        logger.error(
            "Schedule billing export failed",
            extra={
                "event": "schedule_billing_export_failed",
                "hospital_id": current_user["hospital_id"],
                "user_id": current_user["user_id"],
                "error_type": type(exc).__name__,
            },
        )
        raise

    if export.content is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    filename = f"escala-faturamento-{period_start:%Y-%m}.xlsx"
    return Response(
        content=export.content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store, private",
        },
    )


@router.get("/doctors")
async def get_hospital_doctors(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """List all active doctors in the current user's hospital"""
    try:
        response = (
            db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", current_user["hospital_id"])
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .order("full_name")
            .execute()
        )
        return response.data or []
    except Exception as e:
        logger.error(f"Error fetching hospital doctors: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch doctors",
        )


@router.get("/shifts", response_model=HospitalShiftsListResponse)
async def list_hospital_shifts(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """List the hospital's configured shifts.

    Open to any authenticated user, not just managers: the doctor agenda needs the
    labels and hours to render. Mutations live in the manager router.
    """
    service = ShiftService(db=db)
    return {
        "shifts": service.list_shifts(hospital_id=current_user["hospital_id"]),
    }


@router.get("", response_model=ScheduleResponse)
async def get_schedule(
    week_start: str,  # YYYY-MM-DD
    team_id: Optional[UUID] = Query(default=None),
    sector_id: Optional[UUID] = Query(default=None),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get schedule for a specific week

    - **week_start**: Start date of week (should be Monday)
    """
    # The weekly view returns drafts and creates missing weeks: it is the
    # manager's workspace. Doctors read published weeks through /month,
    # /my-shifts and /my-next-shift, so they never reach the INSERT below.
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can view draft schedules")

    try:
        week_date = datetime.strptime(week_start, "%Y-%m-%d").date()
        week_monday = get_week_start(week_date)
        allowed_team_ids: Optional[set[str]] = None

        if team_id:
            team_response = (
                db.table("hospital_teams")
                .select("id")
                .eq("id", str(team_id))
                .eq("hospital_id", current_user["hospital_id"])
                .is_("deleted_at", "null")
                .limit(1)
                .execute()
            )
            allowed_team_ids = {str(team_id)} if (team_response.data or []) else set()

        if sector_id:
            sector_response = (
                db.table("hospital_sectors")
                .select("id")
                .eq("id", str(sector_id))
                .eq("hospital_id", current_user["hospital_id"])
                .is_("deleted_at", "null")
                .limit(1)
                .execute()
            )
            if not (sector_response.data or []):
                allowed_team_ids = set()
            else:
                teams_response = (
                    db.table("hospital_teams")
                    .select("id")
                    .eq("hospital_id", current_user["hospital_id"])
                    .eq("sector_id", str(sector_id))
                    .is_("deleted_at", "null")
                    .execute()
                )
                sector_team_ids = {row["id"] for row in (teams_response.data or [])}
                allowed_team_ids = (
                    sector_team_ids
                    if allowed_team_ids is None
                    else allowed_team_ids.intersection(sector_team_ids)
                )

        # Fetch existing schedule (list query — avoids single()/maybe_single() 406 edge cases)
        select_resp = (
            db.table("schedules")
            .select(_SCHEDULE_WITH_SLOTS_SELECT)
            .eq("hospital_id", current_user["hospital_id"])
            .eq("week_start", week_monday.isoformat())
            .limit(1)
            .execute()
        )

        rows = select_resp.data or []
        if rows:
            schedule = rows[0]
        else:
            # Create new schedule for this week
            # supabase-py 2.x: insert() returns created rows via Prefer:return=representation
            db.table("schedules").insert(
                {
                    "hospital_id": current_user["hospital_id"],
                    "week_start": week_monday.isoformat(),
                    "created_by": current_user["user_id"],
                }
            ).execute()

            # Fetch the newly created schedule (with slots relation)
            fetch_resp = (
                db.table("schedules")
                .select(_SCHEDULE_WITH_SLOTS_SELECT)
                .eq("hospital_id", current_user["hospital_id"])
                .eq("week_start", week_monday.isoformat())
                .limit(1)
                .execute()
            )

            created = fetch_resp.data or []
            if not created:
                raise ValueError("Schedule INSERT succeeded but SELECT returned nothing")
            schedule = created[0]

        # Enrich slots with doctor names
        if schedule.get("schedule_slots"):
            slots = schedule["schedule_slots"]
            if allowed_team_ids is not None:
                slots = [slot for slot in slots if slot.get("team_id") in allowed_team_ids]
            schedule["schedule_slots"] = _enrich_slots(db, slots)

        logger.info(
            f"Retrieved schedule for week {week_monday} in hospital {current_user['hospital_id']}"
        )
        return schedule

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error retrieving schedule: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve schedule",
        )


@router.post("/slots", response_model=ScheduleSlotResponse)
async def create_schedule_slot(
    request: Request,
    slot: ScheduleSlotCreate,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """Create a manager-owned schedule slot for the week containing slot_date."""
    _validate_mutation_source(request)

    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can schedule doctors")

    schedule_data = _get_or_create_schedule_for_date(db, slot.slot_date, current_user)
    schedule_id = UUID(str(schedule_data["id"]))
    _validate_active_team(db, slot.team_id, current_user["hospital_id"])

    required_track_id = schedule_data.get("required_track_id")
    if required_track_id:
        _validate_doctor_credentials(
            db=db,
            doctor_id=str(slot.doctor_id),
            track_id=required_track_id,
        )

    slot_data = _create_schedule_slot(db, schedule_id, slot, current_user["hospital_id"])
    logger.info(
        f"Added doctor {slot.doctor_id} to schedule {schedule_id} "
        f"for {slot.slot_date} ({slot.shift_type})"
    )
    return slot_data


@router.post("/slots/bulk", response_model=ScheduleBulkResult)
async def create_schedule_slots_bulk(
    request: Request,
    payload: ScheduleSlotBulkCreate,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """Create up to 400 slots, resolving each weekly schedule only once."""
    _validate_mutation_source(request)
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can schedule doctors")

    return _create_slots_grouped_by_week(db, payload.slots, current_user)


@router.post("/copy", response_model=ScheduleBulkResult)
async def copy_schedule_range(
    request: Request,
    payload: ScheduleCopyRequest,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """Copy slots to a week-aligned target, never changing published weeks."""
    _validate_mutation_source(request)
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can schedule doctors")
    if payload.source_end < payload.source_start:
        raise HTTPException(status_code=422, detail="source_end must not be before source_start")

    range_days = (payload.source_end - payload.source_start).days
    if range_days > _MAX_SLOT_RANGE_DAYS:
        raise HTTPException(
            status_code=422,
            detail=f"Range must not exceed {_MAX_SLOT_RANGE_DAYS} days",
        )

    offset = payload.target_start - payload.source_start
    if offset.days % 7 != 0:
        raise HTTPException(
            status_code=422,
            detail="target_start must preserve weekdays (offset must be a multiple of 7 days)",
        )

    source_response = (
        db.table("schedule_slots")
        .select("doctor_id, team_id, slot_date, shift, notes, " "schedules!inner(hospital_id)")
        .eq("schedules.hospital_id", current_user["hospital_id"])
        .gte("slot_date", payload.source_start.isoformat())
        .lte("slot_date", payload.source_end.isoformat())
        .order("slot_date", desc=False)
        .limit(401)
        .execute()
    )
    source_slots = source_response.data or []
    if len(source_slots) > 400:
        raise HTTPException(
            status_code=422,
            detail="Source range exceeds the 400-slot copy limit",
        )
    copied_slots = [
        ScheduleSlotCreate.model_validate(
            {
                "doctor_id": row["doctor_id"],
                "team_id": row["team_id"],
                "slot_date": date.fromisoformat(str(row["slot_date"])[:10]) + offset,
                "shift_type": row["shift"],
                "notes": row.get("notes"),
            }
        )
        for row in source_slots
    ]
    if not copied_slots:
        return {"created": [], "skipped": 0, "skipped_published_weeks": []}

    return _create_slots_grouped_by_week(db, copied_slots, current_user)


@router.get("/range", response_model=List[ScheduleResponse])
async def get_manager_schedule_range(
    start: date = Query(..., description="YYYY-MM-DD, inclusive"),
    end: date = Query(..., description="YYYY-MM-DD, inclusive"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """Read draft and published weekly schedules in a manager-owned range."""
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can view draft schedules")
    if end < start:
        raise HTTPException(status_code=422, detail="end must not be before start")
    if (end - start).days > _MAX_SLOT_RANGE_DAYS:
        raise HTTPException(
            status_code=422,
            detail=f"Range must not exceed {_MAX_SLOT_RANGE_DAYS} days",
        )

    response = (
        db.table("schedules")
        .select(_SCHEDULE_WITH_SLOTS_SELECT)
        .eq("hospital_id", current_user["hospital_id"])
        .gte("week_start", get_week_start(start).isoformat())
        .lte("week_start", get_week_start(end).isoformat())
        .order("week_start", desc=False)
        .execute()
    )
    schedules = response.data or []
    for schedule in schedules:
        slots = [
            slot
            for slot in (schedule.get("schedule_slots") or [])
            if start.isoformat() <= str(slot.get("slot_date", ""))[:10] <= end.isoformat()
        ]
        schedule["schedule_slots"] = _enrich_slots(db, slots)
    return schedules


@router.post("/{schedule_id}/slots", response_model=ScheduleSlotResponse)
async def add_schedule_slot(
    schedule_id: UUID,
    request: Request,
    slot: ScheduleSlotCreate,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Add doctor to schedule slot (Kanban drag-and-drop)

    - **schedule_id**: Schedule UUID
    - **doctor_id**: Doctor to schedule
    - **slot_date**: Date of shift
    - **shift**: 'morning' | 'afternoon' | 'night'
    """
    _validate_mutation_source(request)

    # Verify user is manager
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can schedule doctors")

    # Verify schedule belongs to user's hospital and fetch credentialing config
    schedule_data = _get_schedule_or_404(db, schedule_id, current_user["hospital_id"])
    _validate_active_team(db, slot.team_id, current_user["hospital_id"])

    # ── CREDENTIALING CHECK ────────────────────────────────────────────────────
    # If the schedule requires a track certification, validate the doctor's
    # post-test scores before allowing the assignment.
    # The requirement lives on the schedule (whole week), not on individual slots:
    # e.g. "ICU week of 2026-04-07 requires UTI Protocol track @ 80%."
    required_track_id = schedule_data.get("required_track_id")
    if required_track_id:
        _validate_doctor_credentials(
            db=db,
            doctor_id=str(slot.doctor_id),
            track_id=required_track_id,
        )
    # ──────────────────────────────────────────────────────────────────────────

    slot_data = _create_schedule_slot(db, schedule_id, slot, current_user["hospital_id"])
    logger.info(
        f"Added doctor {slot.doctor_id} to schedule {schedule_id} "
        f"for {slot.slot_date} ({slot.shift_type})"
    )
    return slot_data


@router.put("/slots/{slot_id}", response_model=ScheduleSlotResponse)
async def update_schedule_slot(
    slot_id: UUID,
    request: Request,
    slot: ScheduleSlotUpdate,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """Update a manager-owned schedule slot."""
    _validate_mutation_source(request)

    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can modify schedules")

    existing_slot = _get_slot_with_schedule_or_404(db, slot_id, current_user["hospital_id"])
    _validate_active_team(db, slot.team_id, current_user["hospital_id"])
    ShiftService(db=db).get_active_shift_or_400(
        hospital_id=current_user["hospital_id"], key=slot.shift_type
    )

    required_track_id = existing_slot["schedule"].get("required_track_id")
    if required_track_id:
        _validate_doctor_credentials(
            db=db,
            doctor_id=str(slot.doctor_id),
            track_id=required_track_id,
        )

    try:
        update_response = (
            db.table("schedule_slots")
            .update(
                {
                    "doctor_id": str(slot.doctor_id),
                    "team_id": str(slot.team_id),
                    "slot_date": slot.slot_date.isoformat(),
                    "shift": slot.shift_type,
                    "notes": slot.notes,
                }
            )
            .eq("id", str(slot_id))
            .execute()
        )
        rows = update_response.data or []
        if not rows:
            fetch_response = (
                db.table("schedule_slots")
                .select("id, schedule_id, doctor_id, team_id, slot_date, shift, notes, created_at")
                .eq("id", str(slot_id))
                .limit(1)
                .execute()
            )
            rows = fetch_response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Schedule slot not found after update")
        return _enrich_slots(db, rows)[0]
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating schedule slot {slot_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update slot",
        )


@router.patch("/slots/{slot_id}/team", response_model=ScheduleSlotResponse)
async def classify_schedule_slot_team(
    slot_id: UUID,
    request: Request,
    body: ScheduleSlotTeamUpdate,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """Classify a legacy slot or correct its operational team."""
    _validate_mutation_source(request)

    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can modify schedules")

    _get_slot_with_schedule_or_404(db, slot_id, current_user["hospital_id"])
    _ensure_no_blocking_swap(db, slot_id, current_user["hospital_id"])
    _validate_active_team(db, body.team_id, current_user["hospital_id"])

    try:
        update_response = (
            db.table("schedule_slots")
            .update({"team_id": str(body.team_id)})
            .eq("id", str(slot_id))
            .execute()
        )
        rows = update_response.data or []
        if not rows:
            fetch_response = (
                db.table("schedule_slots")
                .select("id, schedule_id, doctor_id, team_id, slot_date, shift, notes, created_at")
                .eq("id", str(slot_id))
                .limit(1)
                .execute()
            )
            rows = fetch_response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Schedule slot not found after update")
        return _enrich_slots(db, rows)[0]
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error classifying schedule slot {slot_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to classify slot",
        )


@router.delete("/slots/{slot_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_schedule_slot(
    slot_id: UUID,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Remove doctor from schedule slot

    - **slot_id**: Slot UUID to delete
    """
    _validate_mutation_source(request)

    # Verify user is manager
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can modify schedules")

    # Verify slot belongs to user's hospital
    slot_response = (
        db.table("schedule_slots").select("schedule_id").eq("id", str(slot_id)).limit(1).execute()
    )

    rows = slot_response.data or []
    if not rows:
        # Slot already deleted — treat as success (idempotent)
        return

    schedule_id = rows[0]["schedule_id"]
    schedule_response = (
        db.table("schedules").select("hospital_id").eq("id", schedule_id).limit(1).execute()
    )

    sched_rows = schedule_response.data or []
    if not sched_rows or sched_rows[0]["hospital_id"] != current_user["hospital_id"]:
        raise HTTPException(status_code=403, detail="Access denied")

    try:
        db.table("schedule_slots").delete().eq("id", str(slot_id)).execute()
        logger.info(f"Removed slot {slot_id}")

    except Exception as e:
        logger.error(f"Error removing schedule slot: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to remove slot",
        )


@router.patch("/{schedule_id}/publish", response_model=ScheduleResponse)
async def publish_schedule(
    schedule_id: UUID,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Publish schedule (change status to published)

    - **schedule_id**: Schedule UUID
    """
    _validate_mutation_source(request)

    # Verify user is manager — read role safely from session (never from request body)
    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can publish schedules")

    try:
        # Use limit(1) instead of single() to avoid PostgrestAPIError on no-match
        select_resp = (
            db.table("schedules")
            .select("id, hospital_id, status")
            .eq("id", str(schedule_id))
            .limit(1)
            .execute()
        )

        rows = select_resp.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Schedule not found")

        schedule_data = rows[0]

        # Hospital isolation — session-injected hospital_id is the source of truth
        if schedule_data["hospital_id"] != current_user["hospital_id"]:
            raise HTTPException(status_code=403, detail="Access denied")

        db.table("schedules").update({"status": "published"}).eq("id", str(schedule_id)).execute()

        # Fetch updated schedule with slots (UPDATE + nested select not supported together)
        fetch_resp = (
            db.table("schedules")
            .select(_SCHEDULE_WITH_SLOTS_SELECT)
            .eq("id", str(schedule_id))
            .limit(1)
            .execute()
        )

        updated_rows = fetch_resp.data or []
        if not updated_rows:
            raise HTTPException(status_code=404, detail="Schedule not found after update")

        schedule = updated_rows[0]

        # Enrich slots with doctor names
        if schedule.get("schedule_slots"):
            schedule["schedule_slots"] = _enrich_slots(db, schedule["schedule_slots"])

        logger.info(f"Published schedule {schedule_id} by manager {current_user['user_id']}")
        return schedule

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error publishing schedule {schedule_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to publish schedule",
        )


@router.patch("/{schedule_id}/required-track")
async def set_required_track(
    schedule_id: UUID,
    request: Request,
    body: dict,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Set (or clear) the track certification required for all slots in this schedule.

    - **required_track_id**: Track UUID, or null to remove the requirement.

    Once set, any doctor added to a slot in this schedule will be validated
    against that track's required_score via the Credentialing Engine.
    """
    _validate_mutation_source(request)

    if current_user.get("role") != "manager":
        raise HTTPException(status_code=403, detail="Only managers can configure credentialing")

    schedule_resp = (
        db.table("schedules").select("hospital_id").eq("id", str(schedule_id)).single().execute()
    )

    if not schedule_resp.data:
        raise HTTPException(status_code=404, detail="Schedule not found")

    if schedule_resp.data["hospital_id"] != current_user["hospital_id"]:
        raise HTTPException(status_code=403, detail="Access denied")

    track_id = body.get("required_track_id")

    # Validate the track exists and belongs to this hospital (if provided)
    if track_id:
        track_resp = (
            db.table("tracks")
            .select("id, title")
            .eq("id", track_id)
            .eq("hospital_id", current_user["hospital_id"])
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not track_resp.data:
            raise HTTPException(status_code=404, detail="Track not found in your hospital")

    try:
        db.table("schedules").update(
            {
                "required_track_id": track_id,
            }
        ).eq("id", str(schedule_id)).execute()

        action = f"set to track {track_id}" if track_id else "cleared"
        logger.info(f"Schedule {schedule_id} credentialing requirement {action}")
        return {"schedule_id": str(schedule_id), "required_track_id": track_id}

    except Exception as e:
        logger.error(f"Error setting required track: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update credentialing requirement",
        )


@router.get("/my-shifts", response_model=List[ScheduleSlotResponse])
async def get_my_shifts(
    start: Optional[str] = Query(default=None, description="YYYY-MM-DD, inclusive"),
    end: Optional[str] = Query(default=None, description="YYYY-MM-DD, inclusive"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get shifts for the current doctor.

    Without a range this returns the current week, which is what the agenda used
    to show. Doctors scheduled only in a later week saw an empty screen, so the
    caller can now ask for an explicit window.
    """
    # Doctor only
    if current_user.get("role") != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can view their shifts")

    range_start, range_end = _parse_slot_range(start, end)

    try:
        # Get all slots for this doctor in the window
        response = (
            db.table("schedule_slots")
            .select("*, schedules!inner(week_start, status)")
            .eq("doctor_id", current_user["user_id"])
            .gte("slot_date", range_start.isoformat())
            .lte("slot_date", range_end.isoformat())
            # `!inner` is required: filtering an embedded resource without it
            # narrows the embed, not the parent row, and drafts leak through.
            .eq("schedules.status", "published")
            .order("slot_date", desc=False)
            .limit(_MAX_SLOTS_PER_QUERY)
            .execute()
        )

        if response.data:
            # Enrich with doctor name
            response.data = _enrich_slots(db, response.data)

            logger.info(
                f"Retrieved {len(response.data)} shifts for doctor {current_user['user_id']}"
            )
            return response.data
        else:
            return []

    except Exception as e:
        logger.error(f"Error retrieving doctor shifts: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve shifts",
        )


@router.get("/my-next-shift", response_model=NextShiftResponse)
async def get_my_next_shift(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """Return the next eligible published shift for the authenticated doctor."""
    if current_user.get("role") != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can view their next shift")

    try:
        return {"slot": _get_next_shift_slot(db=db, current_user=current_user)}
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Error retrieving doctor's next shift",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve next shift",
        )


@router.get("/month", response_model=List[ScheduleSlotResponse])
async def get_month_schedule(
    year: int = Query(ge=2000, le=2100),
    month: int = Query(ge=1, le=12),
    scope: str = Query(default="mine", pattern="^(mine|team)$"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Published slots for one calendar month, for the doctor's own agenda or for
    the teams they belong to.

    `scope=team` is deliberately narrower than the RLS policy, which allows any
    user to read every slot in their hospital: a doctor should see who is on
    call beside them, not the roster of sectors they do not work in.
    """
    hospital_id = current_user["hospital_id"]
    first_day = date(year, month, 1)
    last_day = date(year, month, monthrange(year, month)[1])

    query = (
        db.table("schedule_slots")
        .select("*, schedules!inner(hospital_id, status)")
        .eq("schedules.hospital_id", hospital_id)
        .eq("schedules.status", "published")
        .gte("slot_date", first_day.isoformat())
        .lte("slot_date", last_day.isoformat())
    )

    if scope == "mine":
        query = query.eq("doctor_id", current_user["user_id"])
    elif current_user.get("role") != "manager":
        team_ids = _get_active_team_ids(db, hospital_id, str(current_user["user_id"]))
        if not team_ids:
            return []
        query = query.in_("team_id", team_ids)

    try:
        response = query.order("slot_date", desc=False).limit(_MAX_SLOTS_PER_QUERY).execute()
    except Exception as exc:
        logger.error(
            "Error retrieving month schedule",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve schedule",
        )

    # Within a day the slots follow the hospital's configured shift order (the
    # same position the manager sets in "Configurar turnos"), not insert order.
    shift_order = ShiftService(db=db).get_shift_order(hospital_id=hospital_id)
    return sorted(
        _enrich_slots(db, response.data or []),
        key=lambda slot: (
            slot["slot_date"],
            shift_order.get(slot.get("shift_type"), len(shift_order)),
            str(slot.get("doctor_email") or "").lower(),
        ),
    )


def _get_active_team_ids(db: Client, hospital_id: str, doctor_id: str) -> list[str]:
    """Teams the doctor currently belongs to, used to scope the team calendar."""
    response = (
        db.table("doctor_team_assignments")
        .select("team_id")
        .eq("hospital_id", hospital_id)
        .eq("doctor_id", doctor_id)
        .is_("ended_at", "null")
        .execute()
    )
    return sorted({row["team_id"] for row in (response.data or []) if row.get("team_id")})


# ── Assinatura de calendário externo ──────────────────────────────────────────
# A leitura do feed é pública e vive em api/routes/calendar.py. A gestão do token
# fica aqui, atrás da sessão — por isso os caminhos não compartilham prefixo.


def _require_doctor(current_user: dict) -> None:
    if current_user.get("role") != "doctor":
        raise HTTPException(
            status_code=403, detail="Only doctors can manage a calendar subscription"
        )


@router.get("/calendar-token", response_model=CalendarTokenStatusResponse)
async def get_calendar_token_status(current_user: dict = Depends(get_current_user)):
    """Informa se há assinatura ativa. Nunca devolve o token — ele não é recuperável."""
    _require_doctor(current_user)
    record = CalendarFeedService().get_token_status(
        hospital_id=current_user["hospital_id"], doctor_id=current_user["user_id"]
    )
    if not record:
        return {"is_active": False}
    return {
        "is_active": True,
        "created_at": record.get("created_at"),
        "last_used_at": record.get("last_used_at"),
    }


@router.post(
    "/calendar-token",
    response_model=CalendarTokenIssuedResponse,
    status_code=status.HTTP_201_CREATED,
)
async def issue_calendar_token(
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Emite a URL de assinatura, revogando a anterior.

    O token em claro aparece nesta resposta e em nenhum outro lugar: o banco só
    guarda o hash. Reemitir invalida o link antigo.
    """
    _validate_mutation_source(request)
    _require_doctor(current_user)

    token = CalendarFeedService().issue_token(
        hospital_id=current_user["hospital_id"], doctor_id=current_user["user_id"]
    )
    logger.info(
        "Calendar feed token issued",
        extra={"user_id": current_user["user_id"]},
    )
    return {"feed_path": f"/api/calendar/{token}.ics"}


@router.delete("/calendar-token", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_calendar_token(
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Revoga a assinatura ativa. Idempotente."""
    _validate_mutation_source(request)
    _require_doctor(current_user)

    CalendarFeedService().revoke_token(
        hospital_id=current_user["hospital_id"], doctor_id=current_user["user_id"]
    )
    logger.info(
        "Calendar feed token revoked",
        extra={"user_id": current_user["user_id"]},
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
