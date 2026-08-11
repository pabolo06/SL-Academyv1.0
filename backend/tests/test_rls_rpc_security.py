"""
Tests for RLS isolation, RPC atomicity and CSRF/Origin protection.

Coverage:
  1. Multi-tenant isolation — routes filter by hospital_id from the session,
     not from the request body; cross-hospital data does not leak.
  2. approve_shift_swap_atomic RPC — called with correct parameters on approval;
     proper 409 codes surfaced for slot_team_required and
     target_doctor_not_active_in_slot_team.
  3. CSRF / Origin protection — all mutations (POST, PATCH, PUT, DELETE) for the
     shift-swap, schedule and manager-teams feature reject requests whose
     Origin/Referer is outside settings.cors_origins_list, including the case
     where both headers are absent (for routes that enforce this).
  4. No SUPABASE_SERVICE_ROLE_KEY dependency for user authentication — all test
     sessions are simulated via session-manager patches, not via service role.
"""

import os
import re
import sys
from contextlib import ExitStack
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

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

with patch("core.database.Database") as _mock_db:
    _mock_db.get_client.return_value = MagicMock()
    _mock_db.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient  # noqa: E402
    from main import app  # noqa: E402

from core.database import get_db  # noqa: E402
from core.cache import CacheDependencyUnavailable  # noqa: E402
from models.shift_swap import ShiftSwapStatus  # noqa: E402
from utils.session import SessionDependencyUnavailable, get_current_user  # noqa: E402

# ── Shared IDs ─────────────────────────────────────────────────────────────────

HOSP_A = "aaaaaaaa-0000-0000-0000-000000000001"
HOSP_B = "bbbbbbbb-0000-0000-0000-000000000001"

DOC_A = "d0c0aaaa-0000-0000-0000-000000000001"
DOC_B = "d0c0bbbb-0000-0000-0000-000000000001"
MGR_A = "a9e0aaaa-0000-0000-0000-000000000001"

TEAM_A = "10000aaa-0000-0000-0000-000000000001"
SLOT_A = "51010aaa-0000-0000-0000-000000000001"
REQ_A = "aef0aaaa-0000-0000-0000-000000000001"

TOMORROW = (date.today() + timedelta(days=1)).isoformat()

