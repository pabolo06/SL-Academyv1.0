"""Security and transport-contract tests for the managerial PA API."""

from __future__ import annotations

import json
import os
import sys
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://pa-tests.invalid",
    "SUPABASE_ANON_KEY": "pa-test-anon",
    "SUPABASE_SERVICE_KEY": "eyJ.pa-test-service",
    "SESSION_SECRET_KEY": "pa-test-session-secret-with-enough-length",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

from fastapi.testclient import TestClient  # noqa: E402

from api.routes import pa_results  # noqa: E402
from core.database import get_db  # noqa: E402
from main import app  # noqa: E402
from models.pa_results import PAEntriesQuery  # noqa: E402

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
ACTOR_ID = "40000000-0000-0000-0000-000000000001"
CAMPAIGN_ID = "10000000-0000-0000-0000-000000000001"
SECTOR_ID = "20000000-0000-0000-0000-000000000001"
PLAN_ID = "30000000-0000-0000-0000-000000000001"
ENTRY_ID = "60000000-0000-0000-0000-000000000001"
VERSION_ID = "70000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000099"
ALLOWED_ORIGIN = "http://localhost:3000"
PA_PREFIX = "/api/manager/pa-results"

MOCK_DOCTOR = {
    "user_id": "40000000-0000-0000-0000-000000000002",
    "email": "doctor@pa-tests.invalid",
    "role": "doctor",
    "hospital_id": HOSPITAL_ID,
}

MOCK_MANAGER = {
    "user_id": ACTOR_ID,
    "email": "manager@pa-tests.invalid",
    "role": "manager",
    "hospital_id": HOSPITAL_ID,
}

MOCK_OTHER_HOSPITAL_MANAGER = {
    "user_id": "40000000-0000-0000-0000-000000000099",
    "email": "other-manager@pa-tests.invalid",
    "role": "manager",
    "hospital_id": OTHER_HOSPITAL_ID,
}

COUNTERS = {
    "pa_visits": 10,
    "pa_originated_admissions": 4,
    "ward_originated_requests": 8,
    "ward_denials": 2,
    "icu_originated_requests": 6,
    "icu_as_ward_cases": 1,
}


def _client() -> TestClient:
    return TestClient(app, raise_server_exceptions=False)


def _auth_patches(user: dict[str, Any]) -> tuple[Any, Any]:
    return (
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    )


@pytest.fixture(autouse=True)
def _clear_dependency_overrides() -> None:
    app.dependency_overrides.clear()
    yield
    app.dependency_overrides.clear()


