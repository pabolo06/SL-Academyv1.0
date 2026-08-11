"""Regression coverage for append-only PA entry mutations."""

from copy import deepcopy
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch
from uuid import UUID

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from models.pa_results import (
    PAOperationalEntryCorrection,
    PAOperationalEntryCreate,
    PAOperationalEntryReopen,
    PAOperationalEntryVoid,
)
from services.pa_results_service import PAAuditContext, PAResultsService
from api.routes import pa_results
from core.database import get_db
from main import app

from .test_pa_results_base import DatabaseStub

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
ENTRY_ID = "60000000-0000-0000-0000-000000000001"
VERSION_ID = "70000000-0000-0000-0000-000000000001"
ACTOR_ID = "40000000-0000-0000-0000-000000000001"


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
        ip_address="127.0.0.1",
        user_agent="pytest",
    )


class _TransactionalPAQuery:
    """Minimal Supabase query used to inspect the fake database after a failure."""

    def __init__(self, db: "_TransactionalPAIntegrationDb", table_name: str) -> None:
        self.db = db
        self.table_name = table_name
        self.filters: list[tuple[str, str, object]] = []
        self.limit_value: int | None = None

    def select(self, *_args: object, **_kwargs: object) -> "_TransactionalPAQuery":
        return self

    def eq(self, field: str, value: object) -> "_TransactionalPAQuery":
        self.filters.append(("eq", field, value))
        return self

    def limit(self, value: int) -> "_TransactionalPAQuery":
        self.limit_value = value
        return self

    def execute(self) -> SimpleNamespace:
        rows = self.db.tables.get(self.table_name, [])
        for operation, field, value in self.filters:
            if operation == "eq":
                rows = [row for row in rows if row.get(field) == value]
        if self.limit_value is not None:
            rows = rows[: self.limit_value]
        return SimpleNamespace(data=deepcopy(rows))


class _TransactionalPAIntegrationDb:
    """Stateful RPC double that rolls back all writes when audit fails."""

    def __init__(self) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {
            "pa_operational_entries": [
                {
                    "id": ENTRY_ID,
                    "hospital_id": HOSPITAL_ID,
                    "current_version_id": VERSION_ID,
                }
            ],
            "pa_operational_entry_versions": [
                {
                    "id": VERSION_ID,
                    "hospital_id": HOSPITAL_ID,
                    "entry_id": ENTRY_ID,
                    "version_type": "initial",
                    "status": "active",
                    **_counters(),
                }
            ],
            "audit_logs_immutable": [
                {
                    "id": "audit-before-mutation",
                    "event_type": "pa_operational_result_created",
                    "resource_id": ENTRY_ID,
                }
            ],
        }
        self.audit_attempts = 0
        self.rpc_calls: list[tuple[str, dict[str, Any]]] = []

    def table(self, name: str) -> _TransactionalPAQuery:
        return _TransactionalPAQuery(self, name)

    def rpc(self, name: str, params: dict[str, Any]) -> "_TransactionalPARpc":
        self.rpc_calls.append((name, params))
        return _TransactionalPARpc(self, name, params)