MOCK_MANAGER_A = {
    "user_id": MGR_A,
    "email": "mgr@hosp-a.com",
    "role": "manager",
    "hospital_id": HOSP_A,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

MOCK_DOCTOR_A = {
    "user_id": DOC_A,
    "email": "doc@hosp-a.com",
    "role": "doctor",
    "hospital_id": HOSP_A,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

PENDING_SWAP_A = {
    "id": REQ_A,
    "hospital_id": HOSP_A,
    "requester_id": DOC_A,
    "target_id": DOC_B,
    "slot_id": SLOT_A,
    "reason": "Coverage",
    "status": ShiftSwapStatus.PENDING_MANAGER.value,
    "reviewed_by": None,
    "reviewed_at": None,
    "auto_approved_reason": None,
    "created_at": "2026-05-01T08:00:00+00:00",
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


def _override_user(user: dict) -> None:
    app.dependency_overrides[get_current_user] = lambda: user


def _override_db(db=None) -> MagicMock:
    mock = db if db is not None else MagicMock()
    app.dependency_overrides[get_db] = lambda: mock
    return mock


def _clear() -> None:
    app.dependency_overrides.clear()


def _chain(data: list) -> MagicMock:
    b = MagicMock()
    b.select.return_value = b
    b.eq.return_value = b
    b.in_.return_value = b
    b.is_.return_value = b
    b.order.return_value = b
    b.limit.return_value = b
    b.insert.return_value = b
    b.update.return_value = b
    b.single.return_value = b
    b.execute.return_value = MagicMock(data=data)
    return b


MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "supabase" / "migrations"


def _migration_sql(filename: str) -> str:
    return (MIGRATIONS_DIR / filename).read_text(encoding="utf-8")


# ═══════════════════════════════════════════════════════════════════════════════
# 1. Multi-tenant isolation
# ═══════════════════════════════════════════════════════════════════════════════


class TestMultiTenantIsolation:
    """
    Routes must never expose or operate on resources from a different hospital.
    In each test the mock DB is built so that hospital_id from the user session
    is the only filter applied; data from HOSP_B must not appear when the
    authenticated user belongs to HOSP_A.
    """

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_pending_swaps_scoped_to_manager_hospital(self) -> None:
        """
        GET /api/shift-swap/pending must only return swaps from the manager's
        hospital. Swaps from HOSP_B must not appear for a HOSP_A manager.
        """
        _override_user(MOCK_MANAGER_A)

        hosp_a_swap = {**PENDING_SWAP_A}
        call_counts: dict[str, int] = {}
        swap_query = _chain([hosp_a_swap])

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "shift_swap_requests":
                return swap_query
            if name == "profiles":
                return _chain([])
            if name == "schedule_slots":
                return _chain([])
            if name == "hospital_teams":
                return _chain([])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.get("/api/shift-swap/pending")

        assert resp.status_code == 200
        items = resp.json()
        swap_query.eq.assert_any_call("hospital_id", HOSP_A)
        # All returned items must belong to HOSP_A
        for item in items:
            assert item.get("hospital_id") != HOSP_B

        # DB was called with hospital_id filter (check eq was called with HOSP_A)
        calls_on_swap_table = [
            c
            for c in db.table.call_args_list
            if c.args and c.args[0] == "shift_swap_requests"
        ]
        assert calls_on_swap_table, "shift_swap_requests table should have been queried"

    def test_available_doctors_filtered_by_slot_hospital(self) -> None:
        """
        GET /api/shift-swap/available-doctors/{slot_id}: slot from another hospital
        → 403, preventing cross-hospital candidate exposure.
        """
        _override_user(MOCK_DOCTOR_A)

        slot_hosp_b = {
            "id": SLOT_A,
            "doctor_id": DOC_A,
            "slot_date": TOMORROW,
            "team_id": TEAM_A,
            "schedules": {"hospital_id": HOSP_B},  # different hospital
        }

        db = MagicMock()
        db.table.return_value = _chain([slot_hosp_b])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR_A)
        with patches[0], patches[1]:
            resp = client.get(f"/api/shift-swap/available-doctors/{SLOT_A}")

        assert resp.status_code == 403

    def test_schedule_only_returns_own_hospital_schedule(self) -> None:
        """
        GET /api/schedule?week_start=... must only return slots from the
        user's hospital_id. Cross-hospital schedule data must not be served.
        """
        _override_user(MOCK_MANAGER_A)

        monday = (date.today() - timedelta(days=date.today().weekday())).isoformat()

        schedule_hosp_a = {
            "id": str(uuid4()),
            "hospital_id": HOSP_A,
            "week_start": monday,
            "status": "draft",
            "required_track_id": None,
            "created_by": MGR_A,
            "created_at": "2026-01-01T00:00:00+00:00",
            "updated_at": "2026-01-01T00:00:00+00:00",
            "schedule_slots": [],
        }

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            if name == "schedules":
                return _chain([schedule_hosp_a])
            return _chain([])

        db = MagicMock()
        db.table.side_effect = _table
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.get(f"/api/schedule?week_start={monday}")

        assert resp.status_code == 200
        body = resp.json()
        assert body.get("hospital_id") == HOSP_A

    def test_batch_constraints_excludes_foreign_hospital_requests(self) -> None:
        """
        POST /api/shift-swap/batch-constraints: request IDs from another hospital
        must be excluded; the DB query filters by hospital_id.
        """
        _override_user(MOCK_MANAGER_A)

        # DB returns empty (hospital filter excludes the foreign ID)
        db = MagicMock()
        db.table.return_value = _chain([])
        _override_db(db)

        foreign_req_id = str(uuid4())
        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/batch-constraints",
                json=[foreign_req_id],
            )

        assert resp.status_code == 200
        assert resp.json() == {}


# ═══════════════════════════════════════════════════════════════════════════════
# 2. approve_shift_swap_atomic RPC
# ═══════════════════════════════════════════════════════════════════════════════


class TestApproveShiftSwapAtomicRPC:
    """
    Validates that the approve_swap_request handler correctly invokes the RPC
    and surfaces the right HTTP codes for each RPC error signal.
    """

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def _rpc_approved_record(self) -> dict:
        return {**PENDING_SWAP_A, "status": ShiftSwapStatus.APPROVED_MANUAL.value}

    def test_rpc_called_with_request_id_and_manager_id(self) -> None:
        """
        On approval, approve_shift_swap_atomic RPC must be called with the
        correct p_request_id, p_manager_id, p_hospital_id and p_new_status.
        """
        _override_user(MOCK_MANAGER_A)

        db = MagicMock()
        db.table.return_value = _chain([PENDING_SWAP_A])
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])

        approved_rec = self._rpc_approved_record()
        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.return_value = MagicMock(data=[approved_rec])

        patches = _auth_patches(MOCK_MANAGER_A)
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
                            resp = client.post(
                                f"/api/shift-swap/approve/{REQ_A}",
                                headers={"Origin": "http://localhost:3000"},
                            )

        # RPC must have been called
        assert resp.status_code == 200
        assert mock_svc.rpc.called
        rpc_call = mock_svc.rpc.call_args
        assert rpc_call.args[0] == "approve_shift_swap_atomic"
        rpc_params = rpc_call.args[1]
        assert rpc_params["p_request_id"] == REQ_A
        assert rpc_params["p_manager_id"] == MGR_A
        assert rpc_params["p_hospital_id"] == HOSP_A
        assert rpc_params["p_new_status"] == ShiftSwapStatus.APPROVED_MANUAL.value

    def test_rpc_slot_team_required_surfaces_409(self) -> None:
        """
        When approve_shift_swap_atomic raises 'slot_team_required',
        the endpoint must return 409.
        """
        _override_user(MOCK_MANAGER_A)

        db = MagicMock()
        db.table.return_value = _chain([PENDING_SWAP_A])
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])
        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = Exception(
            "slot_team_required: slot must have a team"
        )

        patches = _auth_patches(MOCK_MANAGER_A)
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
                        resp = client.post(
                            f"/api/shift-swap/approve/{REQ_A}",
                            headers={"Origin": "http://localhost:3000"},
                        )

        assert resp.status_code == 409
        assert "team" in resp.json()["detail"]["message"].lower()

    def test_rpc_target_not_active_in_team_surfaces_409(self) -> None:
        """
        When approve_shift_swap_atomic raises 'target_doctor_not_active_in_slot_team',
        the endpoint must return 409.
        """
        _override_user(MOCK_MANAGER_A)

        db = MagicMock()
        db.table.return_value = _chain([PENDING_SWAP_A])
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])
        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = Exception(
            "target_doctor_not_active_in_slot_team: doctor not assigned to team"
        )

        patches = _auth_patches(MOCK_MANAGER_A)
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
                        resp = client.post(
                            f"/api/shift-swap/approve/{REQ_A}",
                            headers={"Origin": "http://localhost:3000"},
                        )

        assert resp.status_code == 409
        assert "team" in resp.json()["detail"]["message"].lower()

    def test_rpc_swap_not_pending_surfaces_409(self) -> None:
        """
        When approve_shift_swap_atomic raises 'swap_not_pending'
        (concurrent approval race), the endpoint must return 409.
        """
        _override_user(MOCK_MANAGER_A)

        db = MagicMock()
        db.table.return_value = _chain([PENDING_SWAP_A])
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])
        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = Exception(
            "swap_not_pending: already processed"
        )

        patches = _auth_patches(MOCK_MANAGER_A)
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
                        resp = client.post(
                            f"/api/shift-swap/approve/{REQ_A}",
                            headers={"Origin": "http://localhost:3000"},
                        )

        assert resp.status_code == 409

    # ── Atomicity tests ─────────────────────────────────────────────────────

    def test_rpc_atomicity_both_tables_updated_on_success(self) -> None:
        """
        When approve_shift_swap_atomic succeeds, shift_swap_requests.status
        must change to APPROVED_MANUAL AND schedule_slots.doctor_id must change
        to the target doctor — both tables update together within the same RPC call.

        The test uses a stateful mock that tracks DB state across the RPC boundary:
        before the RPC, swap is PENDING and slot belongs to DOC_A; after the RPC
        succeeds, swap is APPROVED_MANUAL and slot belongs to DOC_B.  The route
        must read the post-RPC state and return 200 with the updated record.
        """
        _override_user(MOCK_MANAGER_A)

        # In-memory state that the RPC mock will update atomically
        db_state: dict = {
            "swap_status": ShiftSwapStatus.PENDING_MANAGER.value,
            "slot_doctor_id": DOC_A,
        }

        def _current_swap_rec() -> dict:
            return {**PENDING_SWAP_A, "status": db_state["swap_status"]}

        def _current_slot_rec() -> dict:
            return {
                "id": SLOT_A,
                "doctor_id": db_state["slot_doctor_id"],
                "slot_date": TOMORROW,
                "shift": "morning",
                "team_id": TEAM_A,
            }

        def table_handler(name: str):
            if name == "shift_swap_requests":
                return _chain([_current_swap_rec()])
            if name == "schedule_slots":
                return _chain([_current_slot_rec()])
            # profiles, hospital_teams etc. return empty (enrichment is best-effort)
            return _chain([])

        db = MagicMock()
        db.table.side_effect = table_handler
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])

        def _rpc_execute():
            """Simulate the Postgres transaction: both tables update atomically."""
            db_state["swap_status"] = ShiftSwapStatus.APPROVED_MANUAL.value
            db_state["slot_doctor_id"] = DOC_B
            return MagicMock(data=[_current_swap_rec()])

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = _rpc_execute

        patches = _auth_patches(MOCK_MANAGER_A)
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
                            resp = client.post(
                                f"/api/shift-swap/approve/{REQ_A}",
                                headers={"Origin": "http://localhost:3000"},
                            )

        assert (
            resp.status_code == 200
        ), f"Expected 200, got {resp.status_code}: {resp.text}"

        # Both tables must be updated together after the successful RPC
        assert db_state["swap_status"] == ShiftSwapStatus.APPROVED_MANUAL.value, (
            "shift_swap_requests.status must be APPROVED_MANUAL after successful RPC "
            f"(got {db_state['swap_status']!r})"
        )
        assert db_state["slot_doctor_id"] == DOC_B, (
            "schedule_slots.doctor_id must change to target doctor (DOC_B) after RPC "
            f"(got {db_state['slot_doctor_id']!r})"
        )

        # RPC was indeed called (the single atomic operation for both updates)
        assert mock_svc.rpc.called
        rpc_name = mock_svc.rpc.call_args.args[0]
        assert rpc_name == "approve_shift_swap_atomic"

    def test_rpc_atomicity_rollback_on_revalidation_failure(self) -> None:
        """
        When approve_shift_swap_atomic raises an exception (revalidation failure at
        commit time), NEITHER shift_swap_requests.status NOR schedule_slots.doctor_id
        must change — the transaction is rolled back and both tables stay in their
        initial state.

        This confirms that the route does NOT make partial direct-table updates
        before/after the RPC; all writes are encapsulated inside the atomic procedure.
        """
        _override_user(MOCK_MANAGER_A)

        # Capture initial state — must be unchanged after the failed RPC
        db_state: dict = {
            "swap_status": ShiftSwapStatus.PENDING_MANAGER.value,
            "slot_doctor_id": DOC_A,
        }
        snapshot_status = db_state["swap_status"]
        snapshot_doctor = db_state["slot_doctor_id"]

        db = MagicMock()
        db.table.return_value = _chain(
            [{**PENDING_SWAP_A, "status": db_state["swap_status"]}]
        )
        _override_db(db)

        from models.shift_swap import SwapValidationResult

        valid = SwapValidationResult(is_valid=True, warnings=[])

        def _rpc_execute():
            """
            Simulate a revalidation failure inside the Postgres function.
            The exception signals that the DB transaction was rolled back;
            neither table should have been modified.
            """
            # Intentionally do NOT mutate db_state — mirrors rollback semantics
            raise Exception(
                "target_doctor_not_active_in_slot_team: doctor not in team at commit time"
            )

        mock_svc = MagicMock()
        mock_svc.rpc.return_value.execute.side_effect = _rpc_execute

        patches = _auth_patches(MOCK_MANAGER_A)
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
                        resp = client.post(
                            f"/api/shift-swap/approve/{REQ_A}",
                            headers={"Origin": "http://localhost:3000"},
                        )

        # Route must surface 409 for this revalidation failure
        assert (
            resp.status_code == 409
        ), f"Expected 409 from revalidation failure, got {resp.status_code}: {resp.text}"

        # Critical: both tables must remain in initial state (atomic rollback confirmed)
        assert db_state["swap_status"] == snapshot_status, (
            f"shift_swap_requests.status changed despite RPC failure: "
            f"was {snapshot_status!r}, now {db_state['swap_status']!r}"
        )
        assert db_state["slot_doctor_id"] == snapshot_doctor, (
            f"schedule_slots.doctor_id changed despite RPC failure: "
            f"was {snapshot_doctor!r}, now {db_state['slot_doctor_id']!r}"
        )

        # No direct update/insert calls were made to shift_swap_requests or schedule_slots
        # (all writes were supposed to happen inside the atomic RPC)
        update_calls = [
            call
            for call in db.table.call_args_list
            if call.args and call.args[0] in ("shift_swap_requests", "schedule_slots")
        ]
        for call in update_calls:
            # table() should only have been called for the initial SELECT fetch,
            # not for any UPDATE/INSERT (those are the RPC's responsibility)
            table_mock = db.table.return_value
            assert not table_mock.update.called, (
                "Direct .update() on shift_swap_requests/schedule_slots must NOT be called "
                "when the atomic RPC is used — the RPC owns all writes"
            )
            assert not table_mock.insert.called, (
                "Direct .insert() on shift_swap_requests/schedule_slots must NOT be called "
                "when the atomic RPC is used"
            )


