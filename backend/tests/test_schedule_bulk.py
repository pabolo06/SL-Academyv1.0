"""Contracts for monthly schedule bulk operations."""

import asyncio
import os
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-48-characters-long-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

from api.routes import schedule as schedule_routes  # noqa: E402
from models.schedule import (  # noqa: E402
    ScheduleCopyRequest,
    ScheduleSlotBulkCreate,
    ScheduleSlotCreate,
)


MANAGER = {
    "user_id": "30000000-0000-0000-0000-000000000001",
    "role": "manager",
    "hospital_id": "00000000-0000-0000-0000-000000000001",
}
DOCTOR_ID = "20000000-0000-0000-0000-000000000001"
TEAM_ID = "10000000-0000-0000-0000-000000000001"


def _slot(slot_date: date, shift: str = "morning") -> ScheduleSlotCreate:
    return ScheduleSlotCreate(
        doctor_id=DOCTOR_ID,
        team_id=TEAM_ID,
        slot_date=slot_date,
        shift_type=shift,
    )


def test_bulk_model_limits_payload_to_400_slots() -> None:
    with pytest.raises(ValueError):
        ScheduleSlotBulkCreate(slots=[_slot(date(2026, 1, 1))] * 401)


class _BulkDatabase:
    def __init__(self, rows_by_table: dict[str, list[dict]], rpc_result: dict) -> None:
        self.rows_by_table = rows_by_table
        self.rpc_result = rpc_result
        self.table_calls: list[str] = []
        self.rpc_calls: list[tuple[str, dict]] = []

    def table(self, name: str):
        self.table_calls.append(name)
        return _Query(self.rows_by_table.get(name, []))

    def rpc(self, name: str, params: dict):
        self.rpc_calls.append((name, params))
        return _Query(self.rpc_result)


def test_bulk_validates_sets_once_and_writes_with_one_atomic_rpc() -> None:
    slots = [
        _slot(date(2026, 2, 2)),
        _slot(date(2026, 2, 3), "night"),
        _slot(date(2026, 2, 9)),
    ]
    db = _BulkDatabase(
        {
            "schedules": [],
            "hospital_teams": [{"id": TEAM_ID}],
            "hospital_shifts": [{"key": "morning"}, {"key": "night"}],
            "profiles": [{"id": DOCTOR_ID}],
        },
        {"created": [], "skipped": 1, "skipped_published_weeks": []},
    )

    with patch.object(schedule_routes, "get_admin_db", return_value=db):
        result = schedule_routes._create_slots_grouped_by_week(db, slots, MANAGER)

    assert db.table_calls == ["schedules", "hospital_teams", "hospital_shifts", "profiles"]
    assert len(db.rpc_calls) == 1
    rpc_name, params = db.rpc_calls[0]
    assert rpc_name == "bulk_create_schedule_slots_atomic"
    assert params["p_hospital_id"] == MANAGER["hospital_id"]
    assert params["p_actor_id"] == MANAGER["user_id"]
    assert params["p_skip_published"] is True
    assert len(params["p_slots"]) == 3
    assert result["created"] == []
    assert result["skipped"] == 1


def test_bulk_skips_every_slot_in_a_published_week() -> None:
    slots = [_slot(date(2026, 3, 2)), _slot(date(2026, 3, 3), "night")]
    db = _BulkDatabase(
        {
            "schedules": [
                {
                    "week_start": "2026-03-02",
                    "status": "published",
                    "required_track_id": None,
                }
            ]
        },
        {
            "created": [],
            "skipped": 2,
            "skipped_published_weeks": ["2026-03-02"],
        },
    )

    with patch.object(schedule_routes, "get_admin_db", return_value=db):
        result = schedule_routes._create_slots_grouped_by_week(db, slots, MANAGER)

    assert db.table_calls == ["schedules"]
    assert len(db.rpc_calls) == 1
    assert result == {
        "created": [],
        "skipped": 2,
        "skipped_published_weeks": ["2026-03-02"],
    }


def test_copy_rejects_non_week_aligned_offset() -> None:
    payload = ScheduleCopyRequest(
        source_start=date(2026, 1, 1),
        source_end=date(2026, 1, 31),
        target_start=date(2026, 2, 1),
    )
    with patch.object(schedule_routes, "_validate_mutation_source"):
        with pytest.raises(HTTPException) as error:
            asyncio.run(
                schedule_routes.copy_schedule_range(
                    request=MagicMock(), payload=payload, current_user=MANAGER, db=MagicMock()
                )
            )

    assert error.value.status_code == 422


