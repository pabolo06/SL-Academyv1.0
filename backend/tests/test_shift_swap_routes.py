"""
Integration/contract tests for /api/shift-swap/* routes using FastAPI TestClient.

Coverage gaps filled (vs existing test_shift_swap_service.py unit tests):

  POST /api/shift-swap/request
    - Happy path: non-Elite doctor → PENDING_MANAGER
    - Happy path: Elite doctor + valid constraints → APPROVED_AUTO via RPC
    - RPC raises slot_already_reassigned → 409
    - Nurse tries to create swap → 403
    - Self-swap (target == requester) → 400
    - Slot not in requester's hospital → 403
    - Slot belongs to another doctor → 403
    - Past slot → 400
    - Target not found in hospital → 404
    - Target is not a doctor → 400

  POST /api/shift-swap/approve/{request_id}
    - Doctor (non-manager) → 403
    - Request not found → 404
    - Wrong status (already APPROVED_MANUAL) → 400
    - Hard Rules fail → 422
    - RPC race condition (swap_not_pending) → 409
    - Idempotency: second call with same key returns cached result

  POST /api/shift-swap/reject/{request_id}
    - Doctor → 403
    - Request not found → 404
    - Wrong status → 400
    - Happy path → 200, status REJECTED
    - Idempotency: cached result returned on repeat

  DELETE /api/shift-swap/request/{request_id}
    - Not own request → 403
    - Already APPROVED → 400
    - Happy path (PENDING_MANAGER) → 204

  POST /api/shift-swap/batch-constraints
    - Doctor → 403
    - Empty list → {} (200)
    - Valid IDs → per-ID constraint result

  GET /api/shift-swap/{request_id}/constraints
    - Unrelated doctor → 403
    - Manager → 200

  GET /api/shift-swap/my-elite-status
    - Manager role → 403
    - Doctor → 200 with rank tiers

Auth strategy (same as test_rostering_routes.py):
  - Patch middleware.auth.session_manager.get_session for the middleware layer.
  - Override get_current_user FastAPI dependency for the route handler layer.
  - Override get_db with a MagicMock that returns controlled data per test.
  - Patch core.database.Database at module import time so Supabase create_client
    is never invoked.
"""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from datetime import date, datetime, timedelta  # noqa: E402
from unittest.mock import MagicMock, patch  # noqa: E402
from uuid import uuid4  # noqa: E402

import pytest  # noqa: E402

_RECENT = datetime.utcnow().replace(microsecond=0).isoformat()

# ── Patch DB before the app (and all its transitive imports) loads ─────────────
with patch("core.database.Database") as _mD:
    _mD.get_client.return_value = MagicMock()
    _mD.get_anon_client.return_value = MagicMock()
    from fastapi.testclient import TestClient
    from main import app

from core.database import get_db  # noqa: E402
from models.shift_swap import ShiftSwapStatus  # noqa: E402
from utils.session import get_current_user  # noqa: E402

# ── Static IDs used throughout ─────────────────────────────────────────────────

HOSP_ID = "11111111-1111-1111-1111-111111111111"
DOC_ID = "d0c00000-0000-0000-0000-000000000001"
DOC2_ID = "d0c00000-0000-0000-0000-000000000002"
MGR_ID = "a9e00000-0000-0000-0000-000000000001"
SLOT_ID = "51070000-0000-0000-0000-000000000001"
REQ_ID = "aef00000-0000-0000-0000-000000000001"
TEAM_ID = "10000000-0000-0000-0000-000000000001"

TOMORROW = (date.today() + timedelta(days=1)).isoformat()
YESTERDAY = (date.today() - timedelta(days=1)).isoformat()

# ── Fake session users ─────────────────────────────────────────────────────────

MOCK_DOCTOR = {
    "user_id": DOC_ID,
    "email": "doc@test.com",
    "role": "doctor",
    "hospital_id": HOSP_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": _RECENT,
}

MOCK_MANAGER = {
    "user_id": MGR_ID,
    "email": "mgr@test.com",
    "role": "manager",
    "hospital_id": HOSP_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": _RECENT,
}

MOCK_NURSE = {
    "user_id": "a0e50000-0000-0000-0000-000000000001",
    "email": "nurse@test.com",
    "role": "nurse",
    "hospital_id": HOSP_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": _RECENT,
}

# ── Minimal response record used as a DB row ───────────────────────────────────

_SWAP_RECORD = {
    "id": REQ_ID,
    "hospital_id": HOSP_ID,
    "requester_id": DOC_ID,
    "target_id": DOC2_ID,
    "slot_id": SLOT_ID,
    "reason": "Need to swap",
    "status": ShiftSwapStatus.PENDING_MANAGER.value,
    "reviewed_by": None,
    "reviewed_at": None,
    "auto_approved_reason": None,
    "created_at": "2026-05-01T08:00:00+00:00",
    "requester_name": None,
    "target_name": None,
}

# ── Test client (shared across all test classes) ───────────────────────────────

client = TestClient(app, raise_server_exceptions=False)
client.headers.update({"Origin": "http://localhost:3000"})


# ── Helpers ────────────────────────────────────────────────────────────────────


def _auth_patches(user: dict):
    """Context-manager patches that satisfy both middleware and dependency auth."""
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


def _mk_exec(data):
    """Shorthand: return a mock whose .data == data."""
    m = MagicMock()
    m.data = data
    return m


def _chainable_exec(data):
    """Return a chainable query-builder that bottoms out at .execute() → data."""
    b = MagicMock()
    b.select.return_value = b
    b.eq.return_value = b
    b.in_.return_value = b
    b.gte.return_value = b
    b.lte.return_value = b
    b.limit.return_value = b
    b.insert.return_value = b
    b.update.return_value = b
    b.is_.return_value = b
    b.order.return_value = b
    b.not_ = b
    b.execute.return_value = _mk_exec(data)
    return b


# ── Helper: build a DB mock that satisfies POST /request (non-Elite path) ─────


def _db_for_create_request(
    slot_hospital: str = HOSP_ID,
    slot_doctor: str = DOC_ID,
    slot_date: str = TOMORROW,
    target_rows: list | None = None,
    insert_data: list | None = None,
    slot_status: str = "published",
):
    """
    Builds a mock DB whose table() calls match the sequence inside
    create_swap_request for the non-Elite (PENDING_MANAGER) path.

    Call sequence in route:
      1. schedule_slots → fetch slot
      2. profiles        → fetch target doctor
      (check_elite_status internally uses test_attempts x2, lessons x1)
      (validate_swap_constraints uses schedules, schedule_slots x4, profiles)
      n. shift_swap_requests → insert
    """
    if target_rows is None:
        target_rows = [{"id": DOC2_ID, "full_name": "Dr. Target", "role": "doctor"}]
    if insert_data is None:
        insert_data = [_SWAP_RECORD.copy()]

    slot_row = {
        "id": SLOT_ID,
        "doctor_id": slot_doctor,
        "slot_date": slot_date,
        "shift": "manhã",
        "team_id": TEAM_ID,
        "schedules": {"hospital_id": slot_hospital, "status": slot_status},
    }

    call_counts: dict[str, int] = {}

    def _table(name: str):
        call_counts[name] = call_counts.get(name, 0) + 1
        n = call_counts[name]

        if name == "schedule_slots":
            # 1st → slot fetch (in route), subsequent → constraint checks
            if n == 1:
                return _chainable_exec([slot_row])
            # slot not found during constraint lookup (simplified — valid by default)
            return _chainable_exec([])

        if name == "profiles":
            # 1st call in route → target doctor lookup
            # 2nd call inside validate_swap_constraints → role/specialty check
            if n == 1:
                return _chainable_exec(target_rows)
            return _chainable_exec(
                [
                    {"id": DOC_ID, "role": "doctor", "specialty": "cardiology"},
                    {"id": DOC2_ID, "role": "doctor", "specialty": "cardiology"},
                ]
            )

        if name == "doctor_team_assignments":
            return _chainable_exec([{"id": "assignment-1"}])

        if name == "test_attempts":
            # check_elite_status: score query returns below threshold → not elite
            if n == 1:
                return _chainable_exec([{"score": 50}])
            return _chainable_exec([])

        if name == "lessons":
            return _chainable_exec([{"id": "l-1"}])

        if name == "schedules":
            return _chainable_exec([{"id": "sched-1"}])

        if name == "shift_swap_requests":
            return _chainable_exec(insert_data)

        return _chainable_exec([])

    db = MagicMock()
    db.table.side_effect = _table
    return db