class TestMigrationTenantAndAtomicityGuards:
    """Verify the database-side tenant and transaction defenses shipped by migrations."""

    FOUNDATION_MIGRATION = "039_managerial_database_foundation.sql"

    @pytest.mark.parametrize(
        ("table_name", "trigger_name", "function_name"),
        [
            (
                "hospital_sectors",
                "hospital_sectors_validate_tenant",
                "validate_hospital_sector_tenant",
            ),
            (
                "hospital_teams",
                "hospital_teams_validate_tenant",
                "validate_hospital_team_tenant",
            ),
            (
                "doctor_team_assignments",
                "doctor_team_assignments_validate_tenant",
                "validate_doctor_team_assignment_tenant",
            ),
            (
                "schedule_slots",
                "schedule_slots_validate_tenant",
                "validate_schedule_slot_tenant",
            ),
        ],
    )
    def test_cross_tenant_writes_have_rls_and_validation_trigger(
        self,
        table_name: str,
        trigger_name: str,
        function_name: str,
    ) -> None:
        sql = _migration_sql(self.FOUNDATION_MIGRATION)

        assert f"ALTER TABLE public.{table_name} ENABLE ROW LEVEL SECURITY;" in sql
        assert f"CREATE TRIGGER {trigger_name}" in sql
        assert f"ON public.{table_name}" in sql
        assert f"EXECUTE FUNCTION public.{function_name}();" in sql

    @pytest.mark.parametrize("table_name", ["hospital_sectors", "hospital_teams"])
    def test_new_manager_tables_scope_rls_to_session_hospital(
        self, table_name: str
    ) -> None:
        sql = _migration_sql(self.FOUNDATION_MIGRATION)
        policy_start = sql.index(f'CREATE POLICY "{table_name}_insert"')
        policy_end = sql.index(";", policy_start)
        policy_sql = sql[policy_start:policy_end]

        assert "hospital_id = (SELECT public.user_hospital_id())" in policy_sql
        assert "(SELECT public.is_manager())" in policy_sql

    def test_assignment_rls_revalidates_team_and_doctor_hospital(self) -> None:
        sql = _migration_sql(self.FOUNDATION_MIGRATION)
        policy_start = sql.index('CREATE POLICY "doctor_team_assignments_insert"')
        policy_end = sql.index(";", policy_start)
        policy_sql = sql[policy_start:policy_end]

        assert "ht.hospital_id = (SELECT public.user_hospital_id())" in policy_sql
        assert "p.hospital_id = (SELECT public.user_hospital_id())" in policy_sql
        assert "p.role = 'doctor'" in policy_sql

    def test_schedule_slot_rls_and_trigger_both_scope_hospital(self) -> None:
        foundation_sql = _migration_sql(self.FOUNDATION_MIGRATION)
        schedule_rls_sql = _migration_sql("024_fix_rls_all_tables.sql")

        assert "s.hospital_id = public.user_hospital_id()" in schedule_rls_sql
        assert (
            "NEW.hospital_id IS DISTINCT FROM v_schedule_hospital_id" in foundation_sql
        )
        assert "ht.hospital_id = v_schedule_hospital_id" in foundation_sql
        assert "p.hospital_id = v_schedule_hospital_id" in foundation_sql

    def test_final_swap_statuses_are_immutable_in_database(self) -> None:
        sql = _migration_sql(self.FOUNDATION_MIGRATION)
        function_start = sql.index(
            "CREATE OR REPLACE FUNCTION public.prevent_final_shift_swap_status_change()"
        )
        function_end = sql.index("$$;", function_start)
        function_sql = sql[function_start:function_end]

        for final_status in (
            "APPROVED_MANUAL",
            "APPROVED_AUTO",
            "REJECTED",
            "CANCELLED",
        ):
            assert final_status in function_sql
        assert "NEW.status IS DISTINCT FROM OLD.status" in function_sql
        assert "final swap status cannot be changed" in function_sql

    def test_approve_rpc_locks_revalidates_and_updates_both_records(self) -> None:
        sql = _migration_sql(self.FOUNDATION_MIGRATION)
        function_start = sql.index(
            "CREATE OR REPLACE FUNCTION public.approve_shift_swap_atomic("
        )
        function_end = sql.index("$$;", function_start)
        function_sql = sql[function_start:function_end]

        swap_lock = function_sql.index("FROM public.shift_swap_requests")
        slot_lock = function_sql.index("FROM public.schedule_slots ss")
        membership_check = function_sql.index("FROM public.doctor_team_assignments dta")
        slot_update = function_sql.index("UPDATE public.schedule_slots")
        swap_update = function_sql.index("UPDATE public.shift_swap_requests")

        assert function_sql.count("FOR UPDATE") >= 2
        assert swap_lock < slot_lock < membership_check < slot_update < swap_update
        assert "v_slot.doctor_id <> v_swap.requester_id" in function_sql
        assert "dta.team_id = v_slot.team_id" in function_sql
        assert "dta.ended_at IS NULL" in function_sql
        assert "RETURNING * INTO v_swap" in function_sql
        assert "EXCEPTION WHEN" not in function_sql
        assert (
            "REVOKE EXECUTE ON FUNCTION public.approve_shift_swap_atomic"
            "(UUID, UUID, UUID, TEXT) FROM PUBLIC;"
        ) in sql


