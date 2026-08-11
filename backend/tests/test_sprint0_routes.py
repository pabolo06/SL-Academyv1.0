"""
Integration tests for Sprint 0 route additions.
Tests rate limiting, idempotency, auth refresh, and profile update endpoints.

Follows the same patterns as test_rostering_routes.py:
  - Patch middleware.auth.session_manager.get_session to inject a fake session
  - Override FastAPI dependencies via app.dependency_overrides
  - Use TestClient with raise_server_exceptions=False
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from unittest.mock import MagicMock, patch  # noqa: E402

# ── App import (patch DB so create_client is never called) ───────────────────

with patch("core.database.Database") as _mD:
    _mD.get_client.return_value = MagicMock()
    _mD.get_anon_client.return_value = MagicMock()
    from fastapi.testclient import TestClient
    from main import app

from core.database import get_db  # noqa: E402
from utils.session import get_current_user  # noqa: E402

# ── Fake session users ────────────────────────────────────────────────────────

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
    return [
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    ]


def _override_user(user: dict):
    app.dependency_overrides[get_current_user] = lambda: user


def _override_db(mock_db=None):
    db = mock_db if mock_db is not None else MagicMock()
    app.dependency_overrides[get_db] = lambda: db
    return db


def _clear_overrides():
    app.dependency_overrides.clear()


client = TestClient(app, raise_server_exceptions=False)


# ── S2.2.1 — Rate limit on swap create ───────────────────────────────────────


class TestRateLimitOnSwapCreate:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_rate_limit_on_swap_create(self):
        """POST /api/rostering/swaps returns 429 when the rate limiter dependency raises."""
        from fastapi import HTTPException

        _override_user(MOCK_DOCTOR)
        _override_db()

        # Override the rate-limit dependency directly so it raises 429
        from utils.rate_limiter import check_swap_request_rate_limit

        async def _raise_429():
            raise HTTPException(status_code=429, detail="Too many swap requests.")

        app.dependency_overrides[check_swap_request_rate_limit] = _raise_429

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/rostering/swaps",
                json={
                    "slot_id": "00000000-0000-0000-0000-000000000001",
                    "target_doctor_id": "00000000-0000-0000-0000-000000000002",
                },
            )

        assert resp.status_code == 429


# ── S2.2.2 — Idempotency on approve (cached response) ────────────────────────


class TestIdempotencyOnApprove:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_idempotency_on_approve_cached(self):
        """The legacy approval alias returns 410 before idempotency processing."""
        _override_user(MOCK_MANAGER)
        _override_db()

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(
                "/api/rostering/swaps/00000000-0000-0000-0000-000000000010/approve",
                headers={"Idempotency-Key": "idem-key-abc"},
            )

        assert resp.status_code == 410


# ── S2.2.3 — Auth refresh returns ok ─────────────────────────────────────────


class TestAuthRefresh:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_auth_refresh_returns_ok(self):
        """POST /api/auth/refresh with valid session returns 200 {"ok": True}."""
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "utils.session.session_manager.refresh_session", return_value=True
            ), patch("api.routes.auth.issue_csrf_token", return_value="csrf-test"):
                resp = client.post("/api/auth/refresh")

        assert resp.status_code == 200
        assert resp.json() == {"ok": True}

    def test_auth_refresh_401_on_no_session(self):
        """POST /api/auth/refresh with no/expired session returns 401."""
        with patch("utils.session.session_manager.refresh_session", return_value=False):
            resp = client.post("/api/auth/refresh")

        assert resp.status_code == 401


class TestLoginValidation:
    def test_login_aliases_return_400_for_invalid_payload(self):
        for path in (
            "/api/auth/login",
            "/api/auth/login/medico",
            "/api/auth/login/gestor",
        ):
            response = client.post(path, json={})

            assert response.status_code == 400
            assert response.json()["detail"]["code"] == "REQUEST_VALIDATION_ERROR"


# ── S2.2.5 — Update profile endpoint ─────────────────────────────────────────


class TestUpdateProfile:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_update_profile_endpoint(self):
        """PATCH /api/auth/profile with display_name returns 200 {"ok": True}."""
        mock_db = MagicMock()
        mock_db.table.return_value.update.return_value.eq.return_value.execute.return_value = MagicMock(
            data=[{}]
        )
        _override_user(MOCK_DOCTOR)
        _override_db(mock_db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.patch(
                "/api/auth/profile",
                json={"display_name": "Dr. Test"},
            )

        assert resp.status_code == 200
        assert resp.json() == {"ok": True}