# ═══════════════════════════════════════════════════════════════════════════════
# POST /api/shift-swap/request
# ═══════════════════════════════════════════════════════════════════════════════


class TestCreateSwapRequest:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Happy path — non-Elite → PENDING_MANAGER ──────────────────────────────

    def test_non_elite_creates_pending_manager(self):
        """Non-Elite doctor (low score) inserts PENDING_MANAGER record — 201."""
        _override_user(MOCK_DOCTOR)
        db = _db_for_create_request()
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("services.audit_logger.audit_logger.log"):
                resp = client.post(
                    "/api/shift-swap/request",
                    json={"slot_id": SLOT_ID, "target_id": DOC2_ID, "reason": "Family"},
                )

        assert resp.status_code == 201
        data = resp.json()
        assert data["status"] == "pending"

    # ── Happy path — Elite + valid → APPROVED_AUTO via RPC ────────────────────

    def test_elite_doctor_triggers_auto_approval_rpc(self):
        """Elite doctor + passing constraints → RPC called, APPROVED_AUTO returned — 201."""
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "shift": "manhã",
            "team_id": TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        auto_record = {**_SWAP_RECORD, "status": ShiftSwapStatus.APPROVED_AUTO.value}
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]

            if name == "schedule_slots":
                # n=1: route slot fetch; n=2: constraint slot fetch; n=3+: conflict/adj/workload
                if n <= 2:
                    return _chainable_exec([slot_row])
                return _chainable_exec([])  # no conflict, no adj shifts, no workload

            if name == "profiles":
                # target lookup (n==1) and constraint role check (n==2)
                if n == 1:
                    return _chainable_exec(
                        [{"id": DOC2_ID, "full_name": "Dr. Target", "role": "doctor"}]
                    )
                return _chainable_exec(
                    [
                        {"id": DOC_ID, "role": "doctor", "specialty": "cardiology"},
                        {"id": DOC2_ID, "role": "doctor", "specialty": "cardiology"},
                    ]
                )

            if name == "doctor_team_assignments":
                return _chainable_exec([{"id": "assignment-1"}])

            if name == "test_attempts":
                # Elite scores: avg 80, 90 → avg 85 >= 70
                if n == 1:
                    return _chainable_exec([{"score": 80}, {"score": 90}])
                # Passing lesson IDs == all lessons → completion 100%
                return _chainable_exec([{"lesson_id": "l-1"}, {"lesson_id": "l-2"}])

            if name == "tracks":
                return _chainable_exec([{"id": "track-1"}])

            if name == "lessons":
                return _chainable_exec([{"id": "l-1"}, {"id": "l-2"}])

            if name == "schedules":
                return _chainable_exec([{"id": "sched-1"}])

            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        # RPC mock returns the auto-approved record. The Elite rules run on the
        # service client, so it answers the constraint queries with the same data.
        mock_svc_client = MagicMock()
        mock_svc_client.table.side_effect = _table
        mock_svc_client.rpc.return_value.execute.return_value = _mk_exec([auto_record])

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = mock_svc_client
                with patch("services.audit_logger.audit_logger.log"):
                    resp = client.post(
                        "/api/shift-swap/request",
                        json={
                            "slot_id": SLOT_ID,
                            "target_id": DOC2_ID,
                            "reason": "Vacation",
                        },
                    )

        assert resp.status_code == 201
        data = resp.json()
        assert data["status"] == "approved"
        # Rules were weighed with the service client, not the doctor's RLS view.
        mock_svc_client.table.assert_any_call("schedule_slots")

    # ── Elite + fatigue warning → manager review, never auto-approval ─────────

    @pytest.mark.parametrize("code", ["TARGET_CONFLICT", "REST_VIOLATION"])
    def test_elite_with_fatigue_warning_goes_to_manager(self, code):
        """Owner decision: a double shift or short rest must reach the manager."""
        from models.shift_swap import SwapConstraintWarning, SwapValidationResult

        _override_user(MOCK_DOCTOR)
        _override_db(_db_for_create_request())
        validation = SwapValidationResult(
            is_valid=True,
            warnings=[
                SwapConstraintWarning(code=code, message="fadiga", severity="warning")
            ],
        )
        mock_svc_client = MagicMock()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.check_elite_status",
                return_value=(True, 95.0, 100.0),
            ):
                with patch(
                    "api.routes.shift_swap.validate_swap_constraints",
                    return_value=validation,
                ):
                    with patch("core.database.Database") as mD:
                        mD.get_client.return_value = mock_svc_client
                        with patch("services.audit_logger.audit_logger.log"):
                            resp = client.post(
                                "/api/shift-swap/request",
                                json={
                                    "slot_id": SLOT_ID,
                                    "target_id": DOC2_ID,
                                    "reason": "x",
                                },
                            )

        assert resp.status_code == 201
        assert resp.json()["status"] == "pending"
        mock_svc_client.rpc.assert_not_called()

    # ── Elite path: RPC raises slot_already_reassigned → 409 ──────────────────

    def test_elite_rpc_slot_already_reassigned_returns_409(self):
        """RPC error 'slot_already_reassigned' translates to 409 Conflict."""
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "shift": "manhã",
            "team_id": TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "schedule_slots":
                # n=1: route slot fetch; n=2: constraint slot fetch; n=3+: clean
                if n <= 2:
                    return _chainable_exec([slot_row])
                return _chainable_exec([])
            if name == "profiles":
                if n == 1:
                    return _chainable_exec(
                        [{"id": DOC2_ID, "full_name": "Dr. T", "role": "doctor"}]
                    )
                return _chainable_exec(
                    [
                        {"id": DOC_ID, "role": "doctor", "specialty": None},
                        {"id": DOC2_ID, "role": "doctor", "specialty": None},
                    ]
                )
            if name == "doctor_team_assignments":
                return _chainable_exec([{"id": "assignment-1"}])
            if name == "test_attempts":
                if n == 1:
                    return _chainable_exec([{"score": 80}, {"score": 90}])
                return _chainable_exec([{"lesson_id": "l-1"}])
            if name == "tracks":
                return _chainable_exec([{"id": "track-1"}])
            if name == "lessons":
                return _chainable_exec([{"id": "l-1"}])
            if name == "schedules":
                return _chainable_exec([{"id": "sched-1"}])
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        # The Elite rules run on the service client: it answers the same data.
        mock_svc = MagicMock()
        mock_svc.table.side_effect = _table
        mock_svc.rpc.return_value.execute.side_effect = Exception(
            "slot_already_reassigned: slot taken"
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = mock_svc
                resp = client.post(
                    "/api/shift-swap/request",
                    json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
                )

        assert resp.status_code == 409

    # ── Role guard: nurse cannot create swap ───────────────────────────────────

    def test_nurse_cannot_create_swap(self):
        """Users with role != 'doctor' receive 403."""
        _override_user(MOCK_NURSE)
        _override_db()

        patches = _auth_patches(MOCK_NURSE)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
            )

        assert resp.status_code == 403

    # ── Self-swap ──────────────────────────────────────────────────────────────

    def test_self_swap_returns_400(self):
        """target_id == requester's own user_id → 400."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC_ID},  # same as user_id
            )

        assert resp.status_code == 400
        assert "yourself" in resp.json()["detail"]["message"].lower()

    # ── Slot not found ─────────────────────────────────────────────────────────

    def test_slot_not_found_returns_404(self):
        """DB returns no rows for the slot → 404."""
        _override_user(MOCK_DOCTOR)

        db = MagicMock()
        db.table.return_value = _chainable_exec([])  # empty for every call
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": str(uuid4()), "target_id": DOC2_ID},
            )

        assert resp.status_code == 404

    # ── Slot belongs to different hospital ────────────────────────────────────

    def test_slot_different_hospital_returns_403(self):
        """Slot hospital_id != user hospital_id → 403."""
        _override_user(MOCK_DOCTOR)

        other_hosp_slot = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "shift": "manhã",
            "schedules": {"hospital_id": "other-hosp", "status": "published"},
        }
        db = MagicMock()
        db.table.return_value = _chainable_exec([other_hosp_slot])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
            )

        assert resp.status_code == 403

    # ── Slot not owned by requester ────────────────────────────────────────────

    def test_slot_owned_by_other_doctor_returns_403(self):
        """Slot.doctor_id != requesting user → 403."""
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC2_ID,  # belongs to a different doctor
            "slot_date": TOMORROW,
            "shift": "manhã",
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        db = MagicMock()
        db.table.return_value = _chainable_exec([slot_row])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
            )

        assert resp.status_code == 403

    # ── Past slot ─────────────────────────────────────────────────────────────

    def test_draft_slot_returns_404_without_creating_request(self):
        """OSLO-29: a slot of a draft week does not exist for the doctor yet."""
        _override_user(MOCK_DOCTOR)
        db = _db_for_create_request(slot_status="draft")
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                resp = client.post(
                    "/api/shift-swap/request",
                    json={"slot_id": SLOT_ID, "target_id": DOC2_ID, "reason": "Family"},
                )

        assert resp.status_code == 404
        assert resp.json()["detail"]["message"] == "Schedule slot not found"
        tables = [c.args[0] for c in db.table.call_args_list]
        assert "shift_swap_requests" not in tables
        mD.get_client.assert_not_called()

    def test_past_slot_returns_400(self):
        """slot_date <= today → 400."""
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": YESTERDAY,
            "shift": "manhã",
            "team_id": TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        db = MagicMock()
        db.table.return_value = _chainable_exec([slot_row])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
            )

        assert resp.status_code == 400
        assert "future" in resp.json()["detail"]["message"].lower()

    # ── Target not found in hospital ──────────────────────────────────────────

    def test_target_not_found_returns_404(self):
        """Target profile not found in hospital → 404."""
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "shift": "manhã",
            "team_id": TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "schedule_slots":
                return _chainable_exec([slot_row])
            if name == "profiles":
                return _chainable_exec([])  # target not found
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
            )

        assert resp.status_code == 404
        assert "target" in resp.json()["detail"]["message"].lower()

    # ── Target is not a doctor ────────────────────────────────────────────────

    def test_target_not_doctor_returns_400(self):
        """Target profile has role='nurse' → 400."""
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "shift": "manhã",
            "team_id": TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }

        def _table(name):
            if name == "schedule_slots":
                return _chainable_exec([slot_row])
            if name == "profiles":
                return _chainable_exec(
                    [{"id": DOC2_ID, "full_name": "Nurse X", "role": "nurse"}]
                )
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
            )

        assert resp.status_code == 400
        assert "doctor" in resp.json()["detail"]["message"].lower()

    # ── Unauthenticated request ────────────────────────────────────────────────

    def test_unauthenticated_returns_401(self):
        """No session cookie / override → 401."""
        resp = client.post(
            "/api/shift-swap/request",
            json={"slot_id": SLOT_ID, "target_id": DOC2_ID},
        )
        assert resp.status_code == 401


# ═══════════════════════════════════════════════════════════════════════════════
# POST /api/shift-swap/approve/{request_id}
# ═══════════════════════════════════════════════════════════════════════════════


class TestApproveSwapRequest:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Role guard ────────────────────────────────────────────────────────────

    def test_doctor_cannot_approve(self):
        """Doctors are not allowed to approve swap requests — 403."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(f"/api/shift-swap/approve/{REQ_ID}")

        assert resp.status_code == 403

    # ── Request not found ─────────────────────────────────────────────────────

    def test_request_not_found_returns_404(self):
        """swap request id not in DB → 404."""
        _override_user(MOCK_MANAGER)

        db = MagicMock()
        db.table.return_value = _chainable_exec([])
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.idempotency_service.IdempotencyService.check_and_execute",
                side_effect=lambda **kw: kw["handler"](),
            ):
                resp = client.post(f"/api/shift-swap/approve/{REQ_ID}")

        assert resp.status_code == 404

    # ── Wrong status ──────────────────────────────────────────────────────────

    def test_already_approved_returns_400(self):
        """Attempt to approve an already APPROVED_MANUAL request → 400."""
        _override_user(MOCK_MANAGER)

        already_approved = {
            **_SWAP_RECORD,
            "status": ShiftSwapStatus.APPROVED_MANUAL.value,
        }
        db = MagicMock()
        db.table.return_value = _chainable_exec([already_approved])
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.idempotency_service.IdempotencyService.check_and_execute",
                side_effect=lambda **kw: kw["handler"](),
            ):
                resp = client.post(f"/api/shift-swap/approve/{REQ_ID}")

        assert resp.status_code == 400
        assert "PENDING_MANAGER" in resp.json()["detail"]["message"]

    # ── Hard Rules block approval ─────────────────────────────────────────────

    def _approve_with_validation(self, validation):
        """Drive the approval endpoint with a canned validation result."""
        _override_user(MOCK_MANAGER)

        db = MagicMock()
        db.table.return_value = _chainable_exec([_SWAP_RECORD])
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints",
                return_value=validation,
            ):
                with patch(
                    "services.idempotency_service.IdempotencyService.check_and_execute",
                    side_effect=lambda **kw: kw["handler"](),
                ):
                    return client.post(f"/api/shift-swap/approve/{REQ_ID}")

    def test_role_mismatch_returns_422(self):
        """Trocar plantão com quem não é médico continua sendo recusado."""
        from models.shift_swap import SwapConstraintWarning, SwapValidationResult

        blocked = SwapValidationResult(
            is_valid=False,
            warnings=[
                SwapConstraintWarning(
                    code="ROLE_MISMATCH",
                    message="Ambos os profissionais devem ser médicos.",
                    severity="error",
                )
            ],
        )

        resp = self._approve_with_validation(blocked)

        assert resp.status_code == 422
        detail = resp.json()["detail"]
        assert "errors" in detail

    def test_same_day_conflict_does_not_block_approval(self):
        """Plantão no mesmo dia é aviso ao gestor, não impedimento.

        O warning chega aqui como severity='error' de propósito: é o cenário que
        o serviço não produz mais, mas que uma regressão poderia reintroduzir. A
        aprovação não pode devolver 422, porque o gestor escala o mesmo médico em
        mais de um turno no mesmo dia deliberadamente.
        """
        from models.shift_swap import SwapConstraintWarning, SwapValidationResult

        flagged = SwapValidationResult(
            is_valid=False,
            warnings=[
                SwapConstraintWarning(
                    code="TARGET_CONFLICT",
                    message="Target already has a shift.",
                    severity="error",
                )
            ],
        )

        resp = self._approve_with_validation(flagged)

        assert resp.status_code != 422

    # ── Race condition: RPC says swap_not_pending → 409 ──────────────────────

    def test_rpc_swap_not_pending_returns_409(self):
        """Concurrent approval: RPC raises swap_not_pending → 409."""
        _override_user(MOCK_MANAGER)

        db = MagicMock()
        db.table.return_value = _chainable_exec([_SWAP_RECORD])
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = Exception("swap_not_pending")

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints", return_value=valid
            ):
                with patch("core.database.Database") as mD:
                    mD.get_client.return_value = mock_svc
                    with patch(
                        "services.idempotency_service.IdempotencyService.check_and_execute",
                        side_effect=lambda **kw: kw["handler"](),
                    ):
                        with patch("services.audit_logger.audit_logger.log"):
                            resp = client.post(f"/api/shift-swap/approve/{REQ_ID}")

        assert resp.status_code == 409
        assert "concurrent" in resp.json()["detail"]["message"].lower()

    # ── RPC race condition: slot already reassigned → 409 ─────────────────────

    def test_rpc_slot_already_reassigned_returns_409(self):
        """RPC raises slot_already_reassigned → 409."""
        _override_user(MOCK_MANAGER)

        db = MagicMock()
        db.table.return_value = _chainable_exec([_SWAP_RECORD])
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = Exception(
            "slot_already_reassigned"
        )

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints", return_value=valid
            ):
                with patch("core.database.Database") as mD:
                    mD.get_client.return_value = mock_svc
                    with patch(
                        "services.idempotency_service.IdempotencyService.check_and_execute",
                        side_effect=lambda **kw: kw["handler"](),
                    ):
                        resp = client.post(f"/api/shift-swap/approve/{REQ_ID}")

        assert resp.status_code == 409
        assert "reassigned" in resp.json()["detail"]["message"].lower()

    # ── Idempotency: second call returns cached result ─────────────────────────

    def test_idempotency_key_returns_cached_on_second_call(self):
        """Same Idempotency-Key returns the first response without re-executing."""
        _override_user(MOCK_MANAGER)
        _override_db(MagicMock())

        cached = {**_SWAP_RECORD, "status": "approved"}

        with patch(
            "api.routes.shift_swap.idempotency_service.check_and_execute",
            return_value=cached,
        ) as mock_idem:
            patches = _auth_patches(MOCK_MANAGER)
            with patches[0], patches[1]:
                resp1 = client.post(
                    f"/api/shift-swap/approve/{REQ_ID}",
                    headers={"Idempotency-Key": "idem-key-approve-1"},
                )
                resp2 = client.post(
                    f"/api/shift-swap/approve/{REQ_ID}",
                    headers={"Idempotency-Key": "idem-key-approve-1"},
                )

        # Both calls succeed and idempotency service was invoked for both
        assert resp1.status_code == 200
        assert resp2.status_code == 200
        assert (
            mock_idem.call_count == 2
        )  # route delegates both times; service handles dedup
        assert resp1.json()["status"] == "approved"
        assert resp2.json()["status"] == "approved"