class _Query:
    def __init__(self, data: list[dict]) -> None:
        self.data = data
        self.filters: list[tuple[str, object]] = []

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, field, value):
        self.filters.append((field, value))
        return self

    def gte(self, *_args, **_kwargs):
        return self

    def lte(self, *_args, **_kwargs):
        return self

    def in_(self, *_args, **_kwargs):
        return self

    def is_(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def execute(self):
        return SimpleNamespace(data=self.data)


class _CopyDatabase:
    def __init__(self, source_slots: list[dict]) -> None:
        self.source_query = _Query(source_slots)
        self.schedules_query = _Query([])

    def table(self, name: str):
        return self.source_query if name == "schedule_slots" else self.schedules_query


def test_copy_preserves_weekdays_across_a_five_week_source_period() -> None:
    source_dates = [
        date(2026, 1, 5),
        date(2026, 1, 12),
        date(2026, 1, 19),
        date(2026, 1, 26),
        date(2026, 2, 2),
    ]
    db = _CopyDatabase(
        [
            {
                "doctor_id": DOCTOR_ID,
                "team_id": TEAM_ID,
                "slot_date": item.isoformat(),
                "shift": "morning",
                "notes": None,
            }
            for item in source_dates
        ]
    )
    payload = ScheduleCopyRequest(
        source_start=source_dates[0],
        source_end=source_dates[-1],
        target_start=date(2026, 2, 9),
    )
    captured: list[ScheduleSlotCreate] = []

    def capture(_db, slots, _user, **_kwargs):
        captured.extend(slots)
        return {"created": [], "skipped": 0, "skipped_published_weeks": []}

    with patch.object(schedule_routes, "_validate_mutation_source"), patch.object(
        schedule_routes, "_create_slots_grouped_by_week", side_effect=capture
    ):
        asyncio.run(
            schedule_routes.copy_schedule_range(
                request=MagicMock(), payload=payload, current_user=MANAGER, db=db
            )
        )

    assert len(captured) == 5
    for original, copied in zip(source_dates, captured):
        assert copied.slot_date.weekday() == original.weekday()
        assert (copied.slot_date - original).days == 35
    assert ("schedules.hospital_id", MANAGER["hospital_id"]) in db.source_query.filters


def test_copy_rejects_source_above_400_slots_without_writing() -> None:
    source_row = {
        "doctor_id": DOCTOR_ID,
        "team_id": TEAM_ID,
        "slot_date": "2026-01-05",
        "shift": "morning",
        "notes": None,
    }
    db = _CopyDatabase([source_row] * 401)
    payload = ScheduleCopyRequest(
        source_start=date(2026, 1, 5),
        source_end=date(2026, 1, 11),
        target_start=date(2026, 1, 12),
    )

    with patch.object(schedule_routes, "_validate_mutation_source"):
        with pytest.raises(HTTPException) as error:
            asyncio.run(
                schedule_routes.copy_schedule_range(
                    request=MagicMock(), payload=payload, current_user=MANAGER, db=db
                )
            )

    assert error.value.status_code == 422


def test_manager_range_scopes_the_query_to_the_current_hospital() -> None:
    query = _Query([])
    db = MagicMock()
    db.table.return_value = query

    result = asyncio.run(
        schedule_routes.get_manager_schedule_range(
            start=date(2026, 4, 1),
            end=date(2026, 4, 30),
            current_user=MANAGER,
            db=db,
        )
    )

    assert result == []
    assert ("hospital_id", MANAGER["hospital_id"]) in query.filters


def test_atomic_bulk_migration_restricts_execution_and_validates_actor() -> None:
    migration = (
        Path(__file__).resolve().parents[2]
        / "supabase/migrations/067_schedule_slots_bulk_atomic.sql"
    ).read_text(encoding="utf-8")

    assert "SECURITY DEFINER" in migration
    assert "p.role = 'manager'" in migration
    assert "p.hospital_id = p_hospital_id" in migration
    assert "schedule_bulk_invalid_doctor" in migration
    assert "schedule_bulk_invalid_team" in migration
    assert "schedule_bulk_invalid_shift" in migration
    assert "REVOKE EXECUTE" in migration
    assert "FROM PUBLIC, anon" in migration
    assert "FROM PUBLIC, anon, authenticated" in migration
    assert "TO service_role" in migration
    assert "ON CONFLICT (schedule_id, doctor_id, slot_date, shift) DO NOTHING" in migration
    assert "FOR UPDATE OF s" in migration
    eligible_filter = migration.index("WHERE NOT p_skip_published OR s.status <> 'published'")
    validation = migration.index("schedule_bulk_invalid_doctor")
    assert eligible_filter < validation
