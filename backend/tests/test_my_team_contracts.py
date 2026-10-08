"""
Contract tests for GET /teams/my-team.

Coverage:
  - Manager role → 403 (doctors only)
  - Doctor with no team assignments → 200, teams=[]
  - Doctor assigned to two active teams → both appear in response
  - today_status = on_shift when doctor has a published slot today in that team
  - Response payload has no sensitive fields (no email, no deleted_at, no password)
  - Cross-hospital associations are excluded from the private summary
  - Response includes date field using hospital timezone
"""

import os
import sys
from datetime import date, datetime, timezone
from typing import Any, Optional
from unittest.mock import MagicMock, patch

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

from utils.session import get_current_user  # noqa: E402

# ── Constants ──────────────────────────────────────────────────────────────────

HOSP_ID = "00000000-0000-0000-0001-000000000001"
OTHER_HOSP_ID = "00000000-0000-0000-0002-000000000002"
DOC_ID = "d0c00001-0000-0000-0000-000000000001"
MGR_ID = "a9e00001-0000-0000-0000-000000000001"
TEAM_A_ID = "11111111-aaaa-0000-0000-000000000001"
TEAM_B_ID = "11111111-bbbb-0000-0000-000000000001"
SECTOR_ID = "22222222-0000-0000-0000-000000000001"
SLOT_ID = "33333333-0000-0000-0000-000000000001"

TODAY_ISO = date.today().isoformat()