class _TransactionalPARpc:
    """Apply a correction to a private snapshot, then fail during its audit."""

    def __init__(
        self,
        db: _TransactionalPAIntegrationDb,
        name: str,
        params: dict[str, Any],
    ) -> None:
        self.db = db
        self.name = name
        self.params = params

    def execute(self) -> SimpleNamespace:
        if self.name != "correct_pa_operational_entry":
            raise AssertionError(f"Unexpected RPC: {self.name}")

        before = deepcopy(self.db.tables)
        try:
            entry = next(
                row
                for row in self.db.tables["pa_operational_entries"]
                if row["id"] == self.params["p_entry_id"]
            )
            current_version = next(
                row
                for row in self.db.tables["pa_operational_entry_versions"]
                if row["id"] == entry["current_version_id"]
            )
            self.db.tables["pa_operational_entry_versions"].append(
                {
                    "id": self.params["p_version_id"],
                    "hospital_id": HOSPITAL_ID,
                    "entry_id": ENTRY_ID,
                    "previous_version_id": current_version["id"],
                    "version_type": "correction",
                    "status": "active",
                    "pa_visits": self.params["p_pa_visits"],
                    "pa_originated_admissions": self.params[
                        "p_pa_originated_admissions"
                    ],
                    "ward_originated_requests": self.params[
                        "p_ward_originated_requests"
                    ],
                    "ward_denials": self.params["p_ward_denials"],
                    "icu_originated_requests": self.params["p_icu_originated_requests"],
                    "icu_as_ward_cases": self.params["p_icu_as_ward_cases"],
                    "reason": self.params["p_reason"],
                }
            )
            entry["current_version_id"] = self.params["p_version_id"]
            self.db.tables["audit_logs_immutable"].append(
                {
                    "event_type": "pa_operational_result_corrected",
                    "resource_id": ENTRY_ID,
                    "new_version_id": self.params["p_version_id"],
                }
            )
            self.db.audit_attempts += 1
            raise TimeoutError("controlled audit timeout")
        except Exception:
            self.db.tables = before
            raise


def test_entry_requests_require_all_counters_and_enforce_relationships() -> None:
    payload = PAOperationalEntryCreate(
        sector_id=UUID("20000000-0000-0000-0000-000000000001"),
        insurance_plan_id=UUID("30000000-0000-0000-0000-000000000001"),
        competence_month=date(2026, 7, 1),
        **_counters(),
    )
    assert payload.pa_visits == 10

    with pytest.raises(ValidationError):
        PAOperationalEntryCreate(
            sector_id=UUID("20000000-0000-0000-0000-000000000001"),
            insurance_plan_id=UUID("30000000-0000-0000-0000-000000000001"),
            competence_month=date(2026, 7, 1),
            **{**_counters(), "pa_originated_admissions": 11},
        )

    with pytest.raises(ValidationError):
        PAOperationalEntryCreate(
            sector_id=UUID("20000000-0000-0000-0000-000000000001"),
            insurance_plan_id=UUID("30000000-0000-0000-0000-000000000001"),
            competence_month=date(2026, 7, 1),
            **{**_counters(), "icu_as_ward_cases": 7},
        )


def test_mutation_reasons_are_trimmed_and_tenant_injection_is_forbidden() -> None:
    correction = PAOperationalEntryCorrection(
        expected_version_id=UUID(VERSION_ID),
        reason="  Ajuste validado  ",
        **_counters(),
    )
    assert correction.reason == "Ajuste validado"

    with pytest.raises(ValidationError):
        PAOperationalEntryVoid(
            expected_version_id=UUID(VERSION_ID),
            reason=" ",
            hospital_id=HOSPITAL_ID,
        )

    with pytest.raises(ValidationError):
        PAOperationalEntryReopen(
            expected_version_id=UUID(VERSION_ID),
            reason="Reabertura",
            **{**_counters(), "hospital_id": HOSPITAL_ID},
        )


def test_create_entry_uses_single_transaction_rpc_and_no_idempotency_key() -> None:
    db = DatabaseStub({}, {"entry_id": ENTRY_ID, "version_id": VERSION_ID})
    service = PAResultsService(db)
    payload = PAOperationalEntryCreate(
        sector_id=UUID("20000000-0000-0000-0000-000000000001"),
        insurance_plan_id=UUID("30000000-0000-0000-0000-000000000001"),
        competence_month=date(2026, 7, 1),
        **_counters(),
    )

    result = service.create_operational_entry(payload, _audit_context())

    assert result["entry_id"] == ENTRY_ID
    function_name, params = db.rpc_calls[0]
    assert function_name == "create_pa_operational_entry"
    assert params["p_sector_id"] == "20000000-0000-0000-0000-000000000001"
    assert params["p_insurance_plan_id"] == "30000000-0000-0000-0000-000000000001"
    assert params["p_competence_month"] == "2026-07-01"
    assert params["p_pa_visits"] == 10
    assert params["p_icu_as_ward_cases"] == 1
    assert UUID(params["p_entry_id"])
    assert UUID(params["p_version_id"])
    assert len(params["p_audit_signature"]) == 64
    assert "p_idempotency_key" not in params