class TestPAEndpointAuthorization:
    """Every PA read and write route remains manager-only."""

    def test_sem_sessao_deve_ser_rejeitado_antes_do_banco(self) -> None:
        patches = _auth_patches({})
        with patches[0], patches[1]:
            response = _client().get(f"{PA_PREFIX}/campaigns")

        assert response.status_code in (401, 403)

    @pytest.mark.parametrize(
        ("method", "path", "query"),
        [
            ("get", "/campaigns", None),
            ("get", "/sectors", {"campaign_id": CAMPAIGN_ID}),
            ("get", "/insurance-plans", None),
            ("get", "/entries", None),
            (
                "get",
                "/history",
                {"sector_id": SECTOR_ID, "insurance_plan_id": PLAN_ID},
            ),
            (
                "get",
                "/analysis",
                {
                    "campaign_id": CAMPAIGN_ID,
                    "sector_id": SECTOR_ID,
                    "insurance_plan_id": PLAN_ID,
                },
            ),
        ],
    )
    def test_doctor_deve_receber_403_em_todas_as_leituras_pa(
        self,
        method: str,
        path: str,
        query: dict[str, str] | None,
    ) -> None:
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            response = getattr(_client(), method)(
                f"{PA_PREFIX}{path}",
                params=query,
            )

        assert response.status_code == 403

    @pytest.mark.parametrize(
        ("method", "path", "payload"),
        [
            ("post", "/insurance-plans", {"display_name": "Plano PA"}),
            (
                "patch",
                f"/insurance-plans/{PLAN_ID}/status",
                {"is_active": False, "reason": "Desativacao"},
            ),
            (
                "post",
                "/entries",
                {
                    "sector_id": SECTOR_ID,
                    "insurance_plan_id": PLAN_ID,
                    "competence_month": "2026-07-01",
                    **COUNTERS,
                },
            ),
            (
                "post",
                f"/entries/{ENTRY_ID}/correction",
                {"expected_version_id": VERSION_ID, "reason": "Correcao", **COUNTERS},
            ),
            (
                "post",
                f"/entries/{ENTRY_ID}/void",
                {"expected_version_id": VERSION_ID, "reason": "Anulacao"},
            ),
            (
                "post",
                f"/entries/{ENTRY_ID}/reopen",
                {"expected_version_id": VERSION_ID, "reason": "Reabertura", **COUNTERS},
            ),
        ],
    )
    def test_doctor_deve_receber_403_em_todas_as_mutacoes_pa(
        self,
        method: str,
        path: str,
        payload: dict[str, Any],
    ) -> None:
        headers = {"Origin": ALLOWED_ORIGIN, "Content-Type": "application/json"}
        patches = _auth_patches(MOCK_DOCTOR)
        with patches[0], patches[1]:
            response = getattr(_client(), method)(
                f"{PA_PREFIX}{path}",
                json=payload,
                headers=headers,
            )

        assert response.status_code == 403

    @pytest.mark.parametrize("role", ["nurse", "managerish", "doctor"])
    def test_role_adulterado_deve_ser_rejeitado(self, role: str) -> None:
        user = {**MOCK_MANAGER, "role": role}
        patches = _auth_patches(user)
        with patches[0], patches[1]:
            response = _client().get(f"{PA_PREFIX}/campaigns")

        assert response.status_code == 403

    def test_gestor_de_outro_hospital_nao_acessa_contexto_cross_tenant(self) -> None:
        from .test_pa_results_base import DatabaseStub

        database = DatabaseStub(
            {
                "hospital_sectors": [{"id": SECTOR_ID, "hospital_id": HOSPITAL_ID}],
                "pa_insurance_plans": [{"id": PLAN_ID, "hospital_id": HOSPITAL_ID}],
            }
        )
        app.dependency_overrides[get_db] = lambda: database
        patches = _auth_patches(MOCK_OTHER_HOSPITAL_MANAGER)
        with patches[0], patches[1]:
            response = _client().get(
                f"{PA_PREFIX}/history",
                params={"sector_id": SECTOR_ID, "insurance_plan_id": PLAN_ID},
            )

        assert response.status_code == 404
        assert SECTOR_ID not in response.text
        assert PLAN_ID not in response.text


class _CrossTenantRPCDatabase:
    """Small database double that models the tenant checks performed by PA RPCs."""

    def __init__(self, rpc_error: str) -> None:
        self.rpc_error = rpc_error
        self.rpc_name: str | None = None
        self.rpc_params: dict[str, Any] | None = None

    def table(self, name: str):
        from .test_pa_results_base import QueryStub

        rows = []
        if name == "pa_operational_entry_versions":
            rows = [
                {
                    "id": VERSION_ID,
                    "entry_id": ENTRY_ID,
                    "hospital_id": HOSPITAL_ID,
                    "version_type": "initial",
                    "status": "active",
                }
            ]
        return QueryStub(rows)

    def rpc(self, name: str, params: dict[str, Any]) -> "_CrossTenantRPCDatabase":
        self.rpc_name = name
        self.rpc_params = params
        return self

    def execute(self):
        raise Exception(self.rpc_error)


@pytest.mark.parametrize(
    ("path", "payload", "rpc_error"),
    [
        (
            f"/entries/{ENTRY_ID}/correction",
            {"expected_version_id": VERSION_ID, "reason": "Correcao", **COUNTERS},
            "pa_entry_not_found",
        ),
        (
            "/entries",
            {
                "sector_id": SECTOR_ID,
                "insurance_plan_id": PLAN_ID,
                "competence_month": "2026-07-01",
                **COUNTERS,
            },
            "pa_entry_context_invalid",
        ),
    ],
)
def test_ids_cross_tenant_em_path_e_body_sao_rejeitados_antes_da_resposta(
    path: str, payload: dict[str, Any], rpc_error: str
) -> None:
    database = _CrossTenantRPCDatabase(rpc_error)
    app.dependency_overrides[get_db] = lambda: database
    app.dependency_overrides[pa_results.check_pa_mutation_rate_limit] = lambda: None
    patches = _auth_patches(MOCK_OTHER_HOSPITAL_MANAGER)
    with patches[0], patches[1]:
        response = _client().post(
            f"{PA_PREFIX}{path}",
            json=payload,
            headers={"Origin": ALLOWED_ORIGIN, "Content-Type": "application/json"},
        )

    assert response.status_code == 404
    assert database.rpc_name in {
        "correct_pa_operational_entry",
        "create_pa_operational_entry",
    }
    assert database.rpc_params is not None
    assert "p_hospital_id" not in database.rpc_params
    assert "p_actor_id" not in database.rpc_params


