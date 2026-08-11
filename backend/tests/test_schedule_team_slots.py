"""
Contract tests for schedule slot team integration.

Coverage:
  - team_id required in slot creation payload (422 when absent)
  - slot response exposes shift_type, not the raw 'shift' column
  - GET /api/schedule filters slots by team_id
  - GET /api/schedule filters slots by sector_id
  - PATCH /api/schedule/slots/{id}/team classifies a legacy slot
  - PATCH /api/schedule/slots/{id}/team blocked when pending swap exists (409)
  - PATCH /api/schedule/slots/{id}/team blocked when approved swap exists (409)
  - POST /api/schedule/slots requires Origin or Referer (CSRF check)
  - PATCH /api/schedule/slots/{id}/team requires Origin or Referer (CSRF check)
  - PUT /api/schedule/slots/{id} requires Origin or Referer (CSRF check)
"""

import os
import sys
from datetime import date, timedelta
from unittest.mock import MagicMock, patch
from uuid import uuid4

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

with patch("core.database.Database") as _mock_db:
    _mock_db.get_client.return_value = MagicMock()
    _mock_db.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient  # noqa: E402
    from main import app  # noqa: E402

from core.database import get_db  # noqa: E402
from utils.session import get_current_user  # noqa: E402

# ── Constants ──────────────────────────────────────────────────────────────────

HOSP_ID = "00000000-0000-0000-0002-000000000001"
MGR_ID = "a9e00002-0000-0000-0000-000000000001"
DOC_ID = "d0c00002-0000-0000-0000-000000000001"
TEAM_ID = "10000002-0000-0000-0000-000000000001"
OTHER_TEAM_ID = "10000002-0000-0000-0000-000000000099"
SECTOR_ID = "20000002-0000-0000-0000-000000000001"
SCHEDULE_ID = "30000002-0000-0000-0000-000000000001"
SLOT_ID = "40000002-0000-0000-0000-000000000001"

TOMORROW = (date.today() + timedelta(days=1)).isoformat()
THIS_MONDAY = (date.today() - timedelta(days=date.today().weekday())).isoformat()