def _mutation_response(
    version_type: str, status: str, previous_version_id: str | None = None
):
    return {
        "entry_id": ENTRY_ID,
        "version_id": VERSION_ID,
        "previous_version_id": previous_version_id,
        "version_type": version_type,
        "status": status,
        "sector_id": "20000000-0000-0000-0000-000000000001",
        "insurance_plan_id": "30000000-0000-0000-0000-000000000001",
        "competence_month": "2026-07-01",
        **_counters(),
        "reason": "Alteracao operacional" if version_type != "initial" else None,
        "created_by": ACTOR_ID,
        "created_by_name": "GestorOperacional",
        "created_at": "2026-07-22T12:00:00+00:00",
    }


@pytest.mark.parametrize(
    (
        "method",
        "path",
        "payload",
        "service_method",
        "expected_status",
        "version_type",
        "status",
    ),
    [
        (
            "post",
            "/entries",
            {
                "sector_id": "20000000-0000-0000-0000-000000000001",
                "insurance_plan_id": "30000000-0000-0000-0000-000000000001",
                "competence_month": "2026-07-01",
                **_counters(),
            },
            "create_operational_entry",
            201,
            "initial",
            "active",
        ),
        (
            "post",
            f"/entries/{ENTRY_ID}/correction",
            {"expected_version_id": VERSION_ID, "reason": "Correcao", **_counters()},
            "correct_operational_entry",
            200,
            "correction",
            "active",
        ),
        (
            "post",
            f"/entries/{ENTRY_ID}/void",
            {"expected_version_id": VERSION_ID, "reason": "Anulacao"},
            "void_operational_entry",
            200,
            "void",
            "void",
        ),
        (
            "post",
            f"/entries/{ENTRY_ID}/reopen",
            {"expected_version_id": VERSION_ID, "reason": "Reabertura", **_counters()},
            "reopen_operational_entry",
            200,
            "reopen",
            "active",
        ),
    ],
)
def test_respostas_de_mutacao_incluem_autoria_sanitizada(
    method: str,
    path: str,
    payload: dict[str, Any],
    service_method: str,
    expected_status: int,
    version_type: str,
    status: str,
) -> None:
    manager = {
        "user_id": ACTOR_ID,
        "email": "manager@pa-tests.invalid",
        "role": "manager",
        "hospital_id": HOSPITAL_ID,
    }
    app.dependency_overrides[pa_results._manager] = lambda: manager
    app.dependency_overrides[pa_results.check_pa_mutation_rate_limit] = lambda: None
    app.dependency_overrides[get_db] = lambda: object()
    response_payload = _mutation_response(version_type, status)

    try:
        with patch("middleware.auth.session_manager.get_session", return_value=None):
            with patch(
                "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
                return_value=manager,
            ):
                with patch.object(
                    PAResultsService, service_method, return_value=response_payload
                ):
                    response = getattr(
                        TestClient(app, raise_server_exceptions=False), method
                    )(
                        f"/api/manager/pa-results{path}",
                        json=payload,
                        headers={
                            "Origin": "http://localhost:3000",
                            "Content-Type": "application/json",
                        },
                    )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == expected_status
    body = response.json()
    assert body["created_by"] == ACTOR_ID
    assert body["created_by_name"] == "GestorOperacional"
    assert "@" not in body["created_by_name"]
    assert all(
        field not in body for field in ("email", "ip_address", "user_agent", "hmac")
    )
    serialized = response.text.lower()
    assert all(
        marker not in serialized
        for marker in (
            "raw-token",
            "raw-secret",
            "manager@pa-tests.invalid",
            "203.0.113.77",
            "sensitive-ua",
            "patient diagnosis",
            "audit_signature",
        )
    )
    assert "Alteracao operacional" in body["reason"] if body["reason"] else True


