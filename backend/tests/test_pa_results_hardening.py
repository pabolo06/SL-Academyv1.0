"""Additional regression tests for PA versioning, analysis and RLS contracts."""

from __future__ import annotations

from datetime import date
from pathlib import Path
from unittest.mock import patch
from uuid import UUID

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from models.pa_results import (
    PAOperationalCounters,
    PAOperationalEntryCorrection,
    PAOperationalEntryReopen,
    PAOperationalEntryVoid,
    PAOperationalEntryCreate,
)
from services.pa_results_service import PAAuditContext, PAResultsService

from .test_pa_results_analysis import _context_tables, _entry, _version
from .test_pa_results_base import DatabaseStub

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
ACTOR_ID = "40000000-0000-0000-0000-000000000001"
ENTRY_ID = "60000000-0000-0000-0000-000000000001"
VERSION_ID = "70000000-0000-0000-0000-000000000001"
VOID_VERSION_ID = "70000000-0000-0000-0000-000000000002"
SECTOR_ID = "20000000-0000-0000-0000-000000000001"
PLAN_ID = "30000000-0000-0000-0000-000000000001"


def _counters() -> dict[str, int]:
    return {
        "pa_visits": 10,
        "pa_originated_admissions": 4,
        "ward_originated_requests": 8,
        "ward_denials": 2,
        "icu_originated_requests": 6,
        "icu_as_ward_cases": 1,
    }


def _audit_context() -> PAAuditContext:
    return PAAuditContext(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        ip_address=None,
        user_agent=None,
    )


@pytest.mark.parametrize(
    ("numerator", "denominator", "field"),
    [
        (11, 10, "pa_originated_admissions"),
        (9, 8, "ward_denials"),
        (7, 6, "icu_as_ward_cases"),
    ],
)
def test_cada_relacao_de_contadores_rejeita_numerador_maior(
    numerator: int, denominator: int, field: str
) -> None:
    values = _counters()
    values[field] = numerator
    if field == "pa_originated_admissions":
        values["pa_visits"] = denominator
    elif field == "ward_denials":
        values["ward_originated_requests"] = denominator
    else:
        values["icu_originated_requests"] = denominator

    with pytest.raises(ValidationError):
        PAOperationalCounters(**values)


def test_contadores_preservam_zero_e_rejeitam_inteiros_nao_estritos() -> None:
    zero = PAOperationalCounters(**{field: 0 for field in _counters()})

    assert zero.model_dump() == {field: 0 for field in _counters()}
    with pytest.raises(ValidationError):
        PAOperationalCounters(**{**_counters(), "pa_visits": 1.5})


def test_competencia_deve_ser_primeiro_dia_e_body_nao_controla_tenant() -> None:
    with pytest.raises(ValidationError):
        PAOperationalEntryCreate(
            sector_id=UUID(SECTOR_ID),
            insurance_plan_id=UUID(PLAN_ID),
            competence_month=date(2026, 7, 2),
            **_counters(),
        )

    with pytest.raises(ValidationError):
        PAOperationalEntryCreate(
            sector_id=UUID(SECTOR_ID),
            insurance_plan_id=UUID(PLAN_ID),
            competence_month=date(2026, 7, 1),
            hospital_id=HOSPITAL_ID,
            **_counters(),
        )


def _mutation_database(version_status: str) -> DatabaseStub:
    return DatabaseStub(
        {
            "pa_operational_entry_versions": [
                {
                    "id": VOID_VERSION_ID if version_status == "void" else VERSION_ID,
                    "entry_id": ENTRY_ID,
                    "hospital_id": HOSPITAL_ID,
                    "version_type": version_status,
                    "status": version_status,
                    **_counters(),
                }
            ]
        },
        {
            "id": ENTRY_ID,
            "status": "active" if version_status == "void" else version_status,
        },
    )


def test_correcao_envia_expected_version_e_nao_recebe_tenant_do_cliente() -> None:
    database = _mutation_database("active")
    service = PAResultsService(database)
    payload = PAOperationalEntryCorrection(
        expected_version_id=UUID(VERSION_ID), reason="Ajuste", **_counters()
    )

    with patch.object(service, "_sign_entry_audit", return_value="audit-signature"):
        service.correct_operational_entry(UUID(ENTRY_ID), payload, _audit_context())

    name, params = database.rpc_calls[-1]
    assert name == "correct_pa_operational_entry"
    assert params["p_expected_version_id"] == VERSION_ID
    assert params["p_reason"] == "Ajuste"
    assert "p_hospital_id" not in params
    assert "p_actor_id" not in params


def test_anulacao_envia_apenas_versao_esperada_e_dados_auditaveis() -> None:
    database = _mutation_database("active")
    service = PAResultsService(database)
    payload = PAOperationalEntryVoid(
        expected_version_id=UUID(VERSION_ID), reason="Anulacao"
    )

    with patch.object(service, "_sign_entry_audit", return_value="audit-signature"):
        service.void_operational_entry(UUID(ENTRY_ID), payload, _audit_context())

    name, params = database.rpc_calls[-1]
    assert name == "void_pa_operational_entry"
    assert params["p_expected_version_id"] == VERSION_ID
    assert params["p_reason"] == "Anulacao"
    assert params["p_audit_signature"] == "audit-signature"
    assert "p_hospital_id" not in params
    assert "p_actor_id" not in params


