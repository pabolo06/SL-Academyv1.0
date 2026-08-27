"""
SL Academy Platform - Shift Swap Service
Business logic, hard-rule validation, and Elite auto-approval scoring.
"""

import logging
from datetime import date, timedelta
from typing import List, Tuple

from supabase import Client

from models.shift_swap import SwapConstraintWarning, SwapValidationResult
from services.shift_service import ShiftService

logger = logging.getLogger(__name__)

# Shift windows for the 11h rest calculation are no longer a module constant:
# each hospital configures its own hours in `hospital_shifts`, and this rule used
# to validate against times that did not match the ones shown in the grid.
# ShiftService.get_shift_windows returns {key: (start_minutes, end_minutes)},
# in minutes so a shift can start at 06:30.
_MINUTES_PER_DAY = 24 * 60
_MIN_REST_MINUTES = 11 * 60

# Max shifts per week before workload warning (configurable here)
_MAX_WEEKLY_SHIFTS = 5


def _get_hospital_schedule_ids(db: Client, hospital_id: str) -> list[str]:
    """
    Returns all schedule IDs belonging to a hospital.
    Used to replace PostgREST inner-join filtering, which is inconsistent
    across supabase-py versions.
    """
    try:
        resp = db.table("schedules").select("id").eq("hospital_id", hospital_id).execute()
        return [row["id"] for row in (resp.data or [])]
    except Exception as e:
        logger.error(f"_get_hospital_schedule_ids error: {e}")
        raise


def get_available_doctors(
    db: Client,
    slot_date: date,
    hospital_id: str,
    exclude_doctor_id: str,
) -> List[dict]:
    """
    Returns doctors in the hospital who have no slot on slot_date.
    Excludes the requesting doctor.
    """
    try:
        schedule_ids = _get_hospital_schedule_ids(db, hospital_id)
        if not schedule_ids:
            busy_ids = set()
        else:
            busy_resp = (
                db.table("schedule_slots")
                .select("doctor_id")
                .eq("slot_date", slot_date.isoformat())
                .in_("schedule_id", schedule_ids)
                .execute()
            )
            busy_ids = {row["doctor_id"] for row in (busy_resp.data or [])}

        busy_ids.add(exclude_doctor_id)

        doctors_resp = (
            db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .execute()
        )
        available = [d for d in (doctors_resp.data or []) if d["id"] not in busy_ids]
        return available

    except Exception as e:
        logger.error(f"get_available_doctors error: {e}")
        return []


# ── Hard Rules Validation ─────────────────────────────────────────────────────


