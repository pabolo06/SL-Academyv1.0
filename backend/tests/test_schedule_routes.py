"""
Route contract tests for /api/schedule slots.
"""

import os
import sys
from datetime import datetime
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

with patch("core.database.Database") as _mock_database:
    _mock_database.get_client.return_value = MagicMock()
    _mock_database.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient  # noqa: E402
    from main import app  # noqa: E402

from core.database import get_db  # noqa: E402
from utils.session import get_current_user  # noqa: E402


MANAGER = {
    "user_id": "30000000-0000-0000-0000-000000000001",
    "email": "manager@test.com",
    "role": "manager",
    "hospital_id": "00000000-0000-0000-0000-000000000001",
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

VALID_SLOT_PAYLOAD = {
    "doctor_id": "20000000-0000-0000-0000-000000000001",
    "team_id": "10000000-0000-0000-0000-000000000001",
    "slot_date": "2026-07-13",
    "shift_type": "morning",
    "notes": "Coverage confirmed",
}

client = TestClient(app, raise_server_exceptions=False)


def _override_auth_and_db(db: MagicMock) -> None:
    app.dependency_overrides[get_current_user] = lambda: MANAGER
    app.dependency_overrides[get_db] = lambda: db


def _authenticated_get(path: str, user: dict) -> object:
    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=user,
    ):
        return client.get(path)


def teardown_function() -> None:
    app.dependency_overrides.clear()


def test_post_schedule_slots_requires_team_id_before_writing() -> None:
    db = MagicMock()
    _override_auth_and_db(db)
    payload = dict(VALID_SLOT_PAYLOAD)
    payload.pop("team_id")

    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ):
        response = client.post(
            "/api/schedule/slots",
            json=payload,
            headers={"Origin": "https://app.test"},
        )

    assert response.status_code == 422
    db.table.assert_not_called()


def test_post_schedule_slots_requires_origin_or_referer_before_writing() -> None:
    db = MagicMock()
    _override_auth_and_db(db)

    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ):
        response = client.post("/api/schedule/slots", json=VALID_SLOT_PAYLOAD)

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "CSRF_REJECTED"
    assert response.json()["detail"]["message"] == "Request origin is required"
    db.table.assert_not_called()


class _NextShiftChain:
    def __init__(self, data: list[dict]) -> None:
        self.data = data

    def select(self, *args, **kwargs):
        return self

    def eq(self, *args, **kwargs):
        return self

    def gte(self, *args, **kwargs):
        return self

    def is_(self, *args, **kwargs):
        return self

    def limit(self, *args, **kwargs):
        return self

    def order(self, *args, **kwargs):
        return self

    def execute(self):
        response = MagicMock()
        response.data = self.data
        return response


DOCTOR = {
    "user_id": "20000000-0000-0000-0000-000000000001",
    "email": "doctor@test.com",
    "role": "doctor",
    "hospital_id": MANAGER["hospital_id"],
}


def _next_shift_db(slots: list[dict]) -> MagicMock:
    db = MagicMock()
    tables = {
        "hospitals": [{"timezone": "America/Sao_Paulo"}],
        "schedule_slots": slots,
        "hospital_teams": [
            {
                "id": "10000000-0000-0000-0000-000000000001",
                "name": "UTI",
                "sector_id": "40000000-0000-0000-0000-000000000001",
            }
        ],
        "hospital_sectors": [
            {
                "id": "40000000-0000-0000-0000-000000000001",
                "name": "Terapia intensiva",
            }
        ],
        # Shift hours are hospital configuration now, so the windows these tests
        # assert against are declared here instead of being implied by a constant.
        "hospital_shifts": [
            {
                "id": "60000000-0000-0000-0000-000000000001",
                "key": "morning",
                "start_time": "07:00:00",
                "end_time": "13:00:00",
                "position": 0,
            },
            {
                "id": "60000000-0000-0000-0000-000000000002",
                "key": "afternoon",
                "start_time": "13:00:00",
                "end_time": "19:00:00",
                "position": 1,
            },
            {
                "id": "60000000-0000-0000-0000-000000000003",
                "key": "night",
                "start_time": "19:00:00",
                "end_time": "07:00:00",
                "position": 2,
            },
        ],
    }
    db.table.side_effect = lambda name: _NextShiftChain(tables.get(name, []))
    return db


class _FrozenDateTime(datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 7, 19, 14, 0, tzinfo=ZoneInfo("America/Sao_Paulo"))
        return value.astimezone(tz) if tz else value


class _ExactStartDateTime(datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 7, 19, 13, 0, tzinfo=ZoneInfo("America/Sao_Paulo"))
        return value.astimezone(tz) if tz else value


def test_next_shift_uses_future_published_slots_and_canonical_order() -> None:
    db = _next_shift_db(
        [
            {
                "id": "50000000-0000-0000-0000-000000000001",
                "slot_date": "2026-07-20",
                "shift": "morning",
                "team_id": "10000000-0000-0000-0000-000000000001",
            },
            {
                "id": "50000000-0000-0000-0000-000000000002",
                "slot_date": "2026-07-19",
                "shift": "night",
                "team_id": "10000000-0000-0000-0000-000000000001",
            },
            {
                "id": "50000000-0000-0000-0000-000000000003",
                "slot_date": "2026-07-19",
                "shift": "morning",
                "team_id": None,
            },
        ]
    )
    _override_auth_and_db(db)
    app.dependency_overrides[get_current_user] = lambda: DOCTOR

    with patch("api.routes.schedule.datetime", _FrozenDateTime):
        response = _authenticated_get("/api/schedule/my-next-shift", DOCTOR)

    assert response.status_code == 200
    assert response.json() == {
        "slot": {
            "id": "50000000-0000-0000-0000-000000000002",
            "slot_date": "2026-07-19",
            "shift": "night",
            "team": {
                "id": "10000000-0000-0000-0000-000000000001",
                "name": "UTI",
            },
            "sector": {
                "id": "40000000-0000-0000-0000-000000000001",
                "name": "Terapia intensiva",
            },
        }
    }


def test_next_shift_excludes_slot_at_exact_start_time() -> None:
    db = _next_shift_db(
        [
            {
                "id": "50000000-0000-0000-0000-000000000004",
                "slot_date": "2026-07-19",
                "shift": "afternoon",
                "team_id": None,
            }
        ]
    )
    _override_auth_and_db(db)
    app.dependency_overrides[get_current_user] = lambda: DOCTOR

    with patch("api.routes.schedule.datetime", _ExactStartDateTime):
        response = _authenticated_get("/api/schedule/my-next-shift", DOCTOR)

    assert response.status_code == 200
    assert response.json() == {"slot": None}


def test_next_shift_requires_doctor_role() -> None:
    _override_auth_and_db(MagicMock())
    app.dependency_overrides[get_current_user] = lambda: MANAGER

    response = _authenticated_get("/api/schedule/my-next-shift", MANAGER)

    assert response.status_code == 403
