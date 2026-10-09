"""Regression tests for manager-only role restrictions."""

import os
import sys
from typing import Any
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

with patch("core.database.Database") as _mock_database:
    _mock_database.get_client.return_value = MagicMock()
    _mock_database.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient  # noqa: E402
    from main import app  # noqa: E402


MOCK_DOCTOR = {
    "user_id": "doc-role-1",
    "email": "doctor@test.com",
    "role": "doctor",
    "hospital_id": "hospital-1",
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}


def _client() -> TestClient:
    """Create a TestClient that returns HTTP 500 responses instead of raising."""
    return TestClient(app, raise_server_exceptions=False)


def _auth_patches(user: dict) -> tuple[Any, Any]:
    """Patch session managers used by middleware and request dependencies."""
    return (
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    )


def _clear_state() -> None:
    """Clear FastAPI dependency overrides between tests."""
    app.dependency_overrides.clear()


class TestDoctorRoleRestrictions:
    """Doctors must not access manager-only Watcher and Occupational surfaces."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_doctor_cannot_list_watcher_alerts(self) -> None:
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            response = _client().get("/api/watcher/alerts")

        assert response.status_code == 403

    def test_burnout_endpoints_were_retired(self) -> None:
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            client = _client()
            alerts = client.get("/api/occupational/alerts")
            scan = client.post("/api/occupational/scan/burnout")

        assert alerts.status_code == 404
        assert scan.status_code == 404

    def test_doctor_cannot_list_micro_learning(self) -> None:
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            response = _client().get("/api/occupational/micro-learning")

        assert response.status_code == 403

    def test_doctor_lists_only_own_micro_learning_tasks(self) -> None:
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.occupational.micro_learning_service.pending_tasks_for_doctor",
                return_value=[{"id": "task-1", "track_id": "t-1", "status": "pending"}],
            ) as pending:
                response = _client().get("/api/occupational/micro-learning/mine")

        assert response.status_code == 200
        assert response.json()["count"] == 1
        pending.assert_called_once_with(
            hospital_id="hospital-1", doctor_id="doc-role-1"
        )

    def test_manager_cannot_use_the_doctor_micro_learning_listing(self) -> None:
        manager = {**MOCK_DOCTOR, "user_id": "mgr-role-1", "role": "manager"}
        patches = _auth_patches(manager)
        with patches[0], patches[1]:
            response = _client().get("/api/occupational/micro-learning/mine")

        assert response.status_code == 403