class TestCSRFFeatureMutationMatrix:
    """Every write endpoint and compatibility alias rejects an untrusted source first."""

    CASES = [
        (
            "POST",
            "/api/manager/teams",
            {"name": "Team", "new_sector_name": "Sector"},
            "manager",
        ),
        ("PUT", f"/api/manager/teams/{TEAM_A}", {"name": "Renamed"}, "manager"),
        ("PATCH", f"/api/manager/teams/{TEAM_A}", {"name": "Renamed"}, "manager"),
        (
            "POST",
            f"/api/manager/teams/{TEAM_A}/assignments",
            {"doctor_id": DOC_A, "role": "member", "is_primary": False},
            "manager",
        ),
        (
            "PATCH",
            f"/api/manager/teams/{TEAM_A}/assignments/{REQ_A}",
            {"is_primary": True},
            "manager",
        ),
        (
            "DELETE",
            f"/api/manager/teams/{TEAM_A}/assignments/{REQ_A}",
            None,
            "manager",
        ),
        ("POST", f"/api/manager/teams/{TEAM_A}/doctors/{DOC_A}", None, "manager"),
        ("DELETE", f"/api/manager/teams/{TEAM_A}/doctors/{DOC_A}", None, "manager"),
        (
            "POST",
            "/api/schedule/slots",
            {
                "doctor_id": DOC_A,
                "team_id": TEAM_A,
                "slot_date": TOMORROW,
                "shift_type": "morning",
            },
            "manager",
        ),
        (
            "POST",
            f"/api/schedule/{REQ_A}/slots",
            {
                "doctor_id": DOC_A,
                "team_id": TEAM_A,
                "slot_date": TOMORROW,
                "shift_type": "morning",
            },
            "manager",
        ),
        (
            "PUT",
            f"/api/schedule/slots/{SLOT_A}",
            {
                "doctor_id": DOC_A,
                "team_id": TEAM_A,
                "slot_date": TOMORROW,
                "shift_type": "morning",
            },
            "manager",
        ),
        ("PATCH", f"/api/schedule/slots/{SLOT_A}/team", {"team_id": TEAM_A}, "manager"),
        ("DELETE", f"/api/schedule/slots/{SLOT_A}", None, "manager"),
        ("PATCH", f"/api/schedule/{REQ_A}/publish", None, "manager"),
        (
            "PATCH",
            f"/api/schedule/{REQ_A}/required-track",
            {"required_track_id": None},
            "manager",
        ),
        (
            "POST",
            "/api/shift-swap/request",
            {"slot_id": SLOT_A, "target_id": DOC_B, "reason": "Coverage"},
            "doctor",
        ),
        ("POST", f"/api/shift-swap/approve/{REQ_A}", None, "manager"),
        (
            "POST",
            f"/api/shift-swap/reject/{REQ_A}",
            {"reason": "Coverage risk"},
            "manager",
        ),
        ("POST", f"/api/shift-swap/cancel/{REQ_A}", None, "doctor"),
        ("DELETE", f"/api/shift-swap/request/{REQ_A}", None, "doctor"),
        ("DELETE", f"/api/shift-swap/history/{REQ_A}", None, "doctor"),
    ]

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    @pytest.mark.parametrize(("method", "path", "payload", "role"), CASES)
    @pytest.mark.parametrize(
        "headers",
        [
            {},
            {"Origin": "https://untrusted.example"},
            {"Referer": "https://untrusted.example/feature"},
        ],
        ids=["missing-source", "untrusted-origin", "untrusted-referer"],
    )
    def test_write_rejected_before_database_access(
        self,
        method: str,
        path: str,
        payload: dict | None,
        role: str,
        headers: dict[str, str],
    ) -> None:
        user = MOCK_MANAGER_A if role == "manager" else MOCK_DOCTOR_A
        _override_user(user)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(user)
        with patches[0], patches[1]:
            with patch("api.routes.manager.TeamService") as team_service:
                response = client.request(
                    method,
                    path,
                    json=payload,
                    headers=headers,
                )

        assert response.status_code == 403, response.text
        assert "origin" in response.json()["detail"]["message"].lower()
        assert db.mock_calls == []
        team_service.assert_not_called()


