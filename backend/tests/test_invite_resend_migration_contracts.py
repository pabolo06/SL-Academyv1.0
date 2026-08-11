"""Structural contract checks for the invite resend SQL foundation."""

from pathlib import Path


MIGRATION = (
    Path(__file__).resolve().parents[2]
    / "supabase"
    / "migrations"
    / "058_invite_resend_operations.sql"
)


def _sql() -> str:
    return " ".join(MIGRATION.read_text(encoding="utf-8").split())


def test_invite_resend_table_has_tenant_state_and_timestamp_invariants() -> None:
    sql = _sql()

    assert "CREATE TABLE public.invite_resend_operations" in sql
    assert (
        "hospital_id UUID NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE"
        in sql
    )
    assert (
        "invited_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE"
        in sql
    )
    assert "status TEXT NOT NULL DEFAULT 'reserved'" in sql
    assert "CHECK (status IN ('reserved', 'completed', 'released'))" in sql
    assert "idempotency_key VARCHAR(255) NOT NULL" in sql
    assert "endpoint VARCHAR(255) NOT NULL" in sql
    assert "idempotency_logs" not in sql
    assert "lease_expires_at TIMESTAMPTZ" in sql
    assert "lease_expires_at TIMESTAMPTZ NOT NULL" not in sql
    assert "auth_call_started_at TIMESTAMPTZ" in sql
    assert "completed_at TIMESTAMPTZ" in sql
    assert "released_at TIMESTAMPTZ" in sql
    assert "completion_category TEXT" in sql
    assert "invite_resend_reserved_state" in sql
    assert "invite_resend_completed_state" in sql
    assert "invite_resend_released_state" in sql
    assert "UNIQUE (hospital_id, invited_user_id)" not in sql


def test_invite_resend_indexes_and_direct_access_controls_are_present() -> None:
    sql = _sql()

    assert "invite_resend_idempotency_idx" in sql
    assert "WHERE status IN ('reserved', 'completed')" in sql
    assert "invite_resend_quota_completed_idx" in sql
    assert "WHERE status = 'completed'" in sql
    assert "invite_resend_active_reservations_idx" in sql
    assert "WHERE status = 'reserved'" in sql
    assert "invite_resend_single_active_idx" in sql
    assert "invite_resend_expired_leases_idx" in sql
    assert (
        "ALTER TABLE public.invite_resend_operations ENABLE ROW LEVEL SECURITY" in sql
    )
    assert "TO anon, authenticated USING (false) WITH CHECK (false)" in sql
    assert (
        "REVOKE ALL ON TABLE public.invite_resend_operations FROM PUBLIC, anon, authenticated"
        in sql
    )


def test_reservation_derives_tenant_locks_profiles_and_applies_sliding_quota() -> None:
    sql = _sql()

    assert "CREATE OR REPLACE FUNCTION public.reserve_invite_resend_operation" in sql
    assert sql.index("'idempotent'::TEXT") < sql.index(
        "v_target.activated_at IS NOT NULL"
    )
    assert (
        "PERFORM 1 FROM public.profiles WHERE id IN (actor_id, invited_user_id)" in sql
    )
    assert "ORDER BY id FOR UPDATE" in sql
    assert "v_actor.role::TEXT <> 'manager'" in sql
    assert "v_target.hospital_id <> v_actor.hospital_id" in sql
    assert "v_target.activated_at IS NOT NULL" in sql
    assert "status = 'reserved'" in sql
    assert "resend_in_progress" in sql
    assert "completion_category = 'ambiguous'" in sql
    assert "reconciliation_required" in sql
    assert "v_now - INTERVAL '24 hours'" in sql
    assert "status = 'completed'" in sql
    assert "completed_at > v_window_start" in sql
    assert "status = 'reserved'" in sql
    assert "reserved_at > v_window_start" in sql
    assert "IF v_count >= 3 THEN" in sql
    assert "resend_in_progress" in sql
    assert "reconciliation_required" in sql
    assert "CEIL(EXTRACT(EPOCH FROM (v_next_release - v_now)))" in sql
    assert "v_hospital_id" in sql
    assert "RETURNING id INTO operation_id" in sql


def test_transitions_are_atomic_idempotent_and_protect_auth_started_reservations() -> (
    None
):
    sql = _sql()

    for function_name in (
        "mark_invite_resend_auth_started",
        "complete_invite_resend_operation",
        "release_invite_resend_operation",
        "get_invite_resend_status",
        "recover_expired_invite_resend_leases",
    ):
        assert f"CREATE OR REPLACE FUNCTION public.{function_name}" in sql
        assert f"REVOKE ALL ON FUNCTION public.{function_name}" in sql
        assert f"GRANT EXECUTE ON FUNCTION public.{function_name}" in sql

    assert "v_operation.status = 'completed'" in sql
    assert "v_operation.status = 'released'" in sql
    assert "v_operation.auth_call_started_at IS NULL" in sql
    assert "status = 'completed'" in sql
    assert "completion_category = 'ambiguous'" in sql
    assert "FOR UPDATE SKIP LOCKED" in sql
    assert "released_count BIGINT" in sql
    assert "completed_count BIGINT" in sql
    assert "no link, email, token, or Auth payload" in sql
    assert "A manual status read may safely finish an already expired lease" in sql
    assert "v_operation.lease_expires_at <= v_now" in sql
    assert "completion_category = 'ambiguous'" in sql


def test_retention_cleanup_is_terminal_only_and_server_role_only() -> None:
    sql = _sql()

    assert "CREATE OR REPLACE FUNCTION public.cleanup_invite_resend_retention" in sql
    assert "status IN ('completed', 'released')" in sql
    assert "COALESCE(completed_at, released_at) <= NOW() - INTERVAL '72 hours'" in sql
    assert "idempotency_logs" not in sql
    assert "operation.status = 'reserved'" in sql
    assert "GRANT EXECUTE ON FUNCTION public.cleanup_invite_resend_retention()" in sql
