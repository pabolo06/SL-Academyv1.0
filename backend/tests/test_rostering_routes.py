"""
Integration tests for /api/rostering/* routes using FastAPI TestClient.

Auth strategy:
  - Patch `middleware.auth.session_manager.get_session` to inject a fake session
    (bypasses SessionValidationMiddleware without touching cookies).
  - Override the `get_current_user` FastAPI dependency for the same reason.
  - For endpoints that also use `get_db`, override it with a MagicMock.

RosteringService is patched at `services.rostering_service.RosteringService`
because the route file imports it lazily inside the handler function.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from unittest.mock import AsyncMock, MagicMock, patch

# ── App import (patch DB so create_client is never called) ───────────────────

with patch("core.database.Database") as _mD:
    _mD.get_client.return_value = MagicMock()
    _mD.get_anon_client.return_value = MagicMock()
    from fastapi.testclient import TestClient
    from main import app

from core.database import get_db
from utils.session import get_current_user

# ── Fake session users ───────────────────────────────────────────────────────

MOCK_DOCTOR = {
    "user_id": "doc-1",
    "email": "doc@test.com",
    "role": "doctor",
    "hospital_id": "hosp-1",
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

MOCK_MANAGER = {
    "user_id": "mgr-1",
    "email": "mgr@test.com",
    "role": "manager",
    "hospital_id": "hosp-1",
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

# ── Helpers ───────────────────────────────────────────────────────────────────


def _auth_patches(user: dict):
    """
    Return a list of context-manager patches that together bypass auth for
    the given user (middleware + FastAPI dependency).
    """
    return [
        patch("middleware.auth.session_manager.get_session", return_value=user),
        patch("utils.session.session_manager.get_session", return_value=user),
    ]


def _override_user(user: dict):
    app.dependency_overrides[get_current_user] = lambda: user


def _override_db(mock_db=None):
    db = mock_db if mock_db is not None else MagicMock()
    app.dependency_overrides[get_db] = lambda: db
    return db


def _clear_overrides():
    app.dependency_overrides.clear()


# Create a single shared client
client = TestClient(app, raise_server_exceptions=False)


# ── GET /api/rostering/schedule ───────────────────────────────────────────────


class TestGetSchedule:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_get_schedule_doctor_own(self):
        """Doctor fetches own schedule — 200."""
        _override_user(MOCK_DOCTOR)
        _override_db()
        mock_slots = [
            {
                "slot_id": "s-1",
                "slot_date": "2026-05-10",
                "shift": "morning",
                "notes": None,
                "week_start": None,
            }
        ]
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.rostering_service.RosteringService") as MockSvc:
                MockSvc.return_value.get_doctor_schedule = AsyncMock(return_value=mock_slots)
                resp = client.get(
                    "/api/rostering/schedule",
                    params={
                        "doctor_id": "doc-1",
                        "start_date": "2026-05-01",
                        "end_date": "2026-05-31",
                    },
                )
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        assert data[0]["slot_id"] == "s-1"

    def test_get_schedule_doctor_other_forbidden(self):
        """Doctor requesting another doctor's schedule — 403."""
        _override_user(MOCK_DOCTOR)
        _override_db()
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.get(
                "/api/rostering/schedule",
                params={
                    "doctor_id": "doc-999",
                    "start_date": "2026-05-01",
                    "end_date": "2026-05-31",
                },
            )
        assert resp.status_code == 403

    def test_get_schedule_unauthorized(self):
        """No session — 401."""
        # No overrides or auth patches: middleware returns 401
        resp = client.get(
            "/api/rostering/schedule",
            params={"doctor_id": "doc-1", "start_date": "2026-05-01", "end_date": "2026-05-31"},
        )
        assert resp.status_code == 401


# ── GET /api/rostering/available-doctors ─────────────────────────────────────


class TestGetAvailableDoctors:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_get_available_doctors_valid(self):
        """Valid shift param — 200."""
        _override_user(MOCK_MANAGER)
        _override_db()
        mock_doctors = [{"doctor_id": "doc-2", "full_name": "Dr. Silva", "email": "silva@test.com"}]
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("services.rostering_service.RosteringService") as MockSvc:
                MockSvc.return_value.get_available_doctors = AsyncMock(return_value=mock_doctors)
                resp = client.get(
                    "/api/rostering/available-doctors",
                    params={"slot_date": "2026-05-10", "shift": "morning"},
                )
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        assert data[0]["doctor_id"] == "doc-2"

    def test_get_available_doctors_invalid_shift(self):
        """Invalid shift value — 400."""
        _override_user(MOCK_MANAGER)
        _override_db()
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.get(
                "/api/rostering/available-doctors",
                params={"slot_date": "2026-05-10", "shift": "brunch"},
            )
        assert resp.status_code == 400


# ── POST /api/rostering/swaps ─────────────────────────────────────────────────


class TestCreateSwap:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_create_swap_unauthorized(self):
        """No session — 401."""
        resp = client.post(
            "/api/rostering/swaps",
            json={
                "slot_id": "00000000-0000-0000-0000-000000000001",
                "target_doctor_id": "00000000-0000-0000-0000-000000000002",
            },
        )
        assert resp.status_code == 401


# ── GET /api/rostering/swaps ──────────────────────────────────────────────────