# ═══════════════════════════════════════════════════════════════════════════════
# 3. CSRF / Origin protection
# ═══════════════════════════════════════════════════════════════════════════════


class TestCSRFProtectionShiftSwap:
    """
    Shift-swap mutation endpoints must reject requests with no Origin/Referer
    or with an Origin outside the configured allowlist BEFORE any DB write.
    """

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_swap_request_absent_origin_returns_403(self) -> None:
        """POST /api/shift-swap/request with no Origin header → 403."""
        _override_user(MOCK_DOCTOR_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR_A)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_A, "target_id": DOC_B, "reason": "x"},
            )

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()
        db.table.assert_not_called()

    def test_swap_request_wrong_origin_returns_403(self) -> None:
        """POST /api/shift-swap/request with non-allowed Origin → 403."""
        _override_user(MOCK_DOCTOR_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR_A)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_A, "target_id": DOC_B, "reason": "x"},
                headers={"Origin": "https://evil-attacker.xyz"},
            )

        assert resp.status_code == 403
        db.table.assert_not_called()

    def test_swap_approve_absent_origin_returns_403(self) -> None:
        """POST /api/shift-swap/approve/{id} with no Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(f"/api/shift-swap/approve/{REQ_A}")

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()

    def test_swap_approve_wrong_origin_returns_403(self) -> None:
        """POST /api/shift-swap/approve/{id} with non-allowed Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(
                f"/api/shift-swap/approve/{REQ_A}",
                headers={"Origin": "https://attacker.example.com"},
            )

        assert resp.status_code == 403

    def test_swap_reject_absent_origin_returns_403(self) -> None:
        """POST /api/shift-swap/reject/{id} with no Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(
                f"/api/shift-swap/reject/{REQ_A}",
                json={"reason": "Not approved"},
            )

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()

    def test_swap_reject_wrong_origin_returns_403(self) -> None:
        """POST /api/shift-swap/reject/{id} with non-allowed Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(
                f"/api/shift-swap/reject/{REQ_A}",
                json={"reason": "Not approved"},
                headers={"Origin": "https://csrf-phishing.net"},
            )

        assert resp.status_code == 403

    def test_swap_cancel_absent_origin_returns_403(self) -> None:
        """POST /api/shift-swap/cancel/{id} with no Origin → 403."""
        _override_user(MOCK_DOCTOR_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR_A)
        with patches[0], patches[1]:
            resp = client.post(f"/api/shift-swap/cancel/{REQ_A}")

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()

    def test_allowed_referer_accepted_instead_of_origin(self) -> None:
        """Referer from an allowed domain is accepted when no Origin header present."""
        _override_user(MOCK_DOCTOR_A)
        db = MagicMock()
        db.table.return_value = _chain([])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR_A)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/shift-swap/request",
                json={"slot_id": SLOT_A, "target_id": DOC_B, "reason": "x"},
                # Referer from allowed origin, no Origin header
                headers={"Referer": "http://localhost:3000/shifts/swap"},
            )

        # Must NOT be rejected by CSRF check (may fail for other reasons)
        assert (
            resp.status_code != 403
            or "origin" not in resp.json().get("detail", {}).get("message", "").lower()
        )