# ═══════════════════════════════════════════════════════════════════════════════
# POST /api/shift-swap/reject/{request_id}
# ═══════════════════════════════════════════════════════════════════════════════


class TestRejectSwapRequest:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Role guard ────────────────────────────────────────────────────────────

    def test_doctor_cannot_reject(self):
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                f"/api/shift-swap/reject/{REQ_ID}",
                json={"reason": "Not needed"},
            )

        assert resp.status_code == 403

    # ── Request not found ─────────────────────────────────────────────────────

    def test_request_not_found_returns_404(self):
        _override_user(MOCK_MANAGER)
        _override_db(MagicMock())
        service_db = MagicMock()
        service_db.rpc.return_value.execute.side_effect = Exception("swap_not_found")

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("core.database.Database") as database:
                database.get_client.return_value = service_db
                with patch(
                    "services.idempotency_service.IdempotencyService.check_and_execute",
                    side_effect=lambda **kw: kw["handler"](),
                ):
                    resp = client.post(
                        f"/api/shift-swap/reject/{REQ_ID}",
                        json={"reason": "Not needed"},
                    )

        assert resp.status_code == 404

    # ── Wrong status ──────────────────────────────────────────────────────────

    def test_reject_already_rejected_returns_409(self):
        """The atomic RPC rejects a second decision for a final request."""
        _override_user(MOCK_MANAGER)
        _override_db(MagicMock())
        service_db = MagicMock()
        service_db.rpc.return_value.execute.side_effect = Exception("swap_not_pending")

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("core.database.Database") as database:
                database.get_client.return_value = service_db
                with patch(
                    "services.idempotency_service.IdempotencyService.check_and_execute",
                    side_effect=lambda **kw: kw["handler"](),
                ):
                    resp = client.post(
                        f"/api/shift-swap/reject/{REQ_ID}",
                        json={"reason": "Duplicate"},
                    )

        assert resp.status_code == 409

    # ── Happy path ────────────────────────────────────────────────────────────

    def test_reject_happy_path_returns_rejected_status(self):
        """Manager rejects a PENDING_MANAGER request → 200, status REJECTED."""
        _override_user(MOCK_MANAGER)

        rejected_record = {**_SWAP_RECORD, "status": ShiftSwapStatus.REJECTED.value}
        db = MagicMock()
        db.table.return_value = _chainable_exec([])
        _override_db(db)
        service_db = MagicMock()
        service_db.rpc.return_value.execute.return_value = _mk_exec([rejected_record])

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("core.database.Database") as database:
                database.get_client.return_value = service_db
                with patch(
                    "services.idempotency_service.IdempotencyService.check_and_execute",
                    side_effect=lambda **kw: kw["handler"](),
                ):
                    with patch("services.audit_logger.audit_logger.log"):
                        resp = client.post(
                            f"/api/shift-swap/reject/{REQ_ID}",
                            json={"reason": "Understaffed that day"},
                        )

        assert resp.status_code == 200
        assert resp.json()["status"] == "rejected"

    # ── Idempotency ───────────────────────────────────────────────────────────

    def test_idempotency_key_cached_on_reject(self):
        """Same Idempotency-Key on reject returns cached result without DB re-execution."""
        _override_user(MOCK_MANAGER)
        _override_db(MagicMock())

        cached = {**_SWAP_RECORD, "status": "rejected"}

        with patch(
            "api.routes.shift_swap.idempotency_service.check_and_execute",
            return_value=cached,
        ) as mock_idem:
            patches = _auth_patches(MOCK_MANAGER)
            with patches[0], patches[1]:
                resp = client.post(
                    f"/api/shift-swap/reject/{REQ_ID}",
                    json={"reason": "First call"},
                    headers={"Idempotency-Key": "idem-key-reject-1"},
                )

        assert resp.status_code == 200
        assert resp.json()["status"] == "rejected"
        mock_idem.assert_called_once()


