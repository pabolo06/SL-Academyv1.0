"""
Tests for hospital-configurable shifts.

Coverage:
  - get_shift_windows returns configured hours in minutes, keeping legacy labels
  - the 11h rest rule honours a custom shift's hours instead of a fixed table
  - deactivating a shift referenced by a future slot returns 409
  - deactivating an unused shift succeeds and soft-deletes it
  - shifts and slot validation are scoped to the caller's hospital
"""

from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from models.shifts import HospitalShiftCreate, slugify_shift_key
from services.shift_service import ShiftService
from services.shift_swap_service import _check_11h_rest

HOSPITAL_ID = "11111111-1111-1111-1111-111111111111"
OTHER_HOSPITAL_ID = "22222222-2222-2222-2222-222222222222"


def _shift_row(key: str, start: str, end: str, position: int = 0, **overrides) -> dict:
    row = {
        "id": f"60000000-0000-0000-0000-00000000000{position}",
        "hospital_id": HOSPITAL_ID,
        "key": key,
        "label": key.title(),
        "start_time": start,
        "end_time": end,
        "color": "amber",
        "position": position,
        "is_active": True,
    }
    row.update(overrides)
    return row


def _resolve(row: dict, field: str):
    """Follow PostgREST embedded paths such as 'schedules.hospital_id'."""
    value: object = row
    for part in field.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(part)
    return value


class _Chain:
    """Applies the eq/gte/in_ filters so the fake honours tenant scoping."""

    def __init__(self, rows: list[dict]) -> None:
        self._rows = rows

    def select(self, *args, **kwargs):
        return self

    def update(self, payload, *args, **kwargs):
        self._rows = [{**row, **payload} for row in self._rows]
        return self

    def insert(self, payload, *args, **kwargs):
        self._rows = [payload]
        return self

    def eq(self, field, value):
        self._rows = [row for row in self._rows if str(_resolve(row, field)) == str(value)]
        return self

    def gte(self, field, value):
        self._rows = [row for row in self._rows if str(_resolve(row, field) or "") >= str(value)]
        return self

    def in_(self, field, values):
        allowed = {str(value) for value in values}
        self._rows = [row for row in self._rows if str(_resolve(row, field)) in allowed]
        return self

    def is_(self, *args, **kwargs):
        return self

    def order(self, *args, **kwargs):
        return self

    def limit(self, *args, **kwargs):
        return self

    def execute(self):
        response = MagicMock()
        response.data = self._rows
        return response


def _db(tables: dict[str, list[dict]]) -> MagicMock:
    db = MagicMock()
    db.table.side_effect = lambda name: _Chain([dict(row) for row in tables.get(name, [])])
    return db


# ── Shift windows ────────────────────────────────────────────────────────────


class TestShiftWindows:
    def test_configured_hours_are_returned_in_minutes(self):
        db = _db({"hospital_shifts": [_shift_row("plantao-12h", "06:30:00", "18:30:00")]})

        windows = ShiftService(db=db).get_shift_windows(hospital_id=HOSPITAL_ID)

        # 06:30 → 390 minutes; the previous hour-based table could not express this.
        assert windows["plantao-12h"] == (390, 1110)

    def test_legacy_free_text_labels_remain_resolvable(self):
        db = _db({"hospital_shifts": []})

        windows = ShiftService(db=db).get_shift_windows(hospital_id=HOSPITAL_ID)

        # Written by the AI rostering flow before hospital_shifts existed.
        assert windows["noite"] == (19 * 60, 7 * 60)

    def test_configured_shift_overrides_legacy_label(self):
        db = _db({"hospital_shifts": [_shift_row("noite", "20:00:00", "08:00:00")]})

        windows = ShiftService(db=db).get_shift_windows(hospital_id=HOSPITAL_ID)

        assert windows["noite"] == (20 * 60, 8 * 60)

    def test_position_drives_shift_order(self):
        db = _db(
            {
                "hospital_shifts": [
                    _shift_row("night", "22:00:00", "06:00:00", position=0),
                    _shift_row("morning", "06:00:00", "14:00:00", position=1),
                ]
            }
        )

        order = ShiftService(db=db).get_shift_order(hospital_id=HOSPITAL_ID)

        assert order == {"night": 0, "morning": 1}