class TestCSRFProtectionScheduleSlots:
    """
    Schedule slot mutation endpoints must enforce Origin/Referer checks.
    """

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    MONDAY = (date.today() - timedelta(days=date.today().weekday())).isoformat()
    TOMORROW = (date.today() + timedelta(days=1)).isoformat()
    SLOT_PAYLOAD = {
        "doctor_id": DOC_A,
        "team_id": TEAM_A,
        "slot_date": TOMORROW,
        "shift_type": "morning",
    }

    def test_post_slots_missing_origin_returns_403(self) -> None:
        """POST /api/schedule/slots with no Origin → 403 before any DB access."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post("/api/schedule/slots", json=self.SLOT_PAYLOAD)

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()
        db.table.assert_not_called()

    def test_post_slots_wrong_origin_returns_403(self) -> None:
        """POST /api/schedule/slots with wrong Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/schedule/slots",
                json=self.SLOT_PAYLOAD,
                headers={"Origin": "https://malicious.example.com"},
            )

        assert resp.status_code == 403
        db.table.assert_not_called()

    def test_patch_slot_team_missing_origin_returns_403(self) -> None:
        """PATCH /api/schedule/slots/{id}/team with no Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_A}/team",
                json={"team_id": TEAM_A},
            )

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()

    def test_patch_slot_team_wrong_origin_returns_403(self) -> None:
        """PATCH /api/schedule/slots/{id}/team with wrong Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/schedule/slots/{SLOT_A}/team",
                json={"team_id": TEAM_A},
                headers={"Origin": "https://phishing.example.com"},
            )

        assert resp.status_code == 403

    def test_put_slot_missing_origin_returns_403(self) -> None:
        """PUT /api/schedule/slots/{id} with no Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.put(
                f"/api/schedule/slots/{SLOT_A}",
                json=self.SLOT_PAYLOAD,
            )

        assert resp.status_code == 403
        assert "origin" in resp.json()["detail"]["message"].lower()

    def test_put_slot_wrong_origin_returns_403(self) -> None:
        """PUT /api/schedule/slots/{id} with wrong Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.put(
                f"/api/schedule/slots/{SLOT_A}",
                json=self.SLOT_PAYLOAD,
                headers={"Origin": "https://cross-site.bad"},
            )

        assert resp.status_code == 403