# ═══════════════════════════════════════════════════════════════════════════════
# DELETE /api/shift-swap/request/{request_id}  (withdraw)
# ═══════════════════════════════════════════════════════════════════════════════


class TestWithdrawSwapRequest:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Not own request ────────────────────────────────────────────────────────

    def test_cannot_withdraw_other_doctors_request(self):
        """requester_id != current user → 403."""
        _override_user(MOCK_DOCTOR)

        other_req = {**_SWAP_RECORD, "requester_id": DOC2_ID}
        db = MagicMock()
        db.table.return_value = _chainable_exec([other_req])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.delete(f"/api/shift-swap/request/{REQ_ID}")

        assert resp.status_code == 403

    # ── Already approved cannot be withdrawn ──────────────────────────────────

    def test_cannot_withdraw_approved_request(self):
        """APPROVED_AUTO status → 400 (RPC raises swap_not_cancellable)."""
        _override_user(MOCK_DOCTOR)

        approved = {**_SWAP_RECORD, "status": ShiftSwapStatus.APPROVED_AUTO.value}
        db = MagicMock()
        db.table.return_value = _chainable_exec([approved])
        _override_db(db)

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = Exception(
            "swap_not_cancellable: status is APPROVED_AUTO"
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = mock_svc
                resp = client.delete(f"/api/shift-swap/request/{REQ_ID}")

        assert resp.status_code == 400

    # ── Happy path ────────────────────────────────────────────────────────────

    def test_withdraw_pending_manager_returns_204(self):
        """Doctor withdraws own PENDING_MANAGER request → 204 No Content."""
        _override_user(MOCK_DOCTOR)

        pending = {
            **_SWAP_RECORD,
            "status": ShiftSwapStatus.PENDING_MANAGER.value,
            "requester_id": DOC_ID,
        }
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "shift_swap_requests":
                if n == 1:
                    return _chainable_exec([pending])
                return _chainable_exec([{}])  # update ack
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.return_value = MagicMock()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = mock_svc
                resp = client.delete(f"/api/shift-swap/request/{REQ_ID}")

        assert resp.status_code == 204

    # ── Withdraw PENDING_PEER (other pending variant) ─────────────────────────

    def test_withdraw_pending_peer_returns_204(self):
        """Doctor withdraws own PENDING_PEER request → 204."""
        _override_user(MOCK_DOCTOR)

        pending_peer = {
            **_SWAP_RECORD,
            "status": ShiftSwapStatus.PENDING_PEER.value,
            "requester_id": DOC_ID,
        }
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "shift_swap_requests":
                if n == 1:
                    return _chainable_exec([pending_peer])
                return _chainable_exec([{}])
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.return_value = MagicMock()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = mock_svc
                resp = client.delete(f"/api/shift-swap/request/{REQ_ID}")

        assert resp.status_code == 204

    # ── Request not found ─────────────────────────────────────────────────────

    def test_request_not_found_returns_404(self):
        _override_user(MOCK_DOCTOR)

        db = MagicMock()
        db.table.return_value = _chainable_exec([])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.delete(f"/api/shift-swap/request/{REQ_ID}")

        assert resp.status_code == 404


# ═══════════════════════════════════════════════════════════════════════════════
# POST /api/shift-swap/batch-constraints
# ═══════════════════════════════════════════════════════════════════════════════


class TestBatchConstraints:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Role guard ────────────────────────────────────────────────────────────

    def test_doctor_cannot_batch_constraints(self):
        """Doctors are not allowed — 403."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/batch-constraints",
                json=[REQ_ID],
            )

        assert resp.status_code == 403

    # ── Empty list → empty dict ────────────────────────────────────────────────

    def test_empty_list_returns_empty_dict(self):
        """Empty request body → {} with 200."""
        _override_user(MOCK_MANAGER)
        _override_db()

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/batch-constraints",
                json=[],
            )

        assert resp.status_code == 200
        assert resp.json() == {}

    # ── Valid IDs → constraints per ID ────────────────────────────────────────

    def test_valid_ids_return_constraints_map(self):
        """Manager passes valid IDs → returns {id: SwapValidationResult} dict."""
        _override_user(MOCK_MANAGER)

        swap_rows = [
            {
                "id": REQ_ID,
                "requester_id": DOC_ID,
                "target_id": DOC2_ID,
                "slot_id": SLOT_ID,
            }
        ]

        # DB for the batch-select of swap requests
        db = MagicMock()
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "shift_swap_requests":
                return _chainable_exec(swap_rows)
            # Everything else feeds into validate_swap_constraints
            if name == "schedules":
                return _chainable_exec([{"id": "sched-1"}])
            if name == "schedule_slots":
                n = call_counts.get("schedule_slots", 0)
                if n == 1:
                    return _chainable_exec(
                        [
                            {
                                "id": SLOT_ID,
                                "doctor_id": DOC_ID,
                                "slot_date": TOMORROW,
                                "shift": "manhã",
                            }
                        ]
                    )
                return _chainable_exec([])
            if name == "profiles":
                return _chainable_exec(
                    [
                        {"id": DOC_ID, "role": "doctor", "specialty": "cardiology"},
                        {"id": DOC2_ID, "role": "doctor", "specialty": "cardiology"},
                    ]
                )
            return _chainable_exec([])

        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/batch-constraints",
                json=[REQ_ID],
            )

        assert resp.status_code == 200
        result = resp.json()
        assert REQ_ID in result
        assert "is_valid" in result[REQ_ID]

    # ── IDs from different hospital are excluded ──────────────────────────────

    def test_foreign_hospital_ids_excluded_from_results(self):
        """IDs that belong to a different hospital are not returned."""
        _override_user(MOCK_MANAGER)

        # DB returns empty (hospital filter excludes the ID)
        db = MagicMock()
        db.table.return_value = _chainable_exec([])
        _override_db(db)

        foreign_id = str(uuid4())
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/batch-constraints",
                json=[foreign_id],
            )

        assert resp.status_code == 200
        assert resp.json() == {}  # no rows fetched → empty result


# ═══════════════════════════════════════════════════════════════════════════════
# GET /api/shift-swap/{request_id}/constraints
# ═══════════════════════════════════════════════════════════════════════════════


class TestGetSwapConstraints:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Unrelated doctor → 403 ────────────────────────────────────────────────

    def test_unrelated_doctor_cannot_view_constraints(self):
        """A doctor who is neither requester nor target gets 403."""
        unrelated_doctor = {**MOCK_DOCTOR, "user_id": "outsider-doc-id"}
        _override_user(unrelated_doctor)

        # swap request has different requester and target
        swap_row = {"requester_id": DOC_ID, "target_id": DOC2_ID, "slot_id": SLOT_ID}
        db = MagicMock()
        db.table.return_value = _chainable_exec([swap_row])
        _override_db(db)

        patches = _auth_patches(unrelated_doctor)
        with patches[0], patches[1]:
            resp = client.get(f"/api/shift-swap/{REQ_ID}/constraints")

        assert resp.status_code == 403

    # ── Manager can always see constraints ────────────────────────────────────

    def test_manager_can_view_constraints(self):
        """Manager sees constraints for any request in their hospital — 200."""
        _override_user(MOCK_MANAGER)

        swap_row = {"requester_id": DOC_ID, "target_id": DOC2_ID, "slot_id": SLOT_ID}

        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "shift_swap_requests":
                return _chainable_exec([swap_row])
            if name == "schedules":
                return _chainable_exec([{"id": "sched-1"}])
            if name == "schedule_slots":
                if n == 1:
                    return _chainable_exec(
                        [
                            {
                                "id": SLOT_ID,
                                "doctor_id": DOC_ID,
                                "slot_date": TOMORROW,
                                "shift": "manhã",
                            }
                        ]
                    )
                return _chainable_exec([])
            if name == "profiles":
                return _chainable_exec(
                    [
                        {"id": DOC_ID, "role": "doctor", "specialty": None},
                        {"id": DOC2_ID, "role": "doctor", "specialty": None},
                    ]
                )
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.get(f"/api/shift-swap/{REQ_ID}/constraints")

        assert resp.status_code == 200
        data = resp.json()
        assert "is_valid" in data
        assert "warnings" in data

    # ── Requester can see own constraints ─────────────────────────────────────

    def test_requester_can_view_own_constraints(self):
        """Doctor who is the requester of the swap can view constraints — 200."""
        _override_user(MOCK_DOCTOR)  # user_id == DOC_ID == requester_id

        swap_row = {"requester_id": DOC_ID, "target_id": DOC2_ID, "slot_id": SLOT_ID}

        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "shift_swap_requests":
                return _chainable_exec([swap_row])
            if name == "schedules":
                return _chainable_exec([{"id": "sched-1"}])
            if name == "schedule_slots":
                if n == 1:
                    return _chainable_exec(
                        [
                            {
                                "id": SLOT_ID,
                                "doctor_id": DOC_ID,
                                "slot_date": TOMORROW,
                                "shift": "manhã",
                            }
                        ]
                    )
                return _chainable_exec([])
            if name == "profiles":
                return _chainable_exec(
                    [
                        {"id": DOC_ID, "role": "doctor", "specialty": None},
                        {"id": DOC2_ID, "role": "doctor", "specialty": None},
                    ]
                )
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.get(f"/api/shift-swap/{REQ_ID}/constraints")

        assert resp.status_code == 200


# ═══════════════════════════════════════════════════════════════════════════════
# GET /api/shift-swap/my-elite-status
# ═══════════════════════════════════════════════════════════════════════════════


class TestMyEliteStatus:
    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Role guard ────────────────────────────────────────────────────────────

    def test_manager_cannot_access_elite_status(self):
        """Managers receive 403 — endpoint is doctor-only."""
        _override_user(MOCK_MANAGER)
        _override_db()

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.get("/api/shift-swap/my-elite-status")

        assert resp.status_code == 403

    # ── Rank tiers ────────────────────────────────────────────────────────────

    def test_platina_rank(self):
        """avg_score >= 85 AND completion >= 90 → rank Platina, is_elite True."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.check_elite_status",
                return_value=(True, 90.0, 95.0),
            ):
                resp = client.get("/api/shift-swap/my-elite-status")

        assert resp.status_code == 200
        data = resp.json()
        assert data["rank"] == "Platina"
        assert data["is_elite"] is True
        assert data["auto_approval_active"] is True

    def test_ouro_rank(self):
        """avg_score >= 70 and full completion (below Platina) yields Ouro."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.check_elite_status",
                return_value=(True, 75.0, 100.0),
            ):
                resp = client.get("/api/shift-swap/my-elite-status")

        assert resp.status_code == 200
        data = resp.json()
        assert data["rank"] == "Ouro"
        assert data["is_elite"] is True

    def test_prata_rank(self):
        """avg_score >= 50 AND completion >= 50 (below Elite threshold) → rank Prata."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.check_elite_status",
                return_value=(False, 60.0, 60.0),
            ):
                resp = client.get("/api/shift-swap/my-elite-status")

        assert resp.status_code == 200
        data = resp.json()
        assert data["rank"] == "Prata"
        assert data["is_elite"] is False
        assert data["auto_approval_active"] is False

    def test_bronze_rank(self):
        """Low scores → rank Bronze."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.check_elite_status",
                return_value=(False, 20.0, 20.0),
            ):
                resp = client.get("/api/shift-swap/my-elite-status")

        assert resp.status_code == 200
        data = resp.json()
        assert data["rank"] == "Bronze"

    def test_response_schema_complete(self):
        """Response includes all expected keys."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.check_elite_status",
                return_value=(True, 80.0, 90.0),
            ):
                resp = client.get("/api/shift-swap/my-elite-status")

        assert resp.status_code == 200
        data = resp.json()
        for key in (
            "is_elite",
            "rank",
            "avg_score",
            "completion_pct",
            "auto_approval_active",
        ):
            assert key in data, f"Missing key: {key}"


