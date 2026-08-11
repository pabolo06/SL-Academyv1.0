"""Contract coverage for the temporal PA T0 evaluator migration."""

from pathlib import Path


MIGRATION_PATH = (
    Path(__file__).resolve().parents[2]
    / "supabase"
    / "migrations"
    / "050_pa_results_t0.sql"
)
LESSONLESS_FIX_MIGRATION_PATH = (
    Path(__file__).resolve().parents[2]
    / "supabase"
    / "migrations"
    / "053_pa_t0_without_lessons_does_not_block_campaign.sql"
)


def _migration() -> str:
    return MIGRATION_PATH.read_text(encoding="utf-8")


def _lessonless_fix_migration() -> str:
    return LESSONLESS_FIX_MIGRATION_PATH.read_text(encoding="utf-8")


def test_campaign_without_lessons_leaves_t0_pending_without_aborting_activation() -> (
    None
):
    migration = _lessonless_fix_migration()
    normalized = " ".join(migration.split())

    assert (
        "CREATE OR REPLACE FUNCTION public.evaluate_mandatory_campaign_sector_t0"
        in migration
    )
    assert "RAISE EXCEPTION 'pa_t0_track_without_lessons'" not in migration
    assert "'reason', 'track_without_lessons'" in normalized
    assert "'status', 'pending'" in normalized


def test_t0_migration_exposes_synchronous_rpc_and_temporal_metrics() -> None:
    migration = _migration()
    normalized = " ".join(migration.split())

    assert (
        "CREATE OR REPLACE FUNCTION public.get_mandatory_campaign_sector_t0_metrics"
        in migration
    )
    assert (
        "CREATE OR REPLACE FUNCTION public.evaluate_mandatory_campaign_sector_t0"
        in migration
    )
    assert "LANGUAGE plpgsql SECURITY DEFINER" in normalized
    assert "PERFORM set_config('statement_timeout', '30s', true)" in normalized
    assert "pg_advisory_xact_lock" in migration
    assert "ORDER BY m.effective_at ASC, m.event_id ASC" in normalized
    assert "lc.completed_at <= e.effective_at" in normalized
    assert "a.entered_scope_at <= e.effective_at" in normalized
    assert (
        "a.exited_scope_at IS NULL OR a.exited_scope_at > e.effective_at" in normalized
    )
    assert "dta.started_at <= e.effective_at" in normalized
    assert "dta.ended_at IS NULL OR dta.ended_at > e.effective_at" in normalized


def test_population_is_tenant_scoped_and_honors_active_profile_and_scope_precedence() -> (
    None
):
    migration = _migration()
    normalized = " ".join(migration.split())

    assert "p.hospital_id = p_hospital_id" in normalized
    assert "p.role = 'doctor'" in normalized
    assert "p.created_at <= e.effective_at" in normalized
    assert "p.deleted_at IS NULL OR p.deleted_at > e.effective_at" in normalized
    assert "mandatory_campaign_doctor_overrides o" in migration
    assert "o.action = 'exclude'" in normalized
    assert "o.action = 'include'" in normalized
    assert "mandatory_campaign_assignments a" in migration
    assert "COUNT(DISTINCT" not in normalized
    assert "SELECT DISTINCT e.event_id, e.effective_at, p.id AS doctor_id" in normalized


def test_explicit_include_bypasses_campaign_scopes_but_keeps_sector_membership() -> (
    None
):
    migration = _migration()
    normalized = " ".join(migration.split())

    include_start = normalized.index("o.action = 'include'")
    include_branch = normalized[
        include_start : normalized.index(
            "event_metrics AS", include_start
        )  # noqa: E203
    ]  # noqa: E203

    assert "mandatory_campaign_assignments a" in include_branch
    assert "dta.started_at <= e.effective_at" in normalized
    assert "t.sector_id = p_sector_id" in normalized
    assert "mandatory_campaign_sector_scopes css" not in include_branch
    assert "mandatory_campaign_team_scopes cts" not in include_branch
    assert "o.action = 'exclude'" in normalized


def test_integral_completion_uses_all_non_deleted_lessons() -> None:
    migration = _migration()
    normalized = " ".join(migration.split())

    assert "WHERE l.track_id = c.track_id" in normalized
    assert "l.deleted_at IS NULL" in normalized
    assert "NOT EXISTS ( SELECT 1 FROM public.lesson_completions lc" in normalized
    assert "lc.lesson_id = l.id" in normalized
    assert "lc.completed_at <= e.effective_at" in normalized
    assert "COUNT(ed.doctor_id) FILTER" in normalized


def test_snapshot_is_scalar_immutable_and_audited_by_source_event() -> None:
    migration = _migration()
    normalized = " ".join(migration.split())

    assert "INSERT INTO public.pa_campaign_sector_t0" in migration
    assert "effective_at, fixed_at, eligible_count, completed_count" in normalized
    assert "ON CONFLICT (hospital_id, campaign_id, sector_id) DO NOTHING" in normalized
    assert "pa_campaign_sector_t0_fixed" in migration
    assert "'source_event_id', v_candidate.event_id" in normalized
    assert "PERFORM public.append_mandatory_campaign_audit" in migration
    assert "array_agg" not in migration.lower()
    assert "jsonb_agg" not in migration.lower()
    assert "patient" not in migration.lower()
    assert "diagnos" not in migration.lower()
    assert "cpf" not in migration.lower()


def test_retroactive_events_cannot_move_an_existing_t0() -> None:
    migration = _migration()
    normalized = " ".join(migration.split())

    assert "FROM public.pa_campaign_sector_t0 t0" in migration
    assert (
        "RETURN jsonb_build_object( 'status', 'fixed', 'replayed', true" in normalized
    )
    assert "later events can only return that row and never recalculate it" in migration
    assert "ORDER BY m.effective_at ASC, m.event_id ASC" in normalized


def test_existing_completion_and_assignment_flows_trigger_evaluation_synchronously() -> (
    None
):
    migration = _migration()
    normalized = " ".join(migration.split())

    assert (
        "AFTER INSERT OR UPDATE OR DELETE ON public.mandatory_campaign_assignments"
        in normalized
    )
    assert "DEFERRABLE INITIALLY DEFERRED" in normalized
    assert "AFTER INSERT ON public.lesson_completions" in normalized
    assert "evaluate_t0_after_campaign_assignment" in migration
    assert "evaluate_t0_after_lesson_completion" in migration
    assert "evaluate_t0_after_reconciliation_event" in migration
    assert (
        "AFTER INSERT ON public.mandatory_campaign_reconciliation_events" in normalized
    )
    assert "evaluate_mandatory_campaign_sector_t0(" in migration


def test_rpc_acl_does_not_expose_trigger_helpers_or_anon_execution() -> None:
    migration = _migration()
    normalized = " ".join(migration.split())

    assert (
        "REVOKE EXECUTE ON FUNCTION public.evaluate_mandatory_campaign_sector_t0"
        in migration
    )
    assert (
        "GRANT EXECUTE ON FUNCTION public.evaluate_mandatory_campaign_sector_t0"
        in migration
    )
    assert "FROM PUBLIC, anon" in normalized
    assert (
        "REVOKE ALL ON FUNCTION public.evaluate_t0_after_campaign_assignment()"
        in normalized
    )
    assert (
        "REVOKE ALL ON FUNCTION public.evaluate_t0_after_lesson_completion()"
        in normalized
    )