# ── 11h rest rule against configured hours ───────────────────────────────────


class TestRestRuleUsesConfiguredHours:
    def _run(self, windows: dict, adjacent_shift: str, swap_shift: str) -> list:
        swap_date = date(2026, 8, 20)
        db = _db(
            {
                "schedule_slots": [
                    {
                        "doctor_id": "doc-1",
                        "schedule_id": "sched-1",
                        "slot_date": (swap_date - timedelta(days=1)).isoformat(),
                        "shift": adjacent_shift,
                    }
                ]
            }
        )
        warnings: list = []
        _check_11h_rest(
            db=db,
            doctor_id="doc-1",
            swap_date=swap_date,
            swap_shift=swap_shift,
            schedule_ids=["sched-1"],
            warnings=warnings,
            shift_windows=windows,
        )
        return warnings

    def test_custom_shift_with_enough_rest_does_not_warn(self):
        # Night ends 06:00, custom day shift starts 18:00 → 12h gap.
        warnings = self._run(
            windows={"night": (22 * 60, 6 * 60), "custom": (18 * 60, 22 * 60)},
            adjacent_shift="night",
            swap_shift="custom",
        )

        assert not any(w.code == "REST_VIOLATION" for w in warnings)

    def test_custom_shift_violating_rest_is_blocked(self):
        # Night ends 06:00, custom shift starts 12:00 → only 6h gap.
        warnings = self._run(
            windows={"night": (22 * 60, 6 * 60), "custom": (12 * 60, 20 * 60)},
            adjacent_shift="night",
            swap_shift="custom",
        )

        violations = [w for w in warnings if w.code == "REST_VIOLATION"]
        assert violations, "expected the configured hours to trigger the rest rule"
        assert violations[0].severity == "error"

    def test_half_hour_gap_is_reported_with_minutes(self):
        # Night ends 06:30, custom shift starts 15:00 → 8h30 gap.
        warnings = self._run(
            windows={"night": (22 * 60, 6 * 60 + 30), "custom": (15 * 60, 22 * 60)},
            adjacent_shift="night",
            swap_shift="custom",
        )

        violations = [w for w in warnings if w.code == "REST_VIOLATION"]
        assert violations
        # The old hour-only formatting would have rounded this to "8h".
        assert "8h30" in violations[0].message

    def test_unconfigured_shift_skips_the_check_with_a_warning(self):
        warnings = self._run(
            windows={"night": (22 * 60, 6 * 60)},
            adjacent_shift="night",
            swap_shift="not-configured",
        )

        assert any(w.code == "UNKNOWN_SHIFT" for w in warnings)
        assert not any(w.code == "REST_VIOLATION" for w in warnings)


# ── Deactivation guard ───────────────────────────────────────────────────────


