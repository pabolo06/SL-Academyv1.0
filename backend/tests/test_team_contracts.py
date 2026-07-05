"""Tests for hospital team contracts and admin user team listing."""

import os
import sys
from typing import Any, Optional
from unittest.mock import MagicMock, patch

import pytest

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

from models.teams import HospitalTeamCreate, HospitalTeamUpdate  # noqa: E402


HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000099"
TEAM_ID = "10000000-0000-0000-0000-000000000001"
OTHER_TEAM_ID = "10000000-0000-0000-0000-000000000099"
DOCTOR_ID = "20000000-0000-0000-0000-000000000001"
UNASSIGNED_DOCTOR_ID = "20000000-0000-0000-0000-000000000002"
OTHER_DOCTOR_ID = "20000000-0000-0000-0000-000000000099"
MANAGER_ID = "30000000-0000-0000-0000-000000000001"

MOCK_MANAGER = {
    "user_id": MANAGER_ID,
    "email": "manager@test.com",
    "role": "manager",
    "hospital_id": HOSPITAL_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}


class _Result:
    def __init__(self, data: list[dict]):
        self.data = data


class _Query:
    def __init__(self, table_name: str, rows: list[dict]):
        self.table_name = table_name
        self.rows = list(rows)
        self.filters: list[tuple[str, str, Any]] = []
        self.order_field: Optional[str] = None
        self.order_desc = False
        self.limit_count: Optional[int] = None
        self.selected_fields: Optional[list[str]] = None

    def select(self, fields: str = "*", **_kwargs):
        if fields != "*":
            self.selected_fields = [field.strip() for field in fields.split(",")]
        return self

    def eq(self, field: str, value: Any):
        self.filters.append(("eq", field, value))
        return self

    def is_(self, field: str, value: Any):
        self.filters.append(("is", field, value))
        return self

    def in_(self, field: str, values: list[Any]):
        self.filters.append(("in", field, set(values)))
        return self

    def order(self, field: str, desc: bool = False):
        self.order_field = field
        self.order_desc = desc
        return self

    def limit(self, count: int):
        self.limit_count = count
        return self

    def execute(self):
        rows = self.rows
        for operator, field, value in self.filters:
            if operator == "eq":
                rows = [row for row in rows if row.get(field) == value]
            elif operator == "is" and value == "null":
                rows = [row for row in rows if row.get(field) is None]
            elif operator == "in":
                rows = [row for row in rows if row.get(field) in value]

        if self.order_field:
            rows = sorted(
                rows,
                key=lambda row: row.get(self.order_field) or "",
                reverse=self.order_desc,
            )
        if self.limit_count is not None:
            rows = rows[: self.limit_count]
        if self.selected_fields:
            rows = [
                {field: row.get(field) for field in self.selected_fields if field in row}
                for row in rows
            ]
        return _Result(rows)