MOCK_DOCTOR = {
    "user_id": DOC_ID,
    "email": "doc@test.com",
    "role": "doctor",
    "hospital_id": HOSP_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

MOCK_MANAGER = {
    "user_id": MGR_ID,
    "email": "mgr@test.com",
    "role": "manager",
    "hospital_id": HOSP_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

ASSIGNMENT_SELECT = (
    "id, hospital_id, doctor_id, team_id, role, is_primary, assigned_by, "
    "started_at, ended_at, created_at, updated_at"
)

TEAM_SELECT = (
    "id, hospital_id, sector_id, name, description, is_active, created_by, updated_by, "
    "created_at, updated_at"
)

# ── Fixtures / Factories ────────────────────────────────────────────────────────


def _assignment_row(
    team_id: str,
    doctor_id: str = DOC_ID,
    is_primary: bool = True,
    role: str = "member",
    hospital_id: str = HOSP_ID,
) -> dict:
    return {
        "id": f"asgn-{team_id[:8]}",
        "hospital_id": hospital_id,
        "doctor_id": doctor_id,
        "team_id": team_id,
        "role": role,
        "is_primary": is_primary,
        "assigned_by": MGR_ID,
        "started_at": "2026-01-01T00:00:00+00:00",
        "ended_at": None,
        "created_at": "2026-01-01T00:00:00+00:00",
        "updated_at": "2026-01-01T00:00:00+00:00",
    }


def _team_row(
    team_id: str,
    name: str,
    sector_id: Optional[str] = None,
    hospital_id: str = HOSP_ID,
) -> dict:
    return {
        "id": team_id,
        "hospital_id": hospital_id,
        "sector_id": sector_id,
        "name": name,
        "description": None,
        "is_active": True,
        "created_by": MGR_ID,
        "updated_by": MGR_ID,
        "created_at": "2026-01-01T00:00:00+00:00",
        "updated_at": "2026-01-01T00:00:00+00:00",
    }


# ── Query mock builder ──────────────────────────────────────────────────────────


class _Chain:
    """Simple chainable query-builder mock that bottoms out at .execute()."""

    def __init__(self, data: list):
        self._data = data

    def select(self, *a, **kw):
        return self

    def eq(self, *a, **kw):
        field, value = a

        def field_value(row: dict, path: str):
            value = row
            for part in path.split("."):
                if not isinstance(value, dict):
                    return None
                value = value.get(part)
            return value

        self._data = [row for row in self._data if field_value(row, field) == value]
        return self

    def is_(self, *a, **kw):
        field, value = a
        if value == "null":
            self._data = [row for row in self._data if row.get(field) is None]
        return self

    def in_(self, *a, **kw):
        field, values = a
        self._data = [row for row in self._data if row.get(field) in values]
        return self

    def order(self, *a, **kw):
        return self

    def limit(self, *a, **kw):
        return self

    def ilike(self, *a, **kw):
        return self

    def execute(self) -> Any:
        m = MagicMock()
        m.data = self._data
        return m


def _make_fake_db(
    my_assignments: list,
    teams: list,
    all_assignments: list,
    doctors: list,
    slots: list,
    sectors: list = None,
    hospital_timezone: list = None,
    shifts: list = None,
) -> MagicMock:
    """
    Build a fake DB whose table() calls return data matching the sequence
    inside TeamService.get_my_team.
    """
    if sectors is None:
        sectors = []
    if hospital_timezone is None:
        hospital_timezone = []

    doctors = [
        {"hospital_id": HOSP_ID, "deleted_at": None, **doctor} for doctor in doctors
    ]
    sectors = [
        {"hospital_id": HOSP_ID, "is_active": True, "deleted_at": None, **sector}
        for sector in sectors
    ]

    call_counts: dict[str, int] = {}

    def _table(name: str):
        call_counts[name] = call_counts.get(name, 0) + 1
        n = call_counts[name]

        if name == "hospitals":
            return _Chain(hospital_timezone)

        if name == "doctor_team_assignments":
            # n=1: my assignments; n=2: all assignments by team
            if n == 1:
                return _Chain(my_assignments)
            return _Chain(all_assignments)

        if name == "hospital_teams":
            return _Chain(teams)

        if name == "profiles":
            return _Chain(doctors)

        if name == "schedule_slots":
            return _Chain(slots)

        if name == "hospital_sectors":
            return _Chain(sectors)

        if name == "hospital_shifts":
            return _Chain(shifts or [])

        return _Chain([])

    db = MagicMock()
    db.table.side_effect = _table
    return db


# ── Helpers ─────────────────────────────────────────────────────────────────────


client = TestClient(app, raise_server_exceptions=False)


def _auth_patches(user: dict):
    return [
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    ]


def _set_user(user: dict) -> None:
    app.dependency_overrides[get_current_user] = lambda: user


def _clear() -> None:
    app.dependency_overrides.clear()


# ═══════════════════════════════════════════════════════════════════════════════
# Tests
# ═══════════════════════════════════════════════════════════════════════════════


class TestMyTeamContracts:
    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    # ── Role guard ────────────────────────────────────────────────────────────

    def test_manager_cannot_access_my_team(self) -> None:
        """GET /teams/my-team with role=manager → 403."""
        _set_user(MOCK_MANAGER)
        fake_db = MagicMock()

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 403

    def test_manager_cannot_access_private_team_summary(self) -> None:
        """GET /teams/my-team/summary with role=manager -> 403."""
        _set_user(MOCK_MANAGER)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=MagicMock()):
                resp = client.get("/api/teams/my-team/summary")

        assert resp.status_code == 403

    def test_private_team_summary_contains_only_doctors_associations(self) -> None:
        """Summary excludes members, emails, and schedule data."""
        _set_user(MOCK_DOCTOR)
        fake_db = _make_fake_db(
            my_assignments=[_assignment_row(TEAM_A_ID, is_primary=True, role="lead")],
            teams=[_team_row(TEAM_A_ID, "UTI", sector_id=SECTOR_ID)],
            all_assignments=[_assignment_row(TEAM_A_ID)],
            doctors=[{"id": DOC_ID, "full_name": "Dr. Lead", "role": "doctor"}],
            slots=[],
            sectors=[{"id": SECTOR_ID, "name": "Terapia intensiva"}],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team/summary")

        assert resp.status_code == 200
        body = resp.json()
        assert set(body) == {"teams"}
        assert len(body["teams"]) == 1
        assert set(body["teams"][0]) == {
            "id",
            "name",
            "sector_id",
            "sector_name",
            "my_role",
            "is_primary",
        }
        assert body["teams"][0]["my_role"] == "lead"
        assert body["teams"][0]["is_primary"] is True
        assert "members" not in body["teams"][0]
        assert "today_slots" not in body["teams"][0]

    def test_private_team_summary_without_assignments_is_empty(self) -> None:
        """A doctor without active associations receives a valid empty response."""
        _set_user(MOCK_DOCTOR)
        fake_db = _make_fake_db(
            my_assignments=[],
            teams=[],
            all_assignments=[],
            doctors=[],
            slots=[],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team/summary")

        assert resp.status_code == 200
        assert resp.json() == {"teams": []}

    def test_private_team_summary_isolates_hospital_data(self) -> None:
        """The summary excludes associations and teams from another hospital."""
        _set_user(MOCK_DOCTOR)
        fake_db = _make_fake_db(
            my_assignments=[
                _assignment_row(TEAM_A_ID, is_primary=True, role="lead"),
                _assignment_row(TEAM_B_ID, hospital_id=OTHER_HOSP_ID),
            ],
            teams=[
                _team_row(TEAM_A_ID, "UTI", sector_id=SECTOR_ID),
                _team_row(TEAM_B_ID, "Other Hospital Team", hospital_id=OTHER_HOSP_ID),
            ],
            all_assignments=[],
            doctors=[],
            slots=[],
            sectors=[{"id": SECTOR_ID, "name": "Terapia intensiva"}],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team/summary")

        assert resp.status_code == 200
        assert resp.json() == {
            "teams": [
                {
                    "id": TEAM_A_ID,
                    "name": "UTI",
                    "sector_id": SECTOR_ID,
                    "sector_name": "Terapia intensiva",
                    "my_role": "lead",
                    "is_primary": True,
                }
            ]
        }

    # ── Doctor with no assignments ─────────────────────────────────────────────

    def test_doctor_with_no_assignments_returns_empty_teams(self) -> None:
        """Doctor with no active team assignments → 200, teams=[]."""
        _set_user(MOCK_DOCTOR)

        fake_db = _make_fake_db(
            my_assignments=[],
            teams=[],
            all_assignments=[],
            doctors=[],
            slots=[],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        body = resp.json()
        assert "teams" in body
        assert body["teams"] == []
        assert "date" in body

    # ── Multiple active teams ─────────────────────────────────────────────────

    def test_doctor_with_two_active_teams_returns_both(self) -> None:
        """Doctor assigned to two active teams → both teams appear in response."""
        _set_user(MOCK_DOCTOR)

        my_assignments = [
            _assignment_row(TEAM_A_ID, is_primary=True),
            _assignment_row(TEAM_B_ID, is_primary=False),
        ]
        teams = [
            _team_row(TEAM_A_ID, "Emergência"),
            _team_row(TEAM_B_ID, "Clínica"),
        ]
        all_assignments = [
            _assignment_row(TEAM_A_ID),
            _assignment_row(TEAM_B_ID),
        ]
        doctors = [
            {"id": DOC_ID, "full_name": "Dr. Fulano", "name": None, "role": "doctor"}
        ]

        fake_db = _make_fake_db(
            my_assignments=my_assignments,
            teams=teams,
            all_assignments=all_assignments,
            doctors=doctors,
            slots=[],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        body = resp.json()
        team_names = {t["name"] for t in body["teams"]}
        assert team_names == {"Emergência", "Clínica"}
        assert len(body["teams"]) == 2

    # ── today_status on_shift ─────────────────────────────────────────────────

    def test_on_shift_when_doctor_has_published_slot_today(self) -> None:
        """
        When a published slot exists for today in the doctor's team,
        the member entry for that doctor must have today_status='on_shift'.
        """
        _set_user(MOCK_DOCTOR)

        my_assignments = [_assignment_row(TEAM_A_ID, is_primary=True)]
        teams = [_team_row(TEAM_A_ID, "Emergência")]
        all_assignments = [_assignment_row(TEAM_A_ID)]
        doctors = [
            {"id": DOC_ID, "full_name": "Dr. Fulano", "name": None, "role": "doctor"}
        ]
        slots = [
            {
                "id": SLOT_ID,
                "doctor_id": DOC_ID,
                "team_id": TEAM_A_ID,
                "slot_date": TODAY_ISO,
                "shift": "morning",
                "schedules": {"hospital_id": HOSP_ID, "status": "published"},
            }
        ]

        fake_db = _make_fake_db(
            my_assignments=my_assignments,
            teams=teams,
            all_assignments=all_assignments,
            doctors=doctors,
            slots=slots,
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        body = resp.json()
        assert len(body["teams"]) == 1
        team = body["teams"][0]
        assert len(team["members"]) == 1
        assert team["members"][0]["today_status"] == "on_shift"

    def test_today_slots_follow_the_configured_shift_order(self) -> None:
        """User feedback: Manhã, Tarde, Cinderela, Noite — not the English key order."""
        _set_user(MOCK_DOCTOR)
        shifts = [
            {"hospital_id": HOSP_ID, "key": "morning", "position": 0},
            {"hospital_id": HOSP_ID, "key": "afternoon", "position": 1},
            {"hospital_id": HOSP_ID, "key": "cinderela", "position": 2},
            {"hospital_id": HOSP_ID, "key": "night", "position": 3},
        ]
        slots = [
            {
                "id": f"{SLOT_ID[:-1]}{i}",
                "doctor_id": DOC_ID,
                "team_id": TEAM_A_ID,
                "slot_date": TODAY_ISO,
                "shift": key,
                "schedules": {"hospital_id": HOSP_ID, "status": "published"},
            }
            for i, key in enumerate(["night", "afternoon", "cinderela", "morning"])
        ]
        fake_db = _make_fake_db(
            my_assignments=[_assignment_row(TEAM_A_ID, is_primary=True)],
            teams=[_team_row(TEAM_A_ID, "Emergência")],
            all_assignments=[_assignment_row(TEAM_A_ID)],
            doctors=[
                {
                    "id": DOC_ID,
                    "full_name": "Dr. Fulano",
                    "name": None,
                    "role": "doctor",
                }
            ],
            slots=slots,
            shifts=shifts,
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        today = resp.json()["teams"][0]["today_slots"]
        assert [slot["shift"] for slot in today] == [
            "morning",
            "afternoon",
            "cinderela",
            "night",
        ]

    # ── off_shift when no slot ────────────────────────────────────────────────

    def test_off_shift_when_no_slot_today(self) -> None:
        """When no published slot exists today, today_status='off_shift'."""
        _set_user(MOCK_DOCTOR)

        my_assignments = [_assignment_row(TEAM_A_ID, is_primary=True)]
        teams = [_team_row(TEAM_A_ID, "Emergência")]
        all_assignments = [_assignment_row(TEAM_A_ID)]
        doctors = [
            {"id": DOC_ID, "full_name": "Dr. Fulano", "name": None, "role": "doctor"}
        ]

        fake_db = _make_fake_db(
            my_assignments=my_assignments,
            teams=teams,
            all_assignments=all_assignments,
            doctors=doctors,
            slots=[],  # no slots today
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        team = resp.json()["teams"][0]
        assert team["members"][0]["today_status"] == "off_shift"

    # ── No sensitive fields in response ──────────────────────────────────────

    def test_response_contains_no_sensitive_fields(self) -> None:
        """Response must not expose email, password, deleted_at or auth tokens."""
        _set_user(MOCK_DOCTOR)

        my_assignments = [_assignment_row(TEAM_A_ID, is_primary=True)]
        teams = [_team_row(TEAM_A_ID, "Emergência")]
        all_assignments = [_assignment_row(TEAM_A_ID)]
        doctors = [
            {
                "id": DOC_ID,
                "full_name": "Dr. Fulano",
                "name": None,
                "role": "doctor",
                "email": "fulano@secret.com",  # should NOT appear in response
                "deleted_at": None,
            }
        ]

        fake_db = _make_fake_db(
            my_assignments=my_assignments,
            teams=teams,
            all_assignments=all_assignments,
            doctors=doctors,
            slots=[],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        body_str = resp.text
        # The email and password must not be part of the response
        assert "secret.com" not in body_str
        assert "password" not in body_str
        assert "deleted_at" not in body_str

    # ── date field reflects hospital timezone ──────────────────────────────────

    def test_response_includes_date_field(self) -> None:
        """The response date follows the hospital timezone across a UTC day boundary."""
        _set_user(MOCK_DOCTOR)

        fake_db = _make_fake_db(
            my_assignments=[],
            teams=[],
            all_assignments=[],
            doctors=[],
            slots=[],
            hospital_timezone=[{"timezone": "America/Sao_Paulo"}],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "services.team_service.get_admin_db", return_value=fake_db
            ), patch("services.team_service.datetime") as datetime_mock:
                utc_instant = datetime(2026, 7, 15, 1, 30, tzinfo=timezone.utc)
                datetime_mock.now.side_effect = lambda tz=None: (
                    utc_instant.astimezone(tz) if tz else utc_instant
                )
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        assert resp.json()["date"] == "2026-07-14"

    # ── Response shape: teams have expected keys ──────────────────────────────

    def test_team_item_has_expected_keys(self) -> None:
        """Each team item exposes id, name, my_role, is_primary, members, today_slots."""
        _set_user(MOCK_DOCTOR)

        my_assignments = [_assignment_row(TEAM_A_ID, is_primary=True, role="lead")]
        teams = [_team_row(TEAM_A_ID, "UTI")]
        all_assignments = [_assignment_row(TEAM_A_ID)]
        doctors = [
            {"id": DOC_ID, "full_name": "Dr. Lead", "name": None, "role": "doctor"}
        ]

        fake_db = _make_fake_db(
            my_assignments=my_assignments,
            teams=teams,
            all_assignments=all_assignments,
            doctors=doctors,
            slots=[],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                resp = client.get("/api/teams/my-team")

        assert resp.status_code == 200
        body = resp.json()
        assert len(body["teams"]) == 1
        team = body["teams"][0]
        for key in ("id", "name", "my_role", "is_primary", "members", "today_slots"):
            assert key in team, f"Missing key: {key}"
        assert team["my_role"] == "lead"
        assert team["is_primary"] is True