class TestDeactivateShift:
    def test_future_slot_blocks_deactivation(self):
        tomorrow = (datetime.now(timezone.utc).date() + timedelta(days=1)).isoformat()
        db = _db(
            {
                "hospital_shifts": [_shift_row("plantao-12h", "07:00:00", "19:00:00")],
                "schedule_slots": [
                    {
                        "id": "slot-1",
                        "shift": "plantao-12h",
                        "slot_date": tomorrow,
                        "schedules": {"hospital_id": HOSPITAL_ID},
                    }
                ],
            }
        )
        shift_id = _shift_row("plantao-12h", "07:00:00", "19:00:00")["id"]

        with pytest.raises(HTTPException) as exc:
            ShiftService(db=db).deactivate_shift(
                shift_id=shift_id, hospital_id=HOSPITAL_ID, actor_id="mgr-1"
            )

        assert exc.value.status_code == 409

    def test_past_slot_does_not_block_deactivation(self):
        yesterday = (datetime.now(timezone.utc).date() - timedelta(days=1)).isoformat()
        db = _db(
            {
                "hospital_shifts": [_shift_row("plantao-12h", "07:00:00", "19:00:00")],
                # History must stay readable, so a retired shift may still be
                # referenced by slots that already happened.
                "schedule_slots": [
                    {
                        "id": "slot-1",
                        "shift": "plantao-12h",
                        "slot_date": yesterday,
                        "schedules": {"hospital_id": HOSPITAL_ID},
                    }
                ],
            }
        )
        shift_id = _shift_row("plantao-12h", "07:00:00", "19:00:00")["id"]

        deleted = ShiftService(db=db).deactivate_shift(
            shift_id=shift_id, hospital_id=HOSPITAL_ID, actor_id="mgr-1"
        )

        assert deleted["is_active"] is False
        assert deleted["deleted_at"] is not None


# ── Multi-tenant isolation ───────────────────────────────────────────────────


class TestTenantIsolation:
    def test_shift_from_another_hospital_is_not_found(self):
        db = _db(
            {
                "hospital_shifts": [
                    _shift_row("plantao-12h", "07:00:00", "19:00:00"),
                ]
            }
        )
        shift_id = _shift_row("plantao-12h", "07:00:00", "19:00:00")["id"]

        with pytest.raises(HTTPException) as exc:
            ShiftService(db=db).get_shift_or_404(shift_id=shift_id, hospital_id=OTHER_HOSPITAL_ID)

        assert exc.value.status_code == 404

    def test_slot_cannot_use_a_shift_from_another_hospital(self):
        db = _db({"hospital_shifts": [_shift_row("plantao-12h", "07:00:00", "19:00:00")]})

        with pytest.raises(HTTPException) as exc:
            ShiftService(db=db).get_active_shift_or_400(
                hospital_id=OTHER_HOSPITAL_ID, key="plantao-12h"
            )

        assert exc.value.status_code == 400

    def test_unconfigured_shift_key_is_rejected(self):
        db = _db({"hospital_shifts": [_shift_row("morning", "06:00:00", "14:00:00")]})

        with pytest.raises(HTTPException) as exc:
            ShiftService(db=db).get_active_shift_or_400(hospital_id=HOSPITAL_ID, key="evening")

        assert exc.value.status_code == 400

    def test_inactive_shift_cannot_receive_new_slots(self):
        db = _db(
            {"hospital_shifts": [_shift_row("morning", "06:00:00", "14:00:00", is_active=False)]}
        )

        with pytest.raises(HTTPException) as exc:
            ShiftService(db=db).get_active_shift_or_400(hospital_id=HOSPITAL_ID, key="morning")

        assert exc.value.status_code == 400


# ── Key derivation ───────────────────────────────────────────────────────────


class TestShiftKey:
    @pytest.mark.parametrize(
        "label,expected",
        [
            ("Plantão 12h", "plantao-12h"),
            ("Manhã", "manha"),
            ("  Sobreaviso  Noturno ", "sobreaviso-noturno"),
        ],
    )
    def test_label_is_slugified_into_a_stable_key(self, label, expected):
        assert slugify_shift_key(label) == expected

    def test_key_is_derived_from_label_when_omitted(self):
        payload = HospitalShiftCreate.model_validate(
            {"label": "Plantão 12h", "start_time": "07:00", "end_time": "19:00"}
        )

        assert payload.key == "plantao-12h"

    def test_zero_length_shift_is_rejected(self):
        with pytest.raises(ValueError):
            HospitalShiftCreate.model_validate(
                {"label": "Inválido", "start_time": "07:00", "end_time": "07:00"}
            )