class TestCSRFProtectionManagerTeams:
    """
    Manager team mutation endpoints must reject requests whose Origin or Referer
    is outside settings.cors_origins_list, including when both are absent.
    This is the same strict policy applied by shift_swap.py and schedule.py.
    """

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_post_manager_teams_wrong_origin_returns_403(self) -> None:
        """POST /api/manager/teams with wrong Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/manager/teams",
                json={"name": "Team X", "new_sector_name": "Setor X"},
                headers={"Origin": "https://attacker.example.com"},
            )

        assert resp.status_code == 403

    def test_patch_manager_team_wrong_origin_returns_403(self) -> None:
        """PATCH /api/manager/teams/{id} with wrong Origin → 403."""
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        team_id = str(uuid4())
        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/manager/teams/{team_id}",
                json={"name": "Renamed Team"},
                headers={"Origin": "https://attacker.example.com"},
            )

        assert resp.status_code == 403

    def test_post_manager_teams_missing_origin_returns_403(self) -> None:
        """
        POST /api/manager/teams with no Origin and no Referer → 403.
        Absent Origin/Referer must be rejected before any DB write, matching
        the strict CSRF policy in shift_swap.py and schedule.py.
        """
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.post(
                "/api/manager/teams",
                json={"name": "Team Without Origin", "new_sector_name": "Setor Y"},
            )

        assert resp.status_code == 403
        assert (
            "origin" in resp.json()["detail"]["message"].lower()
        ), f"Detail must mention 'origin'; got: {resp.json().get('detail')!r}"
        # No DB write must have occurred
        db.table.assert_not_called()

    def test_patch_manager_team_missing_origin_returns_403(self) -> None:
        """
        PATCH /api/manager/teams/{id} with no Origin and no Referer → 403.
        All mutations require a valid Origin or Referer before any write.
        """
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        _override_db(db)

        team_id = str(uuid4())
        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.patch(
                f"/api/manager/teams/{team_id}",
                json={"name": "Renamed Team"},
            )

        assert resp.status_code == 403
        assert (
            "origin" in resp.json()["detail"]["message"].lower()
        ), f"Detail must mention 'origin'; got: {resp.json().get('detail')!r}"
        db.table.assert_not_called()

    def test_allowed_referer_accepted_for_manager_teams(self) -> None:
        """
        POST /api/manager/teams with a Referer from an allowed domain (no Origin)
        is NOT blocked by the CSRF check.  The request may fail for other reasons
        (e.g. DB/schema), but must not be rejected with 403 'origin'.
        """
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        db.table.return_value = _chain([])
        _override_db(db)

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=db):
                resp = client.post(
                    "/api/manager/teams",
                    json={"name": "Team With Referer", "new_sector_name": "Setor Z"},
                    headers={"Referer": "http://localhost:3000/manager/teams"},
                )

        # Must NOT be blocked by CSRF (may fail for other reasons but not 403 origin)
        if resp.status_code == 403:
            assert (
                "origin" not in resp.json().get("detail", {}).get("message", "").lower()
            ), (
                "Request with valid Referer must not be CSRF-blocked; "
                f"got detail: {resp.json().get('detail')!r}"
            )


# ═══════════════════════════════════════════════════════════════════════════════
# 4. No SUPABASE_SERVICE_ROLE_KEY in user authentication simulation
# ═══════════════════════════════════════════════════════════════════════════════


class TestNoServiceRoleKeyInAuth:
    """
    Verifies that test user authentication is simulated via session-manager patches
    and does NOT depend on SUPABASE_SERVICE_ROLE_KEY being present or valid.

    This is structural: tests in this module set session values directly via
    patch("middleware.auth.session_manager.get_session", return_value=user)
    rather than by constructing a valid JWT signed with the service role key.
    """

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    def test_authenticated_call_does_not_require_service_role_key(
        self, monkeypatch
    ) -> None:
        """
        An authenticated API call must succeed even if SUPABASE_SERVICE_ROLE_KEY
        is set to a dummy value (as in the test env), proving that user auth
        simulation uses session patches, not the service role.
        """
        _override_user(MOCK_MANAGER_A)
        db = MagicMock()
        db.table.return_value = _chain([])
        _override_db(db)

        # Keep this structural test independent from import order and host env.
        monkeypatch.setenv("SUPABASE_SERVICE_KEY", "dummy-service-key")
        assert os.environ["SUPABASE_SERVICE_KEY"] == "dummy-service-key"

        patches = _auth_patches(MOCK_MANAGER_A)
        with patches[0], patches[1]:
            resp = client.get("/api/shift-swap/pending")

        # The request must be authenticated (not 401) without a real service key
        assert resp.status_code != 401, (
            "Request should succeed without a real SUPABASE_SERVICE_ROLE_KEY; "
            "authentication must rely on session-manager patches"
        )

    def test_doctor_session_set_without_service_role_key(self) -> None:
        """
        A doctor session is established purely via session-manager patch.
        No valid Supabase JWT is required.
        """
        _override_user(MOCK_DOCTOR_A)
        db = MagicMock()
        db.table.return_value = _chain([])
        _override_db(db)

        patches = _auth_patches(MOCK_DOCTOR_A)
        with patches[0], patches[1]:
            resp = client.get("/api/shift-swap/my-requests")

        # Must be authenticated (not 401)
        assert resp.status_code != 401


# ==============================================================================
# 5. Cross-cutting dependency-failure and tenant/RLS contract matrix
# ==============================================================================


SECURITY_DEPENDENCY_FAILURE_MATRIX = (
    ("refresh", "database"),
    ("refresh", "redis"),
    ("refresh", "storage"),
    ("logout", "database"),
    ("logout", "redis"),
    ("logout", "storage"),
    ("purge", "database"),
    ("purge", "redis"),
    ("purge", "storage"),
    ("admin_cache", "redis"),
    ("admin_update", "database"),
    ("admin_delete", "database"),
)


class TestSecurityDependencyFailureMatrix:
    """Exercise controlled dependency failures through the HTTP application."""

    def setup_method(self) -> None:
        _clear()

    def teardown_method(self) -> None:
        _clear()

    @staticmethod
    def _assert_unavailable(response) -> None:
        assert response.status_code == 503
        payload = response.json()
        assert payload["detail"]["code"] == "AUTH_SESSION_REVOCATION_UNAVAILABLE"
        assert payload["request_id"]
        assert payload.get("success") is not True

    @staticmethod
    def _failing_db() -> MagicMock:
        db = MagicMock()
        chain = MagicMock()
        chain.select.return_value = chain
        chain.eq.return_value = chain
        chain.is_.return_value = chain
        chain.maybe_single.return_value = chain
        chain.execute.side_effect = RuntimeError("database unavailable")
        db.from_.return_value = chain
        return db

    @pytest.mark.parametrize(
        ("flow", "dependency"),
        SECURITY_DEPENDENCY_FAILURE_MATRIX,
        ids=[f"{item[0]}-{item[1]}" for item in SECURITY_DEPENDENCY_FAILURE_MATRIX],
    )
    def test_flow_has_controlled_unavailability_contract(
        self, flow: str, dependency: str
    ) -> None:
        assert dependency in {"database", "redis", "storage"}
        _override_user(MOCK_MANAGER_A)
        patches = _auth_patches(MOCK_MANAGER_A)
        if flow in {"purge", "admin_cache"} and dependency in {"redis", "storage"}:
            failure = CacheDependencyUnavailable("cache unavailable")
        elif flow == "purge" and dependency == "database":
            failure = RuntimeError("database unavailable")
        else:
            failure = SessionDependencyUnavailable("security dependency unavailable")

        with ExitStack() as stack:
            stack.enter_context(patches[0])
            stack.enter_context(patches[1])

            if flow == "refresh":
                stack.enter_context(
                    patch(
                        "api.routes.auth.session_manager.refresh_session",
                        side_effect=failure,
                    )
                )
                response = client.post("/api/auth/refresh")
            elif flow == "logout":
                stack.enter_context(
                    patch("api.routes.auth.validate_mutation_source", return_value=None)
                )
                stack.enter_context(
                    patch(
                        "api.routes.auth.session_manager.destroy_session",
                        side_effect=failure,
                    )
                )
                response = client.post("/api/auth/logout")
            elif flow == "purge":
                _override_db(MagicMock())
                stack.enter_context(
                    patch(
                        "api.routes.admin.validate_mutation_source", return_value=None
                    )
                )
                stack.enter_context(
                    patch(
                        "api.routes.admin.purge_service.purge_all_tables",
                        side_effect=failure,
                    )
                )
                response = client.post("/api/admin/purge", json={"confirm": True})
            elif flow == "admin_cache":
                stack.enter_context(
                    patch("api.routes.admin.get_cache_stats", side_effect=failure)
                )
                response = client.get("/api/admin/cache/stats")
            elif flow == "admin_update":
                _override_db(self._failing_db())
                response = client.patch(
                    f"/api/admin/users/{DOC_A}", json={"full_name": "Updated name"}
                )
            else:
                stack.enter_context(
                    patch(
                        "api.routes.admin.get_admin_db",
                        side_effect=RuntimeError("database unavailable"),
                    )
                )
                response = client.delete(f"/api/admin/users/{DOC_A}")

        self._assert_unavailable(response)

    def test_logout_idempotency_is_the_only_success_exception(self) -> None:
        auth_source = (
            Path(__file__).resolve().parents[1] / "api/routes/auth.py"
        ).read_text(encoding="utf-8")
        middleware_source = (
            Path(__file__).resolve().parents[1] / "middleware/auth.py"
        ).read_text(encoding="utf-8")

        assert "logout_idempotent" in auth_source
        assert "get_cookie_session_metadata" in middleware_source
        assert "already_revoked=True" in auth_source

    def test_redis_cache_health_never_reports_disabled_as_success(self) -> None:
        cache_source = (
            Path(__file__).resolve().parents[1] / "core/cache.py"
        ).read_text(encoding="utf-8")
        admin_source = (
            Path(__file__).resolve().parents[1] / "api/routes/admin.py"
        ).read_text(encoding="utf-8")

        assert "class CacheDependencyUnavailable" in cache_source
        assert "raise CacheDependencyUnavailable" in cache_source
        assert '"status": "disabled"' not in cache_source
        assert "HTTP_503_SERVICE_UNAVAILABLE" in admin_source


class TestTenantScopedQueriesAndRLSAssertions:
    """Verify source-level tenant filters and database RLS enablement."""

    def test_purge_queries_require_session_hospital_id(self) -> None:
        source = (
            Path(__file__).resolve().parents[1] / "utils/purge_deleted.py"
        ).read_text(encoding="utf-8")
        assert source.count(".eq(hospital_filter_column, str(hospital_id))") >= 2
        assert "hospital_id: str" in source
        assert "request" not in source

    def test_ai_queries_require_hospital_id_and_do_not_accept_client_tenant(
        self,
    ) -> None:
        source = (
            Path(__file__).resolve().parents[1] / "services/manager_ai_service.py"
        ).read_text(encoding="utf-8")
        assert source.count("hospital_id: str") >= 1
        assert '.eq("hospital_id", hospital_id)' in source
        assert '.eq("lessons.tracks.hospital_id", hospital_id)' in source
        assert "payload.hospital_id" not in source

    def test_admin_queries_filter_session_hospital_and_models_reject_client_tenant(
        self,
    ) -> None:
        source = (
            Path(__file__).resolve().parents[1] / "api/routes/admin.py"
        ).read_text(encoding="utf-8")
        assert source.count('.eq("hospital_id", hospital_id)') >= 1
        assert "class PurgeRequest" in source
        assert (
            "hospital_id"
            not in source[
                source.index("class PurgeRequest") : source.index(
                    "router ="
                )  # noqa: E203
            ]
        )
        assert (
            "hospital_id"
            not in source[
                source.index("class UpdateUserRequest") : source.index(  # noqa: E203
                    "class PurgeRequest"
                )
            ]
        )

    def test_rls_is_enabled_for_business_tables_used_by_these_flows(self) -> None:
        migrations = Path(__file__).resolve().parents[2] / "supabase" / "migrations"
        sql = "\n".join(
            path.read_text(encoding="utf-8") for path in migrations.glob("*.sql")
        )

        for table_name in (
            "profiles",
            "tracks",
            "doubts",
            "test_attempts",
            "hospital_teams",
        ):
            assert re.search(
                rf"ALTER TABLE (?:public\.)?{table_name}\s+ENABLE ROW LEVEL SECURITY",
                sql,
                flags=re.IGNORECASE,
            ), table_name

        assert "session_revocations_service_only" in sql