def test_integration_timeout_rolls_back_version_pointer_and_audit() -> None:
    """A failed mutation must leave the previously committed aggregate intact."""
    from fastapi.testclient import TestClient

    from api.routes import pa_results
    from core.database import get_db
    from main import app

    db = _TransactionalPAIntegrationDb()
    audits_before = db.table("audit_logs_immutable").select("*").execute().data
    manager = {
        "user_id": ACTOR_ID,
        "email": "manager@example.com",
        "hospital_id": HOSPITAL_ID,
        "role": "manager",
    }
    app.dependency_overrides[pa_results._manager] = lambda: manager
    app.dependency_overrides[pa_results.check_pa_mutation_rate_limit] = lambda: None
    app.dependency_overrides[get_db] = lambda: db

    try:
        with patch("middleware.auth.session_manager.get_session", return_value=None):
            with patch(
                "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
                return_value=manager,
            ):
                with TestClient(app, raise_server_exceptions=False) as client:
                    response = client.post(
                        f"/api/manager/pa-results/entries/{ENTRY_ID}/correction",
                        json={
                            "expected_version_id": VERSION_ID,
                            "reason": "Ajuste que falha durante a auditoria",
                            **_counters(),
                        },
                        headers={
                            "Content-Type": "application/json",
                            "Origin": "http://localhost:3001",
                        },
                    )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code >= 400
    assert db.audit_attempts == 1
    assert len(db.rpc_calls) == 1

    persisted_entry = (
        db.table("pa_operational_entries").select("*").eq("id", ENTRY_ID).execute().data
    )
    persisted_versions = (
        db.table("pa_operational_entry_versions")
        .select("*")
        .eq("entry_id", ENTRY_ID)
        .execute()
        .data
    )
    persisted_audits = db.table("audit_logs_immutable").select("*").execute().data

    assert persisted_entry == [
        {
            "id": ENTRY_ID,
            "hospital_id": HOSPITAL_ID,
            "current_version_id": VERSION_ID,
        }
    ]
    assert [version["id"] for version in persisted_versions] == [VERSION_ID]
    assert persisted_audits == audits_before


@pytest.mark.parametrize(
    ("marker", "expected_status"),
    [
        ("pa_entry_not_found", 404),
        ("pa_expected_version_conflict", 409),
        ("pa_expected_void_version_conflict", 409),
        ("pa_entry_not_active", 409),
        ("PA counter relationships are invalid", 422),
    ],
)
def test_mutation_database_errors_map_to_safe_http_statuses(
    marker: str,
    expected_status: int,
) -> None:
    with pytest.raises(HTTPException) as exc_info:
        PAResultsService._raise_database_error(Exception(marker))

    assert exc_info.value.status_code == expected_status


def test_versioned_mutation_migration_preserves_chain_and_audits_in_transaction() -> (
    None
):
    migration_path = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "051_pa_results_versioned_mutations.sql"
    )
    migration = migration_path.read_text(encoding="utf-8")
    normalized = " ".join(migration.split())

    assert "CREATE OR REPLACE FUNCTION public.create_pa_operational_entry" in migration
    assert "CREATE OR REPLACE FUNCTION public.correct_pa_operational_entry" in migration
    assert "CREATE OR REPLACE FUNCTION public.void_pa_operational_entry" in migration
    assert "CREATE OR REPLACE FUNCTION public.reopen_pa_operational_entry" in migration
    assert "pa_operational_result_created" in migration
    assert "pa_operational_result_corrected" in migration
    assert "pa_operational_result_voided" in migration
    assert "pa_operational_result_reopened" in migration
    assert "FOR UPDATE" in migration
    assert "current_version_id = NULL" in migration
    assert migration.count("PERFORM public.append_pa_operational_audit(") == 4
    assert "previous_version_id" in normalized
    assert "created_by_name" in normalized
    assert "regexp_replace" in normalized
    assert "set_config('statement_timeout', '30s', true)" in normalized
    assert "pa-results-rpc" not in migration
    assert "p_idempotency_key" not in migration