class TestPASecurityBoundaries:
    """CSRF, JSON and limiter guards run before PA writes."""

    @pytest.mark.parametrize(
        ("method", "path", "payload"),
        [
            ("post", "/insurance-plans", {"display_name": "Plano PA"}),
            (
                "patch",
                f"/insurance-plans/{PLAN_ID}/status",
                {"is_active": False, "reason": "Desativacao"},
            ),
            (
                "post",
                "/entries",
                {
                    "sector_id": SECTOR_ID,
                    "insurance_plan_id": PLAN_ID,
                    "competence_month": "2026-07-01",
                    **COUNTERS,
                },
            ),
            (
                "post",
                f"/entries/{ENTRY_ID}/correction",
                {"expected_version_id": VERSION_ID, "reason": "Correcao", **COUNTERS},
            ),
            (
                "post",
                f"/entries/{ENTRY_ID}/void",
                {"expected_version_id": VERSION_ID, "reason": "Anulacao"},
            ),
            (
                "post",
                f"/entries/{ENTRY_ID}/reopen",
                {"expected_version_id": VERSION_ID, "reason": "Reabertura", **COUNTERS},
            ),
        ],
    )
    @pytest.mark.parametrize(
        "headers",
        [
            {"Content-Type": "application/json"},
            {"Origin": "https://attacker.invalid"},
            {"Referer": "https://attacker.invalid/pa"},
        ],
    )
    def test_mutacao_pa_deve_bloquear_csrf_antes_do_banco(
        self,
        method: str,
        path: str,
        payload: dict[str, Any],
        headers: dict[str, str],
    ) -> None:
        database = MagicMock()
        app.dependency_overrides[get_db] = lambda: database
        app.dependency_overrides[pa_results.check_pa_mutation_rate_limit] = lambda: None

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = getattr(_client(), method)(
                f"{PA_PREFIX}{path}",
                json=payload,
                headers=headers,
            )

        assert response.status_code == 403
        assert not database.table.called
        assert not database.rpc.called

    def test_mutacao_pa_deve_exigir_json(self) -> None:
        app.dependency_overrides[get_db] = lambda: MagicMock()
        app.dependency_overrides[pa_results.check_pa_mutation_rate_limit] = lambda: None
        payload = json.dumps({"display_name": "Plano PA"})
        headers = {"Origin": ALLOWED_ORIGIN, "Content-Type": "text/plain"}

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post(
                f"{PA_PREFIX}/insurance-plans",
                content=payload,
                headers=headers,
            )

        assert response.status_code == 422

    def test_mutacao_pa_deve_retornar_retry_after_ao_atingir_limite(
        self, monkeypatch
    ) -> None:
        app.dependency_overrides[get_db] = lambda: MagicMock()

        async def deny_request(**kwargs: Any) -> tuple[bool, int]:
            assert kwargs["identifier"].startswith("pa_results_mutation:")
            assert kwargs["max_requests"] == 30
            assert kwargs["window_seconds"] == 300
            return False, 271

        from utils import rate_limiter as rate_limiter_module

        monkeypatch.setattr(rate_limiter_module.settings, "rate_limit_enabled", True)
        monkeypatch.setattr(
            rate_limiter_module.rate_limiter,
            "check_rate_limit",
            deny_request,
        )
        headers = {"Origin": ALLOWED_ORIGIN, "Content-Type": "application/json"}
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post(
                f"{PA_PREFIX}/insurance-plans",
                json={"display_name": "Plano PA"},
                headers=headers,
            )

        assert response.status_code == 429
        assert response.headers["Retry-After"] == "271"