class TestListSwaps:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_list_swaps_doctor(self):
        """Doctor lists swap requests — 200."""
        mock_db = MagicMock()
        _override_user(MOCK_DOCTOR)
        _override_db(mock_db)

        exec_mock = MagicMock()
        exec_mock.data = []  # empty list is fine for a 200 check
        (
            mock_db.table.return_value.select.return_value.eq.return_value.or_.return_value.order.return_value.execute.return_value
        ) = exec_mock

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("api.routes.rostering._compute_has_priority", return_value=False):
                resp = client.get("/api/rostering/swaps")

        assert resp.status_code == 200
        assert isinstance(resp.json(), list)


# ── PATCH /api/rostering/swaps/{id}/approve ───────────────────────────────────


class TestApproveSwap:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_approve_swap_not_manager(self):
        """Doctor without priority cannot approve — 403."""
        mock_db = MagicMock()
        _override_user(MOCK_DOCTOR)
        _override_db(mock_db)

        swap_data = {
            "id": "00000000-0000-0000-0000-000000000010",
            "status": "pending",
            "slot_id": "00000000-0000-0000-0000-000000000001",
            "target_id": "00000000-0000-0000-0000-000000000002",
            "requester_id": "doc-1",
            "hospital_id": "hosp-1",
        }
        exec_mock = MagicMock()
        exec_mock.data = swap_data
        (
            mock_db.table.return_value.select.return_value.eq.return_value.single.return_value.execute.return_value
        ) = exec_mock

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("api.routes.rostering._compute_has_priority", return_value=False):
                resp = client.patch(
                    "/api/rostering/swaps/00000000-0000-0000-0000-000000000010/approve"
                )

        assert resp.status_code == 403


# ── PATCH /api/rostering/swaps/{id}/reject ────────────────────────────────────


class TestRejectSwap:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_reject_swap_not_manager(self):
        """Doctor cannot reject — require_role('manager') returns 403."""
        _override_user(MOCK_DOCTOR)
        _override_db()
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.patch("/api/rostering/swaps/00000000-0000-0000-0000-000000000010/reject")
        assert resp.status_code == 403


# ── New tests added to fill critical gaps ─────────────────────────────────────


class TestApproveSwapExists:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_approve_swap_exists(self):
        """Manager successfully approves a pending swap — 200 with status approved."""
        mock_db = MagicMock()
        _override_user(MOCK_MANAGER)
        _override_db(mock_db)

        swap_data = {
            "id": "00000000-0000-0000-0000-000000000010",
            "status": "PENDING_MANAGER",
            "slot_id": "00000000-0000-0000-0000-000000000001",
            "target_id": "00000000-0000-0000-0000-000000000002",
            "requester_id": "doc-1",
            "hospital_id": "hosp-1",
        }

        # First table call: fetch the swap (single)
        single_exec = MagicMock()
        single_exec.data = swap_data
        swap_table = MagicMock()
        (
            swap_table.select.return_value.eq.return_value.single.return_value.execute.return_value
        ) = single_exec

        mock_db.table.return_value = swap_table

        rpc_exec = MagicMock()
        rpc_exec.data = [{**swap_data, "status": "APPROVED_MANUAL"}]
        service_db = MagicMock()
        service_db.rpc.return_value.execute.return_value = rpc_exec

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("api.routes.rostering._compute_has_priority", return_value=False), patch(
                "api.routes.rostering.Database.get_client", return_value=service_db
            ):
                resp = client.patch(
                    "/api/rostering/swaps/00000000-0000-0000-0000-000000000010/approve"
                )

        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "APPROVED_MANUAL"
        service_db.rpc.assert_called_once()

    def test_approve_swap_atomic_conflict_returns_409(self):
        """Atomic RPC returning no rows means another request already processed it."""
        mock_db = MagicMock()
        _override_user(MOCK_MANAGER)
        _override_db(mock_db)

        swap_data = {
            "id": "00000000-0000-0000-0000-000000000010",
            "status": "PENDING_MANAGER",
            "slot_id": "00000000-0000-0000-0000-000000000001",
            "target_id": "00000000-0000-0000-0000-000000000002",
            "requester_id": "doc-1",
            "hospital_id": "hosp-1",
        }

        single_exec = MagicMock()
        single_exec.data = swap_data
        swap_table = MagicMock()
        swap_table.select.return_value.eq.return_value.single.return_value.execute.return_value = (
            single_exec
        )
        mock_db.table.return_value = swap_table

        rpc_exec = MagicMock()
        rpc_exec.data = []
        service_db = MagicMock()
        service_db.rpc.return_value.execute.return_value = rpc_exec

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("api.routes.rostering._compute_has_priority", return_value=False), patch(
                "api.routes.rostering.Database.get_client", return_value=service_db
            ):
                resp = client.patch(
                    "/api/rostering/swaps/00000000-0000-0000-0000-000000000010/approve"
                )

        assert resp.status_code == 409
        assert "already processed" in resp.json()["detail"]


class TestCreateSwapSelfSwap:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_request_shift_swap_self_swap_route(self):
        """POST /swaps with target_doctor_id == own user_id returns 400."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.rostering_service.RosteringService") as MockSvc:
                MockSvc.return_value.request_shift_swap = AsyncMock(
                    return_value={"error": "You cannot swap a slot with yourself."}
                )
                resp = client.post(
                    "/api/rostering/swaps",
                    json={
                        "slot_id": "00000000-0000-0000-0000-000000000001",
                        "target_doctor_id": "00000000-0000-0000-0000-000000000001",
                    },
                )

        assert resp.status_code == 400