MANAGER = {
    "user_id": MGR_ID,
    "email": "mgr@test.com",
    "role": "manager",
    "hospital_id": HOSP_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

VALID_SLOT_PAYLOAD = {
    "doctor_id": DOC_ID,
    "team_id": TEAM_ID,
    "slot_date": TOMORROW,
    "shift_type": "morning",
}

# ── Helpers ────────────────────────────────────────────────────────────────────

client = TestClient(app, raise_server_exceptions=False)


def _auth_patches(user: dict):
    return [
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    ]


def _set_user_and_db(user: dict, db: MagicMock) -> None:
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db


def _clear() -> None:
    app.dependency_overrides.clear()


def _chain(data: list) -> MagicMock:
    """Return a chainable mock that bottoms out with .execute() → data."""
    b = MagicMock()
    b.select.return_value = b
    b.eq.return_value = b
    b.in_.return_value = b
    b.is_.return_value = b
    b.ilike.return_value = b
    b.order.return_value = b
    b.limit.return_value = b
    b.insert.return_value = b
    b.update.return_value = b
    b.single.return_value = b
    b.execute.return_value = MagicMock(data=data)
    return b


def _slot_row(
    slot_id: str = SLOT_ID,
    team_id: str = TEAM_ID,
    shift: str = "morning",
) -> dict:
    return {
        "id": slot_id,
        "schedule_id": SCHEDULE_ID,
        "doctor_id": DOC_ID,
        "team_id": team_id,
        "slot_date": TOMORROW,
        "shift": shift,
        "notes": None,
        "created_at": "2026-01-01T00:00:00+00:00",
    }


def _schedule_row(hospital_id: str = HOSP_ID) -> dict:
    return {
        "id": SCHEDULE_ID,
        "hospital_id": hospital_id,
        "week_start": THIS_MONDAY,
        "status": "draft",
        "required_track_id": None,
        "created_by": MGR_ID,
        "created_at": "2026-01-01T00:00:00+00:00",
        "updated_at": "2026-01-01T00:00:00+00:00",
        "schedule_slots": [],
    }


def _team_row(team_id: str = TEAM_ID, is_active: bool = True) -> dict:
    return {
        "id": team_id,
        "hospital_id": HOSP_ID,
        "sector_id": SECTOR_ID,
        "name": "Emergência",
        "is_active": is_active,
        "deleted_at": None,
    }


# ── Tests ──────────────────────────────────────────────────────────────────────


class TestScheduleSlotTeamRequired:
    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_create_slot_without_team_id_returns_422(self) -> None:
        """Omitting team_id from POST /api/schedule/slots → 422 (validation error)."""
        db = MagicMock()
        db.table.return_value = _chain([])
        _set_user_and_db(MANAGER, db)

        payload = dict(VALID_SLOT_PAYLOAD)
        payload.pop("team_id")

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/schedule/slots",
                json=payload,
                headers={"Origin": "http://localhost:3000"},
            )

        assert resp.status_code == 422
        db.table.assert_not_called()

    def test_create_slot_with_team_id_accepted_by_schema(self) -> None:
        """Payload with team_id passes schema validation (422 not raised)."""
        schedule_row = _schedule_row()
        team_row = _team_row()
        slot_row = _slot_row()
        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "schedules":
                return _chain([schedule_row])
            if name == "hospital_teams":
                return _chain([team_row])
            if name == "schedule_slots":
                if n == 1:
                    return _chain([slot_row])
                return _chain([])
            if name == "profiles":
                return _chain([{"id": DOC_ID, "full_name": "Dr. Test"}])
            if name == "hospital_sectors":
                return _chain([{"id": SECTOR_ID, "name": "Setor A"}])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/schedule/slots",
                json=VALID_SLOT_PAYLOAD,
                headers={"Origin": "http://localhost:3000"},
            )

        # Should not be 422 (schema-level rejection)
        assert resp.status_code != 422


class TestScheduleSlotResponseFormat:
    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_slot_response_exposes_shift_type_not_shift(self) -> None:
        """
        GET /api/schedule response must expose 'shift_type' in slots,
        not the raw 'shift' database column.
        """
        slot_row = _slot_row(shift="afternoon")
        schedule_row = {**_schedule_row(), "schedule_slots": [slot_row]}

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "schedules":
                return _chain([schedule_row])
            if name == "hospital_teams":
                return _chain([_team_row()])
            if name == "hospital_sectors":
                return _chain([{"id": SECTOR_ID, "name": "Setor A"}])
            if name == "profiles":
                return _chain([{"id": DOC_ID, "full_name": "Dr. Test"}])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.get(f"/api/schedule?week_start={THIS_MONDAY}")

        assert resp.status_code == 200
        body = resp.json()
        slots = body.get("schedule_slots", [])
        assert len(slots) == 1

        # Must expose shift_type
        assert "shift_type" in slots[0]
        assert slots[0]["shift_type"] == "afternoon"

        # The raw 'shift' column must NOT be present in the response
        assert "shift" not in slots[0]