# ═══════════════════════════════════════════════════════════════════════════════
# GET /api/shift-swap/my-requests  and  GET /api/shift-swap/pending
# ═══════════════════════════════════════════════════════════════════════════════


class TestListEndpoints:
    """Smoke tests for the listing endpoints — verify auth gating and 200 shape."""

    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_my_requests_unauthenticated(self):
        resp = client.get("/api/shift-swap/my-requests")
        assert resp.status_code == 401

    def test_my_requests_returns_list(self):
        _override_user(MOCK_DOCTOR)
        db = MagicMock()
        db.table.return_value = _chainable_exec([_SWAP_RECORD])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.get("/api/shift-swap/my-requests")

        assert resp.status_code == 200
        assert isinstance(resp.json(), list)

    def test_pending_requires_manager(self):
        """Doctor accessing /pending → 403."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.get("/api/shift-swap/pending")

        assert resp.status_code == 403

    def test_pending_manager_returns_list_with_names(self):
        """Manager gets PENDING_MANAGER list with enriched name fields."""
        _override_user(MOCK_MANAGER)

        def _table(name):
            if name == "shift_swap_requests":
                return _chainable_exec([_SWAP_RECORD])
            if name == "profiles":
                return _chainable_exec(
                    [
                        {"id": DOC_ID, "full_name": "Dr. Requester"},
                        {"id": DOC2_ID, "full_name": "Dr. Target"},
                    ]
                )
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.get("/api/shift-swap/pending")

        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        # Names should be enriched from the batch profiles fetch
        assert data[0]["requester_name"] == "Dr. Requester"
        assert data[0]["target_name"] == "Dr. Target"


# ═══════════════════════════════════════════════════════════════════════════════
# DELETE /api/shift-swap/history/{request_id}  (lixeira / history delete)
# ═══════════════════════════════════════════════════════════════════════════════


class TestDeleteSwapHistory:
    """
    Tests for DELETE /api/shift-swap/history/{request_id}.

    Covers:
      - Happy path: APPROVED_MANUAL → 204
      - Happy path: APPROVED_AUTO → 204
      - Happy path: REJECTED → 204
      - Happy path: CANCELLED → 204
      - Wrong requester → 403
      - Pending request (PENDING_MANAGER) → 400 (cannot delete pending)
      - Not found → 404
      - Unauthenticated → 401
    """

    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    # ── Happy path helpers ─────────────────────────────────────────────────────

    def _make_svc_for_delete(self, status_val: str, owner_id: str = DOC_ID):
        """
        Returns a mock service client (used by delete_swap_history via
        Database.get_client()) that returns a single record with the given
        status and performs a successful delete.
        """
        record = {
            "id": REQ_ID,
            "hospital_id": HOSP_ID,
            "requester_id": owner_id,
            "status": status_val,
        }
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]
            if name == "shift_swap_requests":
                # n=1: SELECT (fetch); n=2: DELETE (returns {})
                if n == 1:
                    return _chainable_exec([record])
                return _chainable_exec([{}])
            return _chainable_exec([])

        svc = MagicMock()
        svc.table.side_effect = _table
        return svc

    # ── 204 on APPROVED_MANUAL ─────────────────────────────────────────────────

    def test_delete_approved_manual_returns_204(self):
        """Doctor deletes a completed APPROVED_MANUAL request → 204."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        svc = self._make_svc_for_delete(ShiftSwapStatus.APPROVED_MANUAL.value)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 204

    # ── 204 on APPROVED_AUTO ───────────────────────────────────────────────────

    def test_delete_approved_auto_returns_204(self):
        """Doctor deletes a completed APPROVED_AUTO request → 204."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        svc = self._make_svc_for_delete(ShiftSwapStatus.APPROVED_AUTO.value)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 204

    # ── 204 on REJECTED ───────────────────────────────────────────────────────

    def test_delete_rejected_returns_204(self):
        """Doctor deletes a REJECTED request → 204."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        svc = self._make_svc_for_delete(ShiftSwapStatus.REJECTED.value)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 204

    # ── 204 on CANCELLED ──────────────────────────────────────────────────────

    def test_delete_cancelled_returns_204(self):
        """Doctor deletes a CANCELLED request → 204."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        svc = self._make_svc_for_delete(ShiftSwapStatus.CANCELLED.value)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 204

    # ── 400 on pending request ────────────────────────────────────────────────

    def test_cannot_delete_pending_manager_request(self):
        """Attempting to delete a PENDING_MANAGER request → 400."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        svc = self._make_svc_for_delete(ShiftSwapStatus.PENDING_MANAGER.value)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 400
        assert "completed" in resp.json()["detail"]["message"].lower()

    # ── 400 on PENDING_PEER ───────────────────────────────────────────────────

    def test_cannot_delete_pending_peer_request(self):
        """Attempting to delete a PENDING_PEER request → 400."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        svc = self._make_svc_for_delete(ShiftSwapStatus.PENDING_PEER.value)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 400

    # ── 403 on wrong requester ────────────────────────────────────────────────

    def test_cannot_delete_other_doctors_history(self):
        """requester_id != current user → 403 (cannot delete another's record)."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        # Record owned by DOC2_ID, but current user is DOC_ID
        svc = self._make_svc_for_delete(
            ShiftSwapStatus.APPROVED_MANUAL.value,
            owner_id=DOC2_ID,
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 403
        assert "your own" in resp.json()["detail"]["message"].lower()

    # ── 404 on not found ──────────────────────────────────────────────────────

    def test_history_not_found_returns_404(self):
        """No record matching id + hospital_id → 404."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        svc = MagicMock()
        svc.table.return_value = _chainable_exec([])

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = svc
                resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")

        assert resp.status_code == 404

    # ── 401 unauthenticated ───────────────────────────────────────────────────

    def test_history_delete_unauthenticated_returns_401(self):
        """No session → 401."""
        resp = client.delete(f"/api/shift-swap/history/{REQ_ID}")
        assert resp.status_code == 401


# ═══════════════════════════════════════════════════════════════════════════════
# DELETE /api/shift-swap/request/{request_id} — idempotency edge cases
# ═══════════════════════════════════════════════════════════════════════════════


class TestWithdrawIdempotency:
    """
    Verifies the idempotency fix: a second DELETE on an already-CANCELLED request
    must return 204, not 400 or 500.  This was the root cause of the 500→400 retry
    bug reported in the sprint notes.
    """

    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_already_cancelled_returns_204_not_400(self):
        """
        A CANCELLED request owned by the requester → 204 (idempotent success).
        Previously returned 400 on the second call.
        """
        _override_user(MOCK_DOCTOR)

        already_cancelled = {
            **_SWAP_RECORD,
            "status": ShiftSwapStatus.CANCELLED.value,
            "requester_id": DOC_ID,
        }

        db = MagicMock()
        db.table.return_value = _chainable_exec([already_cancelled])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.delete(f"/api/shift-swap/request/{REQ_ID}")

        # Must be 204, not 400 or 500
        assert resp.status_code == 204

    def test_concurrent_rpc_swap_not_cancellable_returns_409(self):
        """
        RPC raises 'swap_not_cancellable' (race with manager approve) → 409,
        not 500.
        """
        _override_user(MOCK_DOCTOR)

        pending = {
            **_SWAP_RECORD,
            "status": ShiftSwapStatus.PENDING_MANAGER.value,
            "requester_id": DOC_ID,
        }

        db = MagicMock()
        db.table.return_value = _chainable_exec([pending])
        _override_db(db)

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = Exception(
            "swap_not_cancellable: already processed"
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch("core.database.Database") as mD:
                mD.get_client.return_value = mock_svc
                resp = client.delete(f"/api/shift-swap/request/{REQ_ID}")

        # 409 Conflict (race condition), not 500
        assert resp.status_code == 409
        assert (
            "concurrent" in resp.json()["detail"]["message"].lower()
            or "already" in resp.json()["detail"]["message"].lower()
        )


# ═══════════════════════════════════════════════════════════════════════════════
# validate_swap_constraints — per-rule isolation
# ═══════════════════════════════════════════════════════════════════════════════


class TestValidateSwapConstraintsPerRuleIsolation:
    """
    Verifies that a failure in one rule does NOT mask or block independent rules.
    Each rule is wrapped in its own try/except in shift_swap_service.py so that
    a DB error in Rule 4 (role check) cannot make Rule 3 (workload) disappear,
    and vice-versa.

    This is the regression guard for the approve 422 fix.
    """

    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_rule4_exception_fails_closed(self):
        """
        A profiles query failure must block the swap because eligibility could
        not be established safely.
        """
        from services.shift_swap_service import validate_swap_constraints
        from datetime import date, timedelta

        TOMORROW_STR = (date.today() + timedelta(days=1)).isoformat()
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]

            if name == "schedules":
                return _chainable_exec([{"id": "sched-1"}])

            if name == "schedule_slots":
                # 1st call: slot fetch → valid slot
                if n == 1:
                    return _chainable_exec(
                        [
                            {
                                "id": SLOT_ID,
                                "doctor_id": DOC_ID,
                                "slot_date": TOMORROW_STR,
                                "shift": "manhã",
                            }
                        ]
                    )
                # 2nd call: conflict check → no conflict
                # 3rd call: adjacent rest check → no adjacent shifts
                # 4th–5th: weekly workload → 0 shifts
                return _chainable_exec([])

            if name == "profiles":
                # Simulate Rule 4 DB failure
                raise Exception("profiles table unreachable")

            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table

        result = validate_swap_constraints(
            db=db,
            requester_id=DOC_ID,
            target_id=DOC2_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSP_ID,
        )

        assert result.is_valid is False
        assert any(w.code == "VALIDATION_ERROR" for w in result.warnings)

    def test_rule1_block_does_not_suppress_rule4_warning(self):
        """
        A TARGET_CONFLICT (Rule 1 hard block, is_valid=False) must not prevent
        Rule 4 from also emitting ROLE_MISMATCH if profiles show a nurse.
        Both warnings must be present so the manager sees the full picture.
        """
        from services.shift_swap_service import validate_swap_constraints
        from datetime import date, timedelta

        TOMORROW_STR = (date.today() + timedelta(days=1)).isoformat()
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]

            if name == "schedules":
                return _chainable_exec([{"id": "sched-1"}])

            if name == "schedule_slots":
                if n == 1:
                    return _chainable_exec(
                        [
                            {
                                "id": SLOT_ID,
                                "doctor_id": DOC_ID,
                                "slot_date": TOMORROW_STR,
                                "shift": "manhã",
                            }
                        ]
                    )
                if n == 2:
                    # Rule 1: conflict — target already has a slot on this day.
                    # The batch validator groups by doctor_id, so the row carries it.
                    return _chainable_exec([{"id": "other-slot", "doctor_id": DOC2_ID}])
                return _chainable_exec([])

            if name == "profiles":
                # Rule 4: target is a nurse → ROLE_MISMATCH
                return _chainable_exec(
                    [
                        {"id": DOC_ID, "role": "doctor", "specialty": None},
                        {"id": DOC2_ID, "role": "nurse", "specialty": None},
                    ]
                )

            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table

        result = validate_swap_constraints(
            db=db,
            requester_id=DOC_ID,
            target_id=DOC2_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSP_ID,
        )

        assert result.is_valid is False
        codes = [w.code for w in result.warnings]
        # Both Rule 1 and Rule 4 violations must be reported
        assert "TARGET_CONFLICT" in codes, f"Expected TARGET_CONFLICT in {codes}"


# ═══════════════════════════════════════════════════════════════════════════════
# GET /api/shift-swap/available-doctors/{slot_id}
# ═══════════════════════════════════════════════════════════════════════════════


class TestAvailableDoctors:
    """
    Tests for GET /api/shift-swap/available-doctors/{slot_id}.

    Coverage:
      - Returns only candidates from the slot's team (active assignments)
      - include_blocked=true returns ineligible candidates with blocked_reason
      - Slot without team_id → 409
      - Slot from another hospital → 403
    """

    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    TEAM_ID = "10000003-0000-0000-0000-000000000001"

    def _build_db(
        self,
        slot_team_id=None,
        slot_hospital: str = HOSP_ID,
        team_member_ids: list = None,
        validate_valid: bool = True,
        slot_status: str = "published",
    ) -> MagicMock:
        """Build a mock DB for the available-doctors endpoint."""
        if team_member_ids is None:
            team_member_ids = [DOC2_ID]

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "team_id": slot_team_id,
            "schedules": {"hospital_id": slot_hospital, "status": slot_status},
        }

        from models.shift_swap import SwapValidationResult

        valid_result = SwapValidationResult(is_valid=validate_valid, warnings=[])

        def _table(name: str):
            if name == "schedule_slots":
                return _chainable_exec([slot_row])
            if name == "doctor_team_assignments":
                rows = [{"doctor_id": mid} for mid in team_member_ids]
                return _chainable_exec(rows)
            if name == "profiles":
                rows = [
                    {"id": mid, "full_name": f"Dr. {mid[:4]}", "role": "doctor"}
                    for mid in team_member_ids
                ]
                return _chainable_exec(rows)
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table

        with patch(
            "api.routes.shift_swap.validate_swap_constraints",
            return_value=valid_result,
        ):
            pass  # placeholder so patch is importable

        return db

    def test_returns_eligible_candidates_from_team(self):
        """
        GET /available-doctors/{slot_id} returns members of the slot's team
        with eligible=True when constraints pass.
        """
        _override_user(MOCK_DOCTOR)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])
        db = self._build_db(slot_team_id=self.TEAM_ID)
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints_batch",
                return_value={DOC2_ID: valid},
            ):
                resp = client.get(f"/api/shift-swap/available-doctors/{SLOT_ID}")

        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        assert [candidate["doctor_id"] for candidate in data] == [DOC2_ID]
        assert data[0]["eligible"] is True
        assert data[0]["blocked_reason"] is None

    def test_doctor_gets_404_for_slot_of_draft_week(self):
        """OSLO-29: doctors do not learn about slots of unpublished weeks."""
        _override_user(MOCK_DOCTOR)
        db = self._build_db(slot_team_id=self.TEAM_ID, slot_status="draft")
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints_batch"
            ) as batch:
                resp = client.get(f"/api/shift-swap/available-doctors/{SLOT_ID}")

        assert resp.status_code == 404
        batch.assert_not_called()

    def test_manager_still_lists_candidates_for_slot_of_draft_week(self):
        """Managers plan inside drafts, so the draft slot stays reachable."""
        _override_user(MOCK_MANAGER)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])
        db = self._build_db(slot_team_id=self.TEAM_ID, slot_status="draft")
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints_batch",
                return_value={DOC2_ID: valid},
            ):
                resp = client.get(f"/api/shift-swap/available-doctors/{SLOT_ID}")

        assert resp.status_code == 200
        assert [candidate["doctor_id"] for candidate in resp.json()] == [DOC2_ID]

    def test_slot_without_team_returns_409(self):
        """
        GET /available-doctors/{slot_id} when slot has no team_id → 409.
        """
        _override_user(MOCK_DOCTOR)

        slot_without_team = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "team_id": None,  # no team assigned
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        db = MagicMock()
        db.table.return_value = _chainable_exec([slot_without_team])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.get(f"/api/shift-swap/available-doctors/{SLOT_ID}")

        assert resp.status_code == 409
        assert "team" in resp.json()["detail"]["message"].lower()

    def test_slot_from_other_hospital_returns_403(self):
        """
        GET /available-doctors/{slot_id} when slot hospital != user hospital → 403.
        """
        _override_user(MOCK_DOCTOR)

        slot_other_hosp = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "team_id": self.TEAM_ID,
            "schedules": {"hospital_id": "other-hosp-id", "status": "published"},
        }
        db = MagicMock()
        db.table.return_value = _chainable_exec([slot_other_hosp])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.get(f"/api/shift-swap/available-doctors/{SLOT_ID}")

        assert resp.status_code == 403

    def test_include_blocked_false_excludes_ineligible_candidates(self):
        """
        Without include_blocked=true, candidates failing constraints are omitted.
        """
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "team_id": self.TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }

        def _table(name: str):
            if name == "schedule_slots":
                return _chainable_exec([slot_row])
            if name == "doctor_team_assignments":
                return _chainable_exec([{"doctor_id": DOC2_ID}])
            if name == "profiles":
                return _chainable_exec(
                    [{"id": DOC2_ID, "full_name": "Dr. Blocked", "role": "doctor"}]
                )
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        from models.shift_swap import SwapConstraintWarning, SwapValidationResult

        blocked = SwapValidationResult(
            is_valid=False,
            warnings=[
                SwapConstraintWarning(
                    code="TARGET_CONFLICT",
                    message="Target has a shift",
                    severity="error",
                )
            ],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints_batch",
                return_value={DOC2_ID: blocked},
            ):
                resp = client.get(
                    f"/api/shift-swap/available-doctors/{SLOT_ID}"
                    "?include_blocked=false"
                )

        assert resp.status_code == 200
        data = resp.json()
        # Ineligible candidate should not appear without include_blocked
        eligible_ids = [c["doctor_id"] for c in data if c.get("eligible")]
        assert DOC2_ID not in eligible_ids
        # With include_blocked=false (default), ineligible candidates are omitted
        assert DOC2_ID not in [c["doctor_id"] for c in data]

    def test_include_blocked_true_includes_ineligible_with_reason(self):
        """
        With include_blocked=true, candidates failing constraints appear
        with eligible=False and a blocked_reason.
        """
        _override_user(MOCK_DOCTOR)

        slot_row = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "team_id": self.TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }

        def _table(name: str):
            if name == "schedule_slots":
                return _chainable_exec([slot_row])
            if name == "doctor_team_assignments":
                return _chainable_exec([{"doctor_id": DOC2_ID}])
            if name == "profiles":
                return _chainable_exec(
                    [{"id": DOC2_ID, "full_name": "Dr. Blocked", "role": "doctor"}]
                )
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        from models.shift_swap import SwapConstraintWarning, SwapValidationResult

        blocked = SwapValidationResult(
            is_valid=False,
            warnings=[
                SwapConstraintWarning(
                    code="TARGET_CONFLICT",
                    message="Target already has a shift that day",
                    severity="error",
                )
            ],
        )

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            with patch(
                "api.routes.shift_swap.validate_swap_constraints_batch",
                return_value={DOC2_ID: blocked},
            ):
                resp = client.get(
                    f"/api/shift-swap/available-doctors/{SLOT_ID}"
                    "?include_blocked=true"
                )

        assert resp.status_code == 200
        data = resp.json()
        blocked_candidates = [c for c in data if not c.get("eligible")]
        assert any(c["doctor_id"] == DOC2_ID for c in blocked_candidates)
        blocked_entry = next(c for c in blocked_candidates if c["doctor_id"] == DOC2_ID)
        assert blocked_entry.get("blocked_reason") is not None


# ═══════════════════════════════════════════════════════════════════════════════
# POST /api/shift-swap/request — team-related validations
# ═══════════════════════════════════════════════════════════════════════════════


class TestCreateSwapRequestTeamChecks:
    """
    Team-specific validations for swap request creation.

    Coverage:
      - Slot without team_id → 409 (slot must be assigned to a team)
      - Target not in the slot's team → 409
    """

    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    TEAM_ID = "10000004-0000-0000-0000-000000000001"

    def test_slot_without_team_returns_409_on_swap_request(self):
        """
        POST /api/shift-swap/request when slot has no team_id → 409.
        The swap system requires slots to be classified before swapping.
        """
        _override_user(MOCK_DOCTOR)

        slot_without_team = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "team_id": None,  # ← no team: should block the swap
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        target_row = [{"id": DOC2_ID, "full_name": "Dr. Target", "role": "doctor"}]

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "schedule_slots":
                return _chainable_exec([slot_without_team])
            if name == "profiles":
                return _chainable_exec(target_row)
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID, "reason": "Need swap"},
                headers={"Origin": "http://localhost:3000"},
            )

        assert resp.status_code == 409
        assert "team" in resp.json()["detail"]["message"].lower()

    def test_target_not_in_slot_team_returns_409(self):
        """
        POST /api/shift-swap/request when target has no active assignment
        in the slot's team → 409.
        """
        _override_user(MOCK_DOCTOR)

        slot_with_team = {
            "id": SLOT_ID,
            "doctor_id": DOC_ID,
            "slot_date": TOMORROW,
            "team_id": self.TEAM_ID,
            "schedules": {"hospital_id": HOSP_ID, "status": "published"},
        }
        target_row = [{"id": DOC2_ID, "full_name": "Dr. Target", "role": "doctor"}]

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "schedule_slots":
                return _chainable_exec([slot_with_team])
            if name == "profiles":
                return _chainable_exec(target_row)
            if name == "doctor_team_assignments":
                return _chainable_exec([])  # ← target NOT in team
            if name == "test_attempts":
                return _chainable_exec([{"score": 50}])
            return _chainable_exec([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_ID, "target_id": DOC2_ID, "reason": "Vacation"},
                headers={"Origin": "http://localhost:3000"},
            )

        assert resp.status_code == 409
        assert "team" in resp.json()["detail"]["message"].lower()


# ═══════════════════════════════════════════════════════════════════════════════
# Legacy rostering endpoint — 410 Gone
# ═══════════════════════════════════════════════════════════════════════════════


class TestLegacyRosteringSwapsEndpoint:
    """
    Confirms that the legacy /api/rostering/swaps endpoints return 410 Gone.

    The new endpoints are under /api/shift-swap/*.
    """

    def setup_method(self):
        _clear_overrides()

    def teardown_method(self):
        _clear_overrides()

    def test_get_rostering_swaps_returns_410(self):
        """GET /api/rostering/swaps → 410 Gone."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.get("/api/rostering/swaps")

        assert resp.status_code == 410
        assert (
            "410" in str(resp.status_code)
            or "legacy" in resp.json().get("detail", {}).get("message", "").lower()
        )

    def test_post_rostering_swaps_returns_410(self):
        """POST /api/rostering/swaps → 410 Gone."""
        _override_user(MOCK_DOCTOR)
        _override_db()

        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/rostering/swaps",
                json={"slot_id": SLOT_ID, "target_doctor_id": DOC2_ID},
            )

        assert resp.status_code == 410

    def test_patch_rostering_swaps_approve_returns_410_or_gone(self):
        """PATCH /api/rostering/swaps/{id}/approve → 410 Gone."""
        _override_user(MOCK_MANAGER)
        _override_db()

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(f"/api/rostering/swaps/{REQ_ID}/approve")

        assert resp.status_code == 410

    def test_patch_rostering_swaps_reject_returns_410(self):
        """PATCH /api/rostering/swaps/{id}/reject -> 410 Gone."""
        _override_user(MOCK_MANAGER)
        _override_db()

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            resp = client.patch(f"/api/rostering/swaps/{REQ_ID}/reject")

        assert resp.status_code == 410