class TestPAResponsePrivacy:
    """PA read contracts expose only sanitized author identity fields."""

    def test_resposta_de_historico_nao_deve_expor_email_ou_metadados_tecnicos(
        self,
    ) -> None:
        from services.pa_results_service import PAResultsService
        from .test_pa_results_reads import _database

        result = PAResultsService(_database()).list_entries(
            HOSPITAL_ID,
            PAEntriesQuery(),
        )
        item = result["items"][0]

        assert set(item) <= {
            "entry_id",
            "sector_id",
            "insurance_plan_id",
            "competence_month",
            "current_version_id",
            "status",
            "version_type",
            "pa_visits",
            "pa_originated_admissions",
            "ward_originated_requests",
            "ward_denials",
            "icu_originated_requests",
            "icu_as_ward_cases",
            "reason",
            "created_by",
            "created_by_name",
            "created_at",
        }
        assert "email" not in item
        assert "ip_address" not in item
        assert "user_agent" not in item
        assert "audit_signature" not in item

    def test_logs_de_auditoria_nao_devem_conter_payload_ou_metadados_sensiveis(
        self, caplog
    ) -> None:
        from services.pa_results_service import PAAuditContext, PAResultsService

        context = PAAuditContext(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            ip_address="203.0.113.77",
            user_agent="Sensitive-UA/1.0",
        )
        service = PAResultsService(MagicMock())
        sensitive_values = (
            "token=raw-token",
            "secret=raw-secret",
            "private@pa-tests.invalid",
            "203.0.113.77",
            "Sensitive-UA/1.0",
            "patient diagnosis",
            "pa_visits=10",
        )

        with patch(
            "services.pa_results_service.audit_logger.log",
            side_effect=RuntimeError(
                "audit backend unavailable: " + " ".join(sensitive_values)
            ),
        ):
            with caplog.at_level("ERROR"):
                with pytest.raises(HTTPException):
                    service._audit(
                        "pa_operational_result_created",
                        context,
                        ENTRY_ID,
                        None,
                        {"pa_visits": 10, "patient": "patient diagnosis"},
                    )

        rendered_logs = "\n".join(record.getMessage() for record in caplog.records)
        assert "PA audit write failed" in rendered_logs
        assert all(value not in rendered_logs for value in sensitive_values)


class TestPACounterContracts:
    """Counter relationships and percentage precision remain domain rules."""

    def test_contadores_devem_preservar_zero_e_rejeitar_terceira_relacao(self) -> None:
        from models.pa_results import PAOperationalCounters

        zero = PAOperationalCounters(
            pa_visits=0,
            pa_originated_admissions=0,
            ward_originated_requests=0,
            ward_denials=0,
            icu_originated_requests=0,
            icu_as_ward_cases=0,
        )

        assert zero.pa_visits == 0
        with pytest.raises(ValueError):
            PAOperationalCounters(
                pa_visits=10,
                pa_originated_admissions=4,
                ward_originated_requests=8,
                ward_denials=2,
                icu_originated_requests=1,
                icu_as_ward_cases=2,
            )

    def test_taxas_devem_ser_arredondadas_em_seis_casas(self) -> None:
        from services.pa_results_service import PAResultsService

        rates = PAResultsService._rates(
            {
                "pa_visits": 7,
                "pa_originated_admissions": 1,
                "ward_originated_requests": 7,
                "ward_denials": 2,
                "icu_originated_requests": 7,
                "icu_as_ward_cases": 3,
            }
        )

        assert rates["pa_conversion"]["percentage"] == 14.285714
        assert rates["ward_denial"]["percentage"] == 28.571429
        assert rates["icu_reclassification"]["percentage"] == 42.857143
        assert PAResultsService._rate(0, 0)["percentage"] is None


def test_http_exception_sanitization_does_not_return_database_details() -> None:
    from services.pa_results_service import PAResultsService

    with pytest.raises(HTTPException) as exc_info:
        PAResultsService._raise_database_error(
            Exception("pa_entry_not_found token=internal-value email=private@invalid")
        )

    assert exc_info.value.status_code == 404
    assert "internal-value" not in str(exc_info.value.detail)
    assert "private@invalid" not in str(exc_info.value.detail)


@pytest.mark.asyncio
async def test_rate_limiter_deve_ser_fail_closed_quando_redis_nao_estiver_disponivel(
    monkeypatch,
) -> None:
    from utils import rate_limiter as rate_limiter_module

    async def unavailable_redis():
        return None

    monkeypatch.setattr(rate_limiter_module, "get_redis_client", unavailable_redis)

    with pytest.raises(rate_limiter_module.RateLimiterUnavailable):
        await rate_limiter_module.RateLimiter().check_rate_limit(
            "pa_results:test", 30, 300
        )