class TestScheduleTeamFilter:
    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_get_schedule_filter_by_team_id_excludes_other_team_slots(self) -> None:
        """
        GET /api/schedule?team_id=TEAM_ID must exclude slots from other teams.
        """
        slot_my_team = _slot_row(team_id=TEAM_ID)
        slot_other_team = _slot_row(slot_id=str(uuid4()), team_id=OTHER_TEAM_ID)

        schedule_row = {
            **_schedule_row(),
            "schedule_slots": [slot_my_team, slot_other_team],
        }

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "schedules":
                return _chain([schedule_row])
            if name == "hospital_teams":
                # First call: validate the filter team_id
                if n == 1:
                    return _chain([_team_row(TEAM_ID)])
                # Second call: enrich team names for slots
                return _chain([_team_row(TEAM_ID)])
            if name == "profiles":
                return _chain([{"id": DOC_ID, "full_name": "Dr. Test"}])
            if name == "hospital_sectors":
                return _chain([{"id": SECTOR_ID, "name": "Setor A"}])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.get(
                f"/api/schedule?week_start={THIS_MONDAY}&team_id={TEAM_ID}"
            )

        assert resp.status_code == 200
        slots = resp.json().get("schedule_slots", [])
        team_ids_in_resp = {s.get("team_id") for s in slots}
        assert OTHER_TEAM_ID not in team_ids_in_resp

    def test_get_schedule_filter_by_sector_id_excludes_other_sector(self) -> None:
        """
        GET /api/schedule?sector_id=SECTOR_ID must exclude slots
        from teams not in that sector.
        """
        sector_id_other = str(uuid4())
        team_in_sector = _team_row(TEAM_ID)
        team_other_sector = {
            "id": OTHER_TEAM_ID,
            "hospital_id": HOSP_ID,
            "sector_id": sector_id_other,
            "name": "Other",
            "is_active": True,
            "deleted_at": None,
        }
        slot_in_sector = _slot_row(team_id=TEAM_ID)
        slot_other_sector = _slot_row(slot_id=str(uuid4()), team_id=OTHER_TEAM_ID)

        schedule_row = {
            **_schedule_row(),
            "schedule_slots": [slot_in_sector, slot_other_sector],
        }

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "schedules":
                return _chain([schedule_row])
            if name == "hospital_sectors":
                # Validate sector exists
                return _chain([{"id": SECTOR_ID}])
            if name == "hospital_teams":
                # n=1: teams for sector filter
                if n == 1:
                    return _chain([team_in_sector])
                # n=2: enrichment
                return _chain([team_in_sector, team_other_sector])
            if name == "profiles":
                return _chain([{"id": DOC_ID, "full_name": "Dr. Test"}])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.get(
                f"/api/schedule?week_start={THIS_MONDAY}&sector_id={SECTOR_ID}"
            )

        assert resp.status_code == 200
        slots = resp.json().get("schedule_slots", [])
        team_ids_in_resp = {s.get("team_id") for s in slots}
        assert OTHER_TEAM_ID not in team_ids_in_resp