class _FakeDb:
    def __init__(self):
        self.rows = {
            "profiles": [
                {
                    "id": DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "full_name": "Doctor Assigned",
                    "role": "doctor",
                    "is_focal_point": False,
                    "created_at": "2026-01-01T00:00:00",
                    "deleted_at": None,
                },
                {
                    "id": UNASSIGNED_DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "full_name": "Doctor Unassigned",
                    "role": "doctor",
                    "is_focal_point": False,
                    "created_at": "2026-01-02T00:00:00",
                    "deleted_at": None,
                },
                {
                    "id": MANAGER_ID,
                    "hospital_id": HOSPITAL_ID,
                    "full_name": "Manager",
                    "role": "manager",
                    "is_focal_point": False,
                    "created_at": "2026-01-03T00:00:00",
                    "deleted_at": None,
                },
                {
                    "id": OTHER_DOCTOR_ID,
                    "hospital_id": OTHER_HOSPITAL_ID,
                    "full_name": "Other Hospital Doctor",
                    "role": "doctor",
                    "is_focal_point": False,
                    "created_at": "2026-01-04T00:00:00",
                    "deleted_at": None,
                },
            ],
            "hospital_teams": [
                {
                    "id": TEAM_ID,
                    "hospital_id": HOSPITAL_ID,
                    "name": "Emergency",
                    "description": "Emergency team",
                    "is_active": True,
                    "deleted_at": None,
                },
                {
                    "id": OTHER_TEAM_ID,
                    "hospital_id": OTHER_HOSPITAL_ID,
                    "name": "Other Emergency",
                    "description": None,
                    "is_active": True,
                    "deleted_at": None,
                },
            ],
            "doctor_team_assignments": [
                {
                    "doctor_id": DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "team_id": TEAM_ID,
                    "is_primary": True,
                    "ended_at": None,
                },
                {
                    "doctor_id": OTHER_DOCTOR_ID,
                    "hospital_id": OTHER_HOSPITAL_ID,
                    "team_id": OTHER_TEAM_ID,
                    "is_primary": True,
                    "ended_at": None,
                },
            ],
        }

    def table(self, table_name: str):
        return _Query(table_name=table_name, rows=self.rows[table_name])

    def from_(self, table_name: str):
        return self.table(table_name)


def _client() -> TestClient:
    return TestClient(app, raise_server_exceptions=False)


def _auth_patches(user: dict):
    return (
        patch("middleware.auth.session_manager.get_session", return_value=user),
        patch("utils.session.session_manager.get_session", return_value=user),
    )


def _clear_state() -> None:
    app.dependency_overrides.clear()


class TestHospitalTeamSchemas:
    def test_team_create_rejects_hospital_id_from_body(self) -> None:
        with pytest.raises(ValueError):
            HospitalTeamCreate.model_validate({"name": "ER", "hospital_id": HOSPITAL_ID})

    def test_team_update_rejects_hospital_id_from_body(self) -> None:
        with pytest.raises(ValueError):
            HospitalTeamUpdate.model_validate({"is_active": False, "hospital_id": HOSPITAL_ID})

    def test_create_team_endpoint_rejects_hospital_id_from_body(self) -> None:
        _clear_state()
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post(
                "/api/manager/teams",
                json={"name": "Emergency", "hospital_id": HOSPITAL_ID},
            )

        assert response.status_code == 422


class TestAdminUsersPrimaryTeam:
    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_list_users_includes_primary_team_for_doctors(self) -> None:
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1], patch("api.routes.admin.get_admin_db", return_value=_FakeDb()):
            response = _client().get("/api/admin/users")

        assert response.status_code == 200
        data = response.json()
        assert [user["id"] for user in data] == [DOCTOR_ID, UNASSIGNED_DOCTOR_ID, MANAGER_ID]
        assert data[0]["primary_team"] == {
            "id": TEAM_ID,
            "name": "Emergency",
            "description": "Emergency team",
            "is_active": True,
        }
        assert data[1]["primary_team"] is None
        assert data[2]["primary_team"] is None

    def test_list_users_filters_by_primary_team_inside_manager_hospital(self) -> None:
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1], patch("api.routes.admin.get_admin_db", return_value=_FakeDb()):
            response = _client().get(f"/api/admin/users?team_id={TEAM_ID}")

        assert response.status_code == 200
        assert response.json() == [
            {
                "id": DOCTOR_ID,
                "hospital_id": HOSPITAL_ID,
                "full_name": "Doctor Assigned",
                "role": "doctor",
                "is_focal_point": False,
                "created_at": "2026-01-01T00:00:00",
                "primary_team": {
                    "id": TEAM_ID,
                    "name": "Emergency",
                    "description": "Emergency team",
                    "is_active": True,
                },
            }
        ]

    def test_list_users_does_not_leak_other_hospital_team_filter(self) -> None:
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1], patch("api.routes.admin.get_admin_db", return_value=_FakeDb()):
            response = _client().get(f"/api/admin/users?team_id={OTHER_TEAM_ID}")

        assert response.status_code == 200
        assert response.json() == []
