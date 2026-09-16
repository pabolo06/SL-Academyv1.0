"""Contracts for monthly schedule bulk operations."""

import asyncio
import os
import sys
from datetime import date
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


def test_bulk_groups_schedule_resolution_by_week_and_is_idempotent() -> None:
    slots = [
        _slot(date(2026, 2, 2)),
        _slot(date(2026, 2, 3), "night"),
        _slot(date(2026, 2, 9)),
    ]
    schedule_ids = iter(
        [
            {"id": "40000000-0000-0000-0000-000000000001", "required_track_id": None},
            {"id": "40000000-0000-0000-0000-000000000002", "required_track_id": None},
        ]
    )
    created_slot = {
        "id": "50000000-0000-0000-0000-000000000001",
        "schedule_id": "40000000-0000-0000-0000-000000000001",
        "doctor_id": DOCTOR_ID,
        "team_id": TEAM_ID,
        "slot_date": "2026-02-02",
        "shift_type": "morning",
        "doctor_email": "Doctor",
        "created_at": "2026-01-01T00:00:00",
    }

    with patch.object(
        schedule_routes,
        "_get_or_create_schedule_for_date",
        side_effect=lambda *_: next(schedule_ids),
    ) as resolve_schedule, patch.object(
        schedule_routes, "_validate_active_team", return_value={}
    ) as validate_team, patch.object(
        schedule_routes,
        "_create_schedule_slot_result",
        side_effect=[(created_slot, True), (created_slot, False), (created_slot, True)],
    ):
        result = schedule_routes._create_slots_grouped_by_week(MagicMock(), slots, MANAGER)

    assert resolve_schedule.call_count == 2
    assert validate_team.call_count == 1
    assert len(result["created"]) == 2
    assert result["skipped"] == 1


def test_bulk_skips_every_slot_in_a_published_week() -> None:
    slots = [_slot(date(2026, 3, 2)), _slot(date(2026, 3, 3), "night")]
    with patch.object(schedule_routes, "_get_or_create_schedule_for_date") as resolve_schedule:
        result = schedule_routes._create_slots_grouped_by_week(
            MagicMock(), slots, MANAGER, published_weeks={date(2026, 3, 2)}
        )

    resolve_schedule.assert_not_called()
    assert result == {
        "created": [],
        "skipped": 2,
        "skipped_published_weeks": [date(2026, 3, 2)],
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