def test_reabertura_exige_versao_void_e_reenvia_os_seis_contadores() -> None:
    database = _mutation_database("void")
    service = PAResultsService(database)
    payload = PAOperationalEntryReopen(
        expected_version_id=UUID(VOID_VERSION_ID), reason="Reabertura", **_counters()
    )

    with patch.object(service, "_sign_entry_audit", return_value="audit-signature"):
        service.reopen_operational_entry(UUID(ENTRY_ID), payload, _audit_context())

    name, params = database.rpc_calls[-1]
    assert name == "reopen_pa_operational_entry"
    assert params["p_expected_version_id"] == VOID_VERSION_ID
    assert {field: params[f"p_{field}"] for field in _counters()} == _counters()
    assert "p_hospital_id" not in params
    assert "p_actor_id" not in params


@pytest.mark.parametrize(
    ("marker", "status"),
    [
        ("pa_expected_version_conflict", 409),
        ("pa_expected_void_version_conflict", 409),
        ("pa_reopen_context_invalid", 409),
        ("pa_entry_not_active", 409),
        ("pa_entry_context_invalid", 404),
    ],
)
def test_transicoes_invalidas_do_banco_tem_status_http_estavel(
    marker: str, status: int
) -> None:
    with pytest.raises(HTTPException) as exc_info:
        PAResultsService._raise_database_error(Exception(marker))

    assert exc_info.value.status_code == status
    assert marker not in str(exc_info.value.detail)


def test_janela_incompleta_nao_disponibiliza_comparacao() -> None:
    february = _entry("2026-02", VERSION_ID)
    database = _context_tables(
        entries=[february],
        versions=[_version(VERSION_ID, february["id"], _counters())],
    )

    result = PAResultsService(database).analyze(
        HOSPITAL_ID,
        UUID("10000000-0000-0000-0000-000000000001"),
        UUID(SECTOR_ID),
        UUID(PLAN_ID),
        30,
    )

    assert result["comparison"]["state"] == "window_incomplete"
    assert result["comparison"]["before"]["consolidated"] is None
    assert result["comparison"]["after"]["consolidated"] is None


def test_mes_do_t0_usa_timezone_do_hospital_antes_de_excluir_competencia() -> None:
    database = _context_tables()
    database.tables["pa_campaign_sector_t0"][0][
        "effective_at"
    ] = "2026-03-01T02:00:00+00:00"
    database.tables["hospitals"][0]["timezone"] = "America/Sao_Paulo"

    result = PAResultsService(database).analyze(
        HOSPITAL_ID,
        UUID("10000000-0000-0000-0000-000000000001"),
        UUID(SECTOR_ID),
        UUID(PLAN_ID),
        30,
    )

    excluded = [
        item for item in result["monthly"] if item["availability"] == "excluded"
    ]
    assert [item["competence_month"] for item in excluded] == [date(2026, 2, 1)]


def test_migrations_preservam_invariantes_de_tenant_auditoria_e_append_only() -> None:
    root = Path(__file__).resolve().parents[2]
    foundation = (root / "supabase/migrations/049_pa_results_foundation.sql").read_text(
        encoding="utf-8"
    )
    t0 = (root / "supabase/migrations/050_pa_results_t0.sql").read_text(
        encoding="utf-8"
    )
    mutations = (
        root / "supabase/migrations/051_pa_results_versioned_mutations.sql"
    ).read_text(encoding="utf-8")

    for table in (
        "pa_insurance_plans",
        "pa_operational_entries",
        "pa_operational_entry_versions",
        "pa_campaign_sector_t0",
    ):
        assert f"ALTER TABLE public.{table} ENABLE ROW LEVEL SECURITY" in foundation
        assert "hospital_id = (SELECT public.user_hospital_id())" in foundation

    assert (
        "BEFORE UPDATE OR DELETE ON public.pa_operational_entry_versions" in foundation
    )
    assert "BEFORE UPDATE OR DELETE ON public.pa_campaign_sector_t0" in foundation
    assert "FOR UPDATE" in mutations
    assert mutations.count("PERFORM public.append_pa_operational_audit(") == 4
    assert "regexp_replace" in mutations
    assert (
        "CREATE OR REPLACE FUNCTION public.pa_operational_entry_response" in mutations
    )
    assert "'created_by', p_version.created_by" in mutations
    assert "'created_by_name', LEFT" in mutations
    assert "created_by_name" in mutations
    assert "p_audit_signature" in mutations

    assert "ORDER BY m.effective_at ASC, m.event_id ASC" in t0
    assert "completed_at <= e.effective_at" in t0
    assert "entered_scope_at <= e.effective_at" in t0
    assert "exited_scope_at IS NULL OR a.exited_scope_at > e.effective_at" in t0
    assert "started_at <= e.effective_at" in t0
    assert "ended_at IS NULL OR dta.ended_at > e.effective_at" in t0
    assert "pg_advisory_xact_lock" in t0
    assert "ON CONFLICT (hospital_id, campaign_id, sector_id) DO NOTHING" in t0


def test_sanitizador_de_autor_remove_controles_sem_incluir_metadados() -> None:
    name = PAResultsService._sanitize_created_by_name("  Gestor\nOperacional\x00  ")

    assert name == "GestorOperacional"
    assert "@" not in name
    assert all(
        field not in name for field in ("email", "ip_address", "user_agent", "hmac")
    )
