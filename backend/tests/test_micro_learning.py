"""Micro-learning recertification: per-track criterion, resolution and schedule."""

import asyncio
import os
import sys
from datetime import date, timedelta
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-48-characters-long-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from services import micro_learning_service as module  # noqa: E402
from services.micro_learning_service import MicroLearningService  # noqa: E402

HOSPITAL = "h-1"
DOC = "doc-1"
OLD = (date.today() - timedelta(days=400)).isoformat() + "T10:00:00+00:00"
RECENT = (date.today() - timedelta(days=10)).isoformat() + "T10:00:00+00:00"


class _Query:
    """Minimal PostgREST-like builder over in-memory tables."""

    def __init__(self, db, table):
        self.db, self.table, self.filters, self.op, self.payload = db, table, [], "select", None

    def select(self, *_a, **_k):
        return self

    def eq(self, field, value):
        self.filters.append(lambda r: str(r.get(field)) == str(value))
        return self

    def is_(self, field, value):
        self.filters.append(lambda r: r.get(field) is None)
        return self

    def in_(self, field, values):
        allowed = {str(v) for v in values}
        self.filters.append(lambda r: str(r.get(field)) in allowed)
        return self

    def gte(self, field, value):
        self.filters.append(lambda r: r.get(field) is not None and r[field] >= value)
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, *_a, **_k):
        return self

    def range(self, start, end):
        self.window = (start, end + 1)
        return self

    def update(self, payload):
        self.op, self.payload = "update", payload
        return self

    def insert(self, rows):
        self.op, self.payload = "insert", rows
        return self

    def execute(self):
        rows = self.db.tables.setdefault(self.table, [])
        if self.op == "insert":
            rows.extend(dict(r, id=f"new-{len(rows)}") for r in self.payload)
            return MagicMock(data=self.payload)
        matched = [r for r in rows if all(f(r) for f in self.filters)]
        if self.op == "update":
            for r in matched:
                r.update(self.payload)
            return MagicMock(data=matched)
        start, stop = getattr(self, "window", (0, len(matched)))
        return MagicMock(data=matched[start:stop])


class _DB:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name):
        return _Query(self, name)


def _db(attempts, tasks=None):
    return _DB(
        {
            "profiles": [
                {"id": DOC, "hospital_id": HOSPITAL, "role": "doctor", "deleted_at": None}
            ],
            "tracks": [
                {"id": "t-old", "hospital_id": HOSPITAL, "deleted_at": None},
                {"id": "t-fresh", "hospital_id": HOSPITAL, "deleted_at": None},
            ],
            "lessons": [
                {"id": "l-old", "track_id": "t-old", "deleted_at": None},
                {"id": "l-fresh", "track_id": "t-fresh", "deleted_at": None},
            ],
            "test_attempts": attempts,
            "micro_learning_tasks": tasks or [],
        }
    )


def _attempt(lesson, created_at, score=90):
    return {
        "profile_id": DOC,
        "lesson_id": lesson,
        "type": "post",
        "score": score,
        "created_at": created_at,
    }


def _scan(db):
    with patch.object(module.Database, "get_client", return_value=db):
        return asyncio.run(MicroLearningService().generate_tasks(HOSPITAL))


def test_only_the_track_with_an_old_pass_gets_a_task():
    """Old criterion bug: one stale pass flagged every track of the hospital."""
    db = _db([_attempt("l-old", OLD), _attempt("l-fresh", RECENT)])

    result = _scan(db)

    tasks = db.tables["micro_learning_tasks"]
    assert result["tasks_created"] == 1
    assert [(t["track_id"], t["status"]) for t in tasks] == [("t-old", "pending")]


def test_failed_attempts_and_tracks_never_passed_do_not_create_tasks():
    db = _db([_attempt("l-old", OLD, score=40)])

    assert _scan(db)["tasks_created"] == 0


def test_running_twice_does_not_duplicate_pending_tasks():
    db = _db([_attempt("l-old", OLD)])

    _scan(db)
    second = _scan(db)

    assert second["tasks_created"] == 0
    assert len(db.tables["micro_learning_tasks"]) == 1


def test_recertifying_resolves_the_pending_task():
    task = {
        "id": "task-1",
        "hospital_id": HOSPITAL,
        "doctor_id": DOC,
        "track_id": "t-old",
        "status": "pending",
    }
    db = _db([_attempt("l-old", OLD), _attempt("l-old", RECENT)], tasks=[task])

    result = _scan(db)

    assert result["tasks_resolved"] == 1
    assert task["status"] == "passed"


def test_doctor_listing_hides_tasks_already_recertified():
    task = {
        "id": "task-1",
        "hospital_id": HOSPITAL,
        "doctor_id": DOC,
        "track_id": "t-old",
        "status": "pending",
    }
    db = _db([_attempt("l-old", RECENT)], tasks=[task])

    with patch.object(module.Database, "get_client", return_value=db):
        tasks = MicroLearningService().pending_tasks_for_doctor(HOSPITAL, DOC)

    assert tasks == []
    assert task["status"] == "passed"


def test_weekly_task_keeps_going_when_one_hospital_fails():
    from tasks import micro_learning_tasks as weekly

    db = _DB({"hospitals": [{"id": "h-a", "deleted_at": None}, {"id": "h-b", "deleted_at": None}]})
    calls = []

    async def fake_generate(hospital_id):
        calls.append(hospital_id)
        if hospital_id == "h-a":
            raise RuntimeError("boom")
        return {"tasks_created": 2, "tasks_resolved": 1, "doctors_checked": 3}

    with patch.object(weekly.Database, "get_client", return_value=db):
        with patch.object(
            weekly.micro_learning_service, "generate_tasks", side_effect=fake_generate
        ):
            totals = weekly.scan_all_hospitals.run()

    assert calls == ["h-a", "h-b"]
    assert totals == {"hospitals": 2, "failed": 1, "tasks_created": 2, "tasks_resolved": 1}


def test_weekly_scan_is_scheduled_on_friday_night_brasilia():
    from core.celery_app import celery_app

    entry = celery_app.conf.beat_schedule["micro-learning-weekly-scan"]
    assert entry["task"] == "tasks.micro_learning_tasks.scan_all_hospitals"
    schedule = entry["schedule"]
    assert (schedule.hour, schedule.minute, schedule.day_of_week) == ({2}, {0}, {6})