def validate_swap_constraints(
    db: Client,
    requester_id: str,
    target_id: str,
    slot_id: str,
    hospital_id: str,
) -> SwapValidationResult:
    """
    Validates all deterministic hard rules before allowing a swap.
    Returns (is_valid, warnings) where is_valid=False blocks the swap entirely.

    Rules:
      1. Schedule conflict — target already has a slot on the same day
      2. 11h minimum rest — consecutive shifts must be separated by >= 11h
      3. Weekly workload — neither doctor exceeds _MAX_WEEKLY_SHIFTS in same week
      4. Role/specialty match — both doctors must be doctors (role guard)
    """
    warnings: list[SwapConstraintWarning] = []
    is_valid = True

    logger.info(
        f"validate_swap_constraints start: requester={requester_id}, "
        f"target={target_id}, slot={slot_id}, hospital={hospital_id}"
    )

    # ── Fetch hospital schedule IDs (shared across rules) ─────────────────────
    try:
        schedule_ids = _get_hospital_schedule_ids(db, hospital_id)
        logger.info(f"validate_swap_constraints: schedule_ids count={len(schedule_ids)}")
    except Exception:
        logger.error("validate_swap_constraints: failed to fetch schedule_ids", exc_info=True)
        warnings.append(
            SwapConstraintWarning(
                code="VALIDATION_ERROR",
                message="Não foi possível validar restrições de escala no momento.",
                severity="error",
            )
        )
        return SwapValidationResult(is_valid=False, warnings=warnings)

    # ── Fetch the slot being swapped ──────────────────────────────────────────
    slot = None
    slot_date = None
    slot_shift = ""
    try:
        slot_resp = (
            db.table("schedule_slots")
            .select("id, doctor_id, slot_date, shift")
            .eq("id", slot_id)
            .limit(1)
            .execute()
        )
        logger.info(f"validate_swap_constraints: slot query rows={len(slot_resp.data or [])}")
        if not slot_resp.data:
            logger.warning(f"validate_swap_constraints: SLOT_NOT_FOUND slot={slot_id}")
            warnings.append(
                SwapConstraintWarning(
                    code="SLOT_NOT_FOUND",
                    message="Slot de plantão não encontrado.",
                    severity="error",
                )
            )
            return SwapValidationResult(is_valid=False, warnings=warnings)
        slot = slot_resp.data[0]
        # Accept both "YYYY-MM-DD" and "YYYY-MM-DDTHH:MM:SS..." formats
        raw_date = (slot.get("slot_date") or "")[:10]
        slot_date = date.fromisoformat(raw_date)
        slot_shift = (slot.get("shift") or "").lower()
    except Exception:
        logger.error("validate_swap_constraints: failed to fetch/parse slot", exc_info=True)
        warnings.append(
            SwapConstraintWarning(
                code="SLOT_NOT_FOUND",
                message="Slot de plantão não encontrado.",
                severity="error",
            )
        )
        return SwapValidationResult(is_valid=False, warnings=warnings)

    # ── Rule 1: Target conflict check ─────────────────────────────────────────
    try:
        if schedule_ids:
            conflict_resp = (
                db.table("schedule_slots")
                .select("id")
                .eq("doctor_id", target_id)
                .eq("slot_date", slot_date.isoformat())
                .in_("schedule_id", schedule_ids)
                .execute()
            )
            if conflict_resp.data:
                warnings.append(
                    SwapConstraintWarning(
                        code="TARGET_CONFLICT",
                        message=f"Médico alvo já possui plantão em {slot_date.isoformat()}.",
                        severity="error",
                    )
                )
                is_valid = False
    except Exception:
        logger.warning("validate_swap_constraints: Rule 1 (conflict) check failed", exc_info=True)
        warnings.append(
            SwapConstraintWarning(
                code="VALIDATION_ERROR",
                message="Não foi possível validar conflito de agenda.",
                severity="error",
            )
        )
        is_valid = False

    # ── Rule 2: 11h minimum rest ──────────────────────────────────────────────
    try:
        _check_11h_rest(
            db=db,
            doctor_id=target_id,
            swap_date=slot_date,
            swap_shift=slot_shift,
            schedule_ids=schedule_ids,
            warnings=warnings,
            shift_windows=ShiftService(db=db).get_shift_windows(
                hospital_id=hospital_id
            ),
        )
        for w in warnings:
            if w.code == "REST_VIOLATION" and w.severity == "error":
                is_valid = False
    except Exception:
        logger.warning("validate_swap_constraints: Rule 2 (rest) check failed", exc_info=True)
        warnings.append(
            SwapConstraintWarning(
                code="VALIDATION_ERROR",
                message="Não foi possível validar intervalo mínimo entre plantões.",
                severity="error",
            )
        )
        is_valid = False

    # ── Rule 3: Weekly workload ───────────────────────────────────────────────
    try:
        week_start = slot_date - timedelta(days=slot_date.weekday())
        week_end = week_start + timedelta(days=6)
        if schedule_ids:
            for doctor_id, label in [
                (requester_id, "solicitante"),
                (target_id, "alvo"),
            ]:
                week_resp = (
                    db.table("schedule_slots")
                    .select("id")
                    .eq("doctor_id", doctor_id)
                    .gte("slot_date", week_start.isoformat())
                    .lte("slot_date", week_end.isoformat())
                    .in_("schedule_id", schedule_ids)
                    .execute()
                )
                count = len(week_resp.data or [])
                if count >= _MAX_WEEKLY_SHIFTS:
                    warnings.append(
                        SwapConstraintWarning(
                            code="WORKLOAD_EXCEEDED",
                            message=(
                                f"Médico {label} já possui {count} plantões na semana "
                                f"({week_start} – {week_end}). Limite: {_MAX_WEEKLY_SHIFTS}."
                            ),
                            severity="warning",
                        )
                    )
    except Exception:
        logger.warning("validate_swap_constraints: Rule 3 (workload) check failed", exc_info=True)
        warnings.append(
            SwapConstraintWarning(
                code="VALIDATION_ERROR",
                message="Não foi possível validar carga semanal de plantões.",
                severity="error",
            )
        )
        is_valid = False

    # ── Rule 4: Role/specialty match ──────────────────────────────────────────
    try:
        profiles_resp = (
            db.table("profiles")
            .select("id, role")
            .in_("id", [requester_id, target_id])
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        profiles = {p["id"]: p for p in (profiles_resp.data or [])}
        req_profile = profiles.get(requester_id)
        tgt_profile = profiles.get(target_id)

        logger.info(f"validate_swap_constraints: profiles found={list(profiles.keys())}")

        if req_profile is None or tgt_profile is None:
            missing = [
                uid
                for uid, p in [(requester_id, req_profile), (target_id, tgt_profile)]
                if p is None
            ]
            logger.warning(f"validate_swap_constraints: profiles not found for {missing}")
            warnings.append(
                SwapConstraintWarning(
                    code="PROFILE_LOOKUP_FAILED",
                    message="Não foi possível validar os perfis médicos envolvidos.",
                    severity="error",
                )
            )
            is_valid = False
        else:
            if req_profile.get("role") != "doctor" or tgt_profile.get("role") != "doctor":
                warnings.append(
                    SwapConstraintWarning(
                        code="ROLE_MISMATCH",
                        message="Ambos os profissionais devem ser médicos para realizar a troca.",
                        severity="error",
                    )
                )
                is_valid = False
    except Exception:
        logger.warning("validate_swap_constraints: Rule 4 (roles) check failed", exc_info=True)
        warnings.append(
            SwapConstraintWarning(
                code="VALIDATION_ERROR",
                message="Não foi possível validar perfis médicos.",
                severity="error",
            )
        )
        is_valid = False

    logger.info(
        f"validate_swap_constraints done: is_valid={is_valid}, "
        f"warnings={[w.code for w in warnings]}"
    )
    return SwapValidationResult(is_valid=is_valid, warnings=warnings)


def _format_gap(gap_minutes: int) -> str:
    """Render a gap as '9h' or '9h30' — custom shifts no longer land on the hour."""
    hours, minutes = divmod(gap_minutes, 60)
    return f"{hours}h{minutes:02d}" if minutes else f"{hours}h"


def _check_11h_rest(
    db: Client,
    doctor_id: str,
    swap_date: date,
    swap_shift: str,
    schedule_ids: list[str],
    warnings: list[SwapConstraintWarning],
    shift_windows: dict[str, Tuple[int, int]],
) -> None:
    """
    Checks whether inserting swap_shift on swap_date violates the 11h rest rule.
    Looks at adjacent days (day before and day after).
    Emits UNKNOWN_SHIFT warning and skips check if shift label is not recognised.

    `shift_windows` maps a shift key to (start_minutes, end_minutes) as configured
    for the hospital, so the rule validates against the hours the manager actually
    set rather than a hardcoded table.
    """
    if swap_shift not in shift_windows:
        warnings.append(
            SwapConstraintWarning(
                code="UNKNOWN_SHIFT",
                message=(
                    f"Turno '{swap_shift}' não reconhecido — verificação de descanso ignorada. "
                    f"Turnos válidos: {', '.join(sorted(shift_windows))}."
                ),
                severity="warning",
            )
        )
        return

    swap_start, swap_end = shift_windows[swap_shift]

    if not schedule_ids:
        return

    adjacent_dates = [swap_date - timedelta(days=1), swap_date + timedelta(days=1)]
    adj_resp = (
        db.table("schedule_slots")
        .select("slot_date, shift")
        .eq("doctor_id", doctor_id)
        .in_("slot_date", [d.isoformat() for d in adjacent_dates])
        .in_("schedule_id", schedule_ids)
        .execute()
    )

    for row in adj_resp.data or []:
        adj_shift = (row.get("shift") or "").lower()
        if adj_shift not in shift_windows:
            # Cannot compute gap for unrecognised adjacent shift — skip silently
            continue

        adj_start, adj_end = shift_windows[adj_shift]
        adj_date = date.fromisoformat(row["slot_date"])

        # Simplified gap calculation in minutes between two shifts
        if adj_date < swap_date:
            # Adjacent slot is the day BEFORE — gap = swap_start − adj_end (overnight)
            adj_end_abs = adj_end if adj_end > adj_start else adj_end + _MINUTES_PER_DAY
            gap_minutes = (swap_start + _MINUTES_PER_DAY - adj_end_abs) % _MINUTES_PER_DAY
        else:
            # Adjacent slot is the day AFTER — gap = adj_start − swap_end
            swap_end_abs = swap_end if swap_end > swap_start else swap_end + _MINUTES_PER_DAY
            gap_minutes = (adj_start + _MINUTES_PER_DAY - swap_end_abs) % _MINUTES_PER_DAY

        if gap_minutes < _MIN_REST_MINUTES:
            warnings.append(
                SwapConstraintWarning(
                    code="REST_VIOLATION",
                    message=(
                        f"Intervalo de apenas {_format_gap(gap_minutes)} entre plantões "
                        f"(mínimo exigido: 11h). "
                        f"Conflito com plantão em {adj_date.isoformat()} ({adj_shift})."
                    ),
                    severity="error",
                )
            )


# ── Elite Auto-Approval Scoring ───────────────────────────────────────────────


def check_elite_status(
    db: Client,
    doctor_id: str,
    hospital_id: str,
) -> Tuple[bool, float, float]:
    """
    Checks if a doctor qualifies for Elite auto-approval.

    Elite criteria (both must be true):
      - avg_score >= 70  (average post-test score)
      - completion_pct >= 80%  (% of hospital lessons with a passing post-test attempt)

    Returns: (is_elite, avg_score, completion_pct)
    """
    try:
        from core.config import settings

        # ── Avg post-test score ────────────────────────────────────────────────
        # test_attempts uses profile_id (not user_id) — confirmed in 001_init_schema.sql
        attempts_resp = (
            db.table("test_attempts")
            .select("score")
            .eq("profile_id", doctor_id)
            .eq("type", "post")
            .not_.is_("score", "null")
            .execute()
        )
        scores = [
            row["score"] for row in (attempts_resp.data or []) if row.get("score") is not None
        ]
        avg_score = sum(scores) / len(scores) if scores else 0.0

        # ── Completion: lessons with a passing post-test attempt ───────────────
        # Two-step query (track_ids first) avoids the inconsistent PostgREST
        # inner-join filter that may silently skip the hospital_id constraint.
        tracks_resp = (
            db.table("tracks")
            .select("id")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        track_ids = [t["id"] for t in (tracks_resp.data or [])]
        if track_ids:
            lessons_resp = (
                db.table("lessons")
                .select("id")
                .in_("track_id", track_ids)
                .is_("deleted_at", "null")
                .execute()
            )
            total_lessons = len(lessons_resp.data or [])
        else:
            total_lessons = 0

        # Doctor's passing post-test attempts (distinct lesson_id)
        if total_lessons > 0:
            passing_resp = (
                db.table("test_attempts")
                .select("lesson_id")
                .eq("profile_id", doctor_id)
                .eq("type", "post")
                .gte("score", settings.scoring_pass_threshold)
                .execute()
            )
            passed_lesson_ids = {row["lesson_id"] for row in (passing_resp.data or [])}
            completion_pct = len(passed_lesson_ids) / total_lessons * 100
        else:
            completion_pct = 0.0

        is_elite = avg_score >= 70.0 and completion_pct >= 100.0

        logger.info(
            f"Elite check doctor={doctor_id}: avg_score={avg_score:.1f}, "
            f"completion={completion_pct:.1f}%, is_elite={is_elite}"
        )
        return (is_elite, round(avg_score, 2), round(completion_pct, 2))

    except Exception:
        logger.error(f"check_elite_status error for doctor {doctor_id}", exc_info=True)
        return (False, 0.0, 0.0)