class TestScheduleSlotClassification:
    """Tests for PATCH /api/schedule/slots/{slot_id}/team (legacy slot classification)."""

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_classify_slot_succeeds_when_no_swap(self) -> None:
        """
        PATCH /api/schedule/slots/{id}/team with active team and no blocking swap → 200.
        """
        slot_row = _slot_row()
        team_row = _team_row()

        def _table(name: str):
            if name == "schedule_slots":
                return _chain([slot_row])
            if name == "schedules":
                return _chain([{"id": SCHEDULE_ID, "hospital_id": HOSP_ID}])
            if name == "shift_swap_requests":
                return _chain([])  # no blocking swap
            if name == "hospital_teams":
                return _chain([team_row])
            if name == "profiles":
                return _chain([{"id": DOC_ID, "full_name": "Dr. Test"}])
            if name == "hospital_sectors":
                return _chain([{"id": SECTOR_ID, "name": "Setor A"}])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_ID}/team",
                json={"team_id": TEAM_ID},
                headers={"Origin": "http://localhost:3000"},
            )

        assert resp.status_code == 200

    def test_classify_slot_blocked_by_pending_swap_returns_409(self) -> None:
        """
        PATCH /api/schedule/slots/{id}/team when slot has PENDING_MANAGER swap → 409.
        """
        slot_row = _slot_row()
        blocking_swap = {
            "id": str(uuid4()),
            "slot_id": SLOT_ID,
            "status": "PENDING_MANAGER",
        }

        def _table(name: str):
            if name == "schedule_slots":
                return _chain([slot_row])
            if name == "schedules":
                return _chain([{"id": SCHEDULE_ID, "hospital_id": HOSP_ID}])
            if name == "shift_swap_requests":
                return _chain([blocking_swap])  # pending swap exists
            if name == "hospital_teams":
                return _chain([_team_row()])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_ID}/team",
                json={"team_id": TEAM_ID},
                headers={"Origin": "http://localhost:3000"},
            )

        assert resp.status_code == 409
        assert "swap" in resp.json()["detail"]["message"].lower()

    def test_classify_slot_blocked_by_approved_swap_returns_409(self) -> None:
        """
        PATCH /api/schedule/slots/{id}/team when slot has APPROVED_MANUAL swap → 409.
        """
        slot_row = _slot_row()
        approved_swap = {
            "id": str(uuid4()),
            "slot_id": SLOT_ID,
            "status": "APPROVED_MANUAL",
        }

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "schedule_slots":
                return _chain([slot_row])
            if name == "schedules":
                return _chain([{"id": SCHEDULE_ID, "hospital_id": HOSP_ID}])
            if name == "shift_swap_requests":
                return _chain([approved_swap])  # approved swap blocks reclassification
            if name == "hospital_teams":
                return _chain([_team_row()])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_ID}/team",
                json={"team_id": TEAM_ID},
                headers={"Origin": "http://localhost:3000"},
            )

        assert resp.status_code == 409


class TestScheduleSlotCSRF:
    """Verify CSRF Origin/Referer protection for schedule slot mutations."""

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_post_slots_absent_origin_returns_403(self) -> None:
        """POST /api/schedule/slots with no Origin → 403 before any DB write."""
        db = MagicMock()
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.post("/api/schedule/slots", json=VALID_SLOT_PAYLOAD)

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()
        db.table.assert_not_called()

    def test_post_slots_wrong_origin_returns_403(self) -> None:
        """POST /api/schedule/slots with non-allowed Origin → 403."""
        db = MagicMock()
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/schedule/slots",
                json=VALID_SLOT_PAYLOAD,
                headers={"Origin": "https://evil-attacker.com"},
            )

        assert resp.status_code == 403
        db.table.assert_not_called()

    def test_classify_slot_absent_origin_returns_403(self) -> None:
        """PATCH /api/schedule/slots/{id}/team with no Origin → 403."""
        db = MagicMock()
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_ID}/team",
                json={"team_id": TEAM_ID},
            )

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()

    def test_classify_slot_wrong_origin_returns_403(self) -> None:
        """PATCH /api/schedule/slots/{id}/team with invalid Origin → 403."""
        db = MagicMock()
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_ID}/team",
                json={"team_id": TEAM_ID},
                headers={"Origin": "https://phishing.example.com"},
            )

        assert resp.status_code == 403

    def test_put_slot_absent_origin_returns_403(self) -> None:
        """PUT /api/schedule/slots/{id} with no Origin → 403."""
        db = MagicMock()
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.put(
                f"/api/schedule/slots/{SLOT_ID}",
                json=VALID_SLOT_PAYLOAD,
            )

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()

    def test_referer_header_accepted_instead_of_origin(self) -> None:
        """Referer from allowed origin is accepted even when Origin absent (≠ 403 from CSRF)."""
        db = MagicMock()
        db.table.return_value = _chain([])
        _set_user_and_db(MANAGER, db)

        patches = _auth_patches(MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_ID}/team",
                json={"team_id": TEAM_ID},
                # Referer from an allowed origin
                headers={"Referer": "http://localhost:3000/manager/schedule"},
            )

        # Not 403 from CSRF check (may fail for other reasons like slot not found)
        assert (
            resp.status_code != 403
            or "origin" not in resp.json().get("detail", {}).get("message", "").lower()
        )
