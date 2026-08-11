"""Structural security tests for the PA database migrations."""

from __future__ import annotations

from pathlib import Path


MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "supabase" / "migrations"


def _migration(name: str) -> str:
    return (MIGRATIONS_DIR / name).read_text(encoding="utf-8")


def test_tabelas_pa_devem_ter_rls_e_leitura_tenant_scoped() -> None:
    migration = _migration("049_pa_results_foundation.sql")
    tables = (
        "pa_insurance_plans",
        "pa_operational_entries",
        "pa_operational_entry_versions",
        "pa_campaign_sector_t0",
    )

    for table in tables:
        assert f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY" in migration
        assert f"ON public.{table}" in migration
        assert "hospital_id = (SELECT public.user_hospital_id())" in migration
        assert "AND (SELECT public.is_manager())" in migration


def test_tabelas_pa_devem_bloquear_dml_direto_e_conceder_apenas_select() -> None:
    migration = _migration("049_pa_results_foundation.sql")

    assert "REVOKE INSERT, UPDATE, DELETE" in migration
    assert "FROM anon, authenticated" in migration
    assert "GRANT SELECT" in migration
    assert "TO authenticated" in migration


def test_funcoes_de_mutacao_pa_devem_ser_security_definer_e_derivar_sessao() -> None:
    migration = _migration("051_pa_results_versioned_mutations.sql")
    functions = (
        "create_pa_operational_entry",
        "correct_pa_operational_entry",
        "void_pa_operational_entry",
        "reopen_pa_operational_entry",
    )

    assert migration.count("LANGUAGE plpgsql\nSECURITY DEFINER") >= len(functions)
    assert migration.count("v_actor_id UUID := auth.uid()") == len(functions)
    assert migration.count("v_hospital_id UUID := public.user_hospital_id()") == len(
        functions
    )
    assert migration.count("NOT public.is_manager()") >= len(functions)
    for function in functions:
        assert f"CREATE OR REPLACE FUNCTION public.{function}" in migration
        assert f"GRANT EXECUTE ON FUNCTION public.{function}" in migration
        assert f"REVOKE EXECUTE ON FUNCTION public.{function}" in migration
        assert f"public.{function}" in migration


def test_rpc_de_mutacao_rejeita_contextos_cross_tenant_em_path_query_e_body() -> None:
    migration = _migration("051_pa_results_versioned_mutations.sql")
    create_start = migration.index(
        "CREATE OR REPLACE FUNCTION public.create_pa_operational_entry"
    )
    create_end = migration.index(
        "CREATE OR REPLACE FUNCTION public.correct_pa_operational_entry"
    )
    create_block = migration[create_start:create_end]

    assert "s.hospital_id = v_hospital_id" in create_block
    assert "ip.hospital_id = v_hospital_id" in create_block
    assert "VALUES (\n        p_entry_id, v_hospital_id" in create_block

    for function in (
        "correct_pa_operational_entry",
        "void_pa_operational_entry",
        "reopen_pa_operational_entry",
    ):
        start = migration.index(f"CREATE OR REPLACE FUNCTION public.{function}")
        end = migration.find("CREATE OR REPLACE FUNCTION public.", start + 1)
        block = migration[start:] if end == -1 else migration[start:end]
        assert "WHERE id = p_entry_id" in block
        assert "AND hospital_id = v_hospital_id" in block
        assert "v_actor_id" in block
        assert "v_hospital_id" in block


def test_funcoes_de_mutacao_pa_nao_devem_ser_executaveis_por_anon() -> None:
    migration = _migration("051_pa_results_versioned_mutations.sql")
    functions = (
        "create_pa_operational_entry",
        "correct_pa_operational_entry",
        "void_pa_operational_entry",
        "reopen_pa_operational_entry",
    )

    for function in functions:
        start = migration.index(f"REVOKE EXECUTE ON FUNCTION public.{function}")
        end = migration.index("GRANT EXECUTE", start)
        revoke_block = migration[start:end]
        assert (
            "FROM PUBLIC, anon" in revoke_block or "FROM PUBLIC, anon;" in revoke_block
        )


def test_mutacoes_pa_devem_preservar_cadeia_append_only_e_transicoes() -> None:
    migration = _migration("049_pa_results_foundation.sql")

    assert "CREATE TRIGGER pa_operational_entry_versions_immutable" in migration
    assert (
        "BEFORE UPDATE OR DELETE ON public.pa_operational_entry_versions" in migration
    )
    assert "CREATE TRIGGER pa_campaign_sector_t0_immutable" in migration
    assert "BEFORE UPDATE OR DELETE ON public.pa_campaign_sector_t0" in migration
    assert "PA initial version must be the first active version" in migration
    assert "PA correction must follow the current active version" in migration
    assert "PA void must follow the current active version" in migration
    assert "PA reopen must follow a void version" in migration


def test_rpc_de_analise_deve_ser_tenant_scoped_e_manager_only() -> None:
    migration = _migration("052_pa_results_analysis.sql")

    assert "CREATE OR REPLACE FUNCTION public.get_pa_analysis_t0_state" in migration
    assert "SECURITY DEFINER" in migration
    assert "v_hospital_id UUID := public.user_hospital_id()" in migration
    assert "NOT public.is_manager()" in migration
    assert "WHERE t0.hospital_id = v_hospital_id" in migration
    assert "REVOKE ALL ON FUNCTION public.get_pa_analysis_t0_state" in migration
    assert "FROM PUBLIC, anon" in migration
    assert "TO authenticated" in migration


def test_auditoria_pa_deve_ser_agregada_e_nao_conter_dados_clinicos() -> None:
    migration = _migration("051_pa_results_versioned_mutations.sql").lower()

    assert "append_pa_operational_audit" in migration
    assert "p_ip_address" in migration
    assert "p_user_agent" in migration
    assert "pa_operational_result_created" in migration
    assert "pa_operational_result_corrected" in migration
    assert "pa_operational_result_voided" in migration
    assert "pa_operational_result_reopened" in migration
    assert "patient" not in migration
    assert "diagnos" not in migration
    assert "cpf" not in migration
