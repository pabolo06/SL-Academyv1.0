"""
SL Academy Platform — Micro-Learning Service

Identifies doctors whose POP certifications are stale (>180 days since
passing the post-test of a track) and generates pending micro_learning_tasks
for recertification. A pending task is resolved as "passed" once the doctor
passes that track's post-test again.

READ-ONLY on test_attempts, lessons and tracks — writes only to
micro_learning_tasks.
"""

from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Any, Callable

from core.database import Database

logger = logging.getLogger(__name__)

_RECERT_DAYS = 180  # certification validity window
_PASSING_SCORE = 70
_TASK_DUE_DAYS = 30
_PAGE_SIZE = 1000  # PostgREST caps each response; read in pages
_IN_CHUNK = 80  # ids per in_() filter, keeping the request URL short


def _chunks(values: list[str]) -> list[list[str]]:
    chunks = []
    for start in range(0, len(values), _IN_CHUNK):
        stop = start + _IN_CHUNK
        chunks.append(values[start:stop])
    return chunks


def _fetch_all(build_query: Callable[[], Any]) -> list[dict]:
    """Read every row of a query, page by page."""
    rows: list[dict] = []
    offset = 0
    while True:
        page = build_query().range(offset, offset + _PAGE_SIZE - 1).execute().data or []
        rows.extend(page)
        if len(page) < _PAGE_SIZE:
            return rows
        offset += _PAGE_SIZE


class MicroLearningService:
    """
    Detects expired POP certifications and creates micro-learning
    recertification tasks.
    """

    async def generate_tasks(self, hospital_id: str) -> dict:
        """
        Scan all doctors in a hospital for expired certifications, insert
        pending micro_learning_tasks where needed and resolve the ones whose
        doctor has recertified.

        Returns:
            {"tasks_created": int, "tasks_resolved": int, "doctors_checked": int}
        """
        db = Database.get_client()
        doctors = _fetch_all(
            lambda: db.table("profiles")
            .select("id")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .order("id")
        )
        result = self._reconcile(
            db, hospital_id, [str(doctor["id"]) for doctor in doctors], create=True
        )
        logger.info(
            "Micro-learning scan complete",
            extra={"hospital_id": hospital_id, "doctors_checked": len(doctors), **result},
        )
        return {"doctors_checked": len(doctors), **result}

    def pending_tasks_for_doctor(self, hospital_id: str, doctor_id: str) -> list[dict]:
        """Pending recertification tasks of one doctor, with the track title.

        Recertifications done since the last weekly scan are resolved first, so
        a doctor never sees a task for a post-test they already passed again.
        """
        db = Database.get_client()
        self._reconcile(db, hospital_id, [doctor_id], create=False)
        return (
            db.table("micro_learning_tasks")
            .select("id, track_id, status, due_date, created_at, tracks(title)")
            .eq("hospital_id", hospital_id)
            .eq("doctor_id", doctor_id)
            .eq("status", "pending")
            .order("due_date")
            .limit(50)
            .execute()
        ).data or []

    def _reconcile(self, db: Any, hospital_id: str, doctor_ids: list[str], *, create: bool) -> dict:
        """Create tasks for expired certifications and resolve recertified ones."""
        if not doctor_ids:
            return {"tasks_created": 0, "tasks_resolved": 0}

        cutoff = (date.today() - timedelta(days=_RECERT_DAYS)).isoformat()
        tracks = _fetch_all(
            lambda: db.table("tracks")
            .select("id")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .order("id")
        )
        track_ids = [str(track["id"]) for track in tracks]
        if not track_ids:
            return {"tasks_created": 0, "tasks_resolved": 0}

        lessons = [
            lesson
            for ids in _chunks(track_ids)
            for lesson in _fetch_all(
                lambda ids=ids: db.table("lessons")
                .select("id, track_id")
                .in_("track_id", ids)
                .is_("deleted_at", "null")
                .order("id")
            )
        ]
        track_by_lesson = {str(lesson["id"]): str(lesson["track_id"]) for lesson in lessons}
        if not track_by_lesson:
            return {"tasks_created": 0, "tasks_resolved": 0}

        attempts = [
            attempt
            for doctors in _chunks(doctor_ids)
            for lesson_ids in _chunks(list(track_by_lesson))
            for attempt in _fetch_all(
                lambda doctors=doctors, lesson_ids=lesson_ids: db.table("test_attempts")
                .select("profile_id, lesson_id, created_at")
                .in_("profile_id", doctors)
                .in_("lesson_id", lesson_ids)
                .eq("type", "post")
                .gte("score", _PASSING_SCORE)
                .order("id")
            )
        ]
        # Latest passing post-test per (doctor, track) — the criterion is per
        # track, so an old pass in one track never flags every other track.
        last_pass: dict[tuple[str, str], str] = {}
        for attempt in attempts:
            track_id = track_by_lesson.get(str(attempt.get("lesson_id")))
            if not track_id or not attempt.get("created_at"):
                continue
            key = (str(attempt["profile_id"]), track_id)
            passed_on = str(attempt["created_at"])[:10]
            if passed_on > last_pass.get(key, ""):
                last_pass[key] = passed_on

        pending = [
            task
            for doctors in _chunks(doctor_ids)
            for task in _fetch_all(
                lambda doctors=doctors: db.table("micro_learning_tasks")
                .select("id, doctor_id, track_id")
                .eq("hospital_id", hospital_id)
                .in_("doctor_id", doctors)
                .eq("status", "pending")
                .order("id")
            )
        ]
        pending_by_key = {(str(t["doctor_id"]), str(t["track_id"])): t for t in pending}

        resolved = 0
        for key, task in pending_by_key.items():
            if last_pass.get(key, "") > cutoff:
                db.table("micro_learning_tasks").update({"status": "passed"}).eq(
                    "id", task["id"]
                ).eq("status", "pending").execute()
                resolved += 1

        created = 0
        if create:
            due = (date.today() + timedelta(days=_TASK_DUE_DAYS)).isoformat()
            new_rows = [
                {
                    "hospital_id": hospital_id,
                    "doctor_id": doctor_id,
                    "track_id": track_id,
                    "status": "pending",
                    "due_date": due,
                }
                for (doctor_id, track_id), passed_on in sorted(last_pass.items())
                if passed_on <= cutoff and (doctor_id, track_id) not in pending_by_key
            ]
            for start in range(0, len(new_rows), _PAGE_SIZE):
                stop = start + _PAGE_SIZE
                db.table("micro_learning_tasks").insert(new_rows[start:stop]).execute()
            created = len(new_rows)

        return {"tasks_created": created, "tasks_resolved": resolved}


# ── Module-level singleton ─────────────────────────────────────────────────────
micro_learning_service = MicroLearningService()
