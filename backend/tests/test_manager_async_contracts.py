"""Tests for manager-only async AI/CDSS contracts."""

import os
import sys
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, PropertyMock, patch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

with patch("core.database.Database") as _mock_database:
    _mock_database.get_client.return_value = MagicMock()
    _mock_database.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient
    from main import app

from api.routes import cdss  # noqa: E402
from core.database import get_db  # noqa: E402
from utils.celery_status import _LOCAL_TASK_METADATA, _LOCAL_TASK_OWNERS  # noqa: E402


MOCK_MANAGER = {
    "user_id": "mgr-async-1",
    "email": "manager@test.com",
    "role": "manager",
    "hospital_id": "hospital-1",
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

MOCK_DOCTOR = {
    "user_id": "doc-async-1",
    "email": "doctor@test.com",
    "role": "doctor",
    "hospital_id": "hospital-1",
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}


class _Task:
    """Small Celery task result stub."""

    id = "task-async-1"


class _Query:
    """Supabase query-chain stub returning one matching row."""

    data = {"id": "00000000-0000-0000-0000-000000000001"}

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def is_(self, *_args, **_kwargs):
        return self

    def maybe_single(self):
        return self

    def execute(self):
        return self


class _Db:
    """Supabase client stub."""

    def table(self, _name: str) -> _Query:
        return _Query()


def _client() -> TestClient:
    return TestClient(app, raise_server_exceptions=False)


def _auth_patches(user: dict):
    return (
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    )


def _clear_state() -> None:
    app.dependency_overrides.clear()
    _LOCAL_TASK_OWNERS.clear()
    _LOCAL_TASK_METADATA.clear()


class TestAIAssistantAsyncContract:
    """AI assistant must be async and manager-only."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_manager_assistant_returns_202_with_task_id(self) -> None:
        payload = {"messages": [{"role": "user", "content": "Gerar resumo gerencial"}]}

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch(
                "tasks.ai_tasks.assistant_chat_task.delay", return_value=_Task()
            ):
                response = _client().post("/api/ai/assistant", json=payload)

        assert response.status_code == 202
        assert response.json() == {
            "task_id": "task-async-1",
            "status": "PENDING",
            "message": "Assistant is processing your request in the background.",
        }

    def test_doctor_assistant_returns_403(self) -> None:
        payload = {"messages": [{"role": "user", "content": "Gerar resumo gerencial"}]}

        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().post("/api/ai/assistant", json=payload)

        assert response.status_code == 403

    def test_manager_assistant_task_status_returns_contract(self) -> None:
        _LOCAL_TASK_OWNERS["task-ai-status"] = MOCK_MANAGER["user_id"]

        async_result = MagicMock()
        async_result.status = "SUCCESS"
        async_result.ready.return_value = True
        async_result.successful.return_value = True
        async_result.result = {"response": "ok", "role": "manager"}

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch("celery.result.AsyncResult", return_value=async_result):
                response = _client().get("/api/ai/task/task-ai-status")

        assert response.status_code == 200
        assert response.json() == {
            "task_id": "task-ai-status",
            "status": "SUCCESS",
            "result": {"response": "ok", "role": "manager"},
            "error": None,
        }

    def test_doctor_assistant_task_status_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get("/api/ai/task/task-ai-status")

        assert response.status_code == 403


class TestManagerAIAsyncContract:
    """Managerial AI endpoints must queue read-only reviewable tasks."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_manager_intervention_suggestion_returns_202_with_queued_status(
        self,
    ) -> None:
        payload = {
            "source_type": "team_dossier",
            "team_id": "00000000-0000-0000-0000-000000000011",
            "factors": [],
        }

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch(
                "api.routes.ai.ManagerAIService.validate_intervention_request",
                return_value=None,
            ):
                with patch(
                    "api.routes.ai.AITaskOperationService"
                ) as operation_service_class:
                    operation_service = operation_service_class.return_value
                    operation_service.claim_operation.return_value = {
                        "operation_id": "operation-async-1",
                        "operation_task_id": "task-async-1",
                        "operation_status": "CREATED",
                        "idempotency_conflict": False,
                    }
                    operation_service.mark_queued.return_value = {
                        "operation_status": "QUEUED",
                        "updated": True,
                    }
                    with patch(
                        "tasks.ai_tasks.manager_intervention_suggestion_task.apply_async",
                        return_value=_Task(),
                    ):
                        response = _client().post(
                            "/api/ai/manager/intervention-suggestions",
                            json=payload,
                            headers={"Idempotency-Key": "idem-intervention-1"},
                        )

        assert response.status_code == 202
        assert response.json() == {"task_id": "task-async-1", "status": "queued"}
        assert _LOCAL_TASK_METADATA["task-async-1"]["task_scope"] == "manager_ai"
        assert (
            _LOCAL_TASK_METADATA["task-async-1"]["hospital_id"]
            == MOCK_MANAGER["hospital_id"]
        )

    def test_doctor_intervention_suggestion_returns_403(self) -> None:
        payload = {
            "source_type": "team_dossier",
            "team_id": "00000000-0000-0000-0000-000000000011",
        }

        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().post(
                "/api/ai/manager/intervention-suggestions",
                json=payload,
            )

        assert response.status_code == 403

    def test_intervention_suggestion_requires_matching_source_id(self) -> None:
        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            response = _client().post(
                "/api/ai/manager/intervention-suggestions",
                json={"source_type": "doctor_dossier", "factors": []},
            )

        assert response.status_code == 422

    def test_manager_pattern_summary_returns_202_with_queued_status(self) -> None:
        payload = {
            "source_type": "cockpit",
            "team_id": "00000000-0000-0000-0000-000000000011",
            "theme": "adesao",
            "period_start": "2026-01-01",
            "period_end": "2026-01-31",
            "factors": [],
        }

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch(
                "api.routes.ai.ManagerAIService.validate_pattern_summary_request",
                return_value=None,
            ):
                with patch(
                    "api.routes.ai.AITaskOperationService"
                ) as operation_service_class:
                    operation_service = operation_service_class.return_value
                    operation_service.claim_operation.return_value = {
                        "operation_id": "operation-async-2",
                        "operation_task_id": "task-async-1",
                        "operation_status": "CREATED",
                        "idempotency_conflict": False,
                    }
                    operation_service.mark_queued.return_value = {
                        "operation_status": "QUEUED",
                        "updated": True,
                    }
                    with patch(
                        "tasks.ai_tasks.manager_pattern_summary_task.apply_async",
                        return_value=_Task(),
                    ):
                        response = _client().post(
                            "/api/ai/manager/pattern-summary",
                            json=payload,
                            headers={"Idempotency-Key": "idem-summary-1"},
                        )

        assert response.status_code == 202
        assert response.json() == {"task_id": "task-async-1", "status": "queued"}
        assert (
            _LOCAL_TASK_METADATA["task-async-1"]["task_type"]
            == "manager_pattern_summary"
        )

    def test_pattern_summary_rejects_invalid_period(self) -> None:
        payload = {
            "source_type": "cockpit",
            "period_start": "2026-02-01",
            "period_end": "2026-01-01",
        }

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            response = _client().post("/api/ai/manager/pattern-summary", json=payload)

        assert response.status_code == 422

    def test_doctor_pattern_summary_returns_403(self) -> None:
        """POST /api/ai/manager/pattern-summary must return 403 for doctor role."""
        payload = {
            "source_type": "cockpit",
            "period_start": "2026-01-01",
            "period_end": "2026-01-31",
        }

        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().post("/api/ai/manager/pattern-summary", json=payload)

        assert response.status_code == 403

    def test_manager_ai_task_status_allows_same_hospital_manager(self) -> None:
        _LOCAL_TASK_OWNERS["manager-ai-task"] = "other-manager"
        _LOCAL_TASK_METADATA["manager-ai-task"] = {
            "task_scope": "manager_ai",
            "task_type": "intervention_suggestion",
            "hospital_id": MOCK_MANAGER["hospital_id"],
        }

        async_result = MagicMock()
        async_result.status = "SUCCESS"
        async_result.ready.return_value = True
        async_result.successful.return_value = True
        async_result.result = {
            "title": "Plano de reforco educacional",
            "description": "Rascunho para revisao do gestor.",
            "team_id": "00000000-0000-0000-0000-000000000011",
            "doctor_id": None,
            "due_date": None,
            "origin_type": "ai_suggestion",
            "factors_used": [],
        }

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch("celery.result.AsyncResult", return_value=async_result), patch(
                "services.ai_task_operation_service.AITaskOperationService.get_by_task_id",
                return_value={
                    "user_id": MOCK_MANAGER["user_id"],
                    "hospital_id": MOCK_MANAGER["hospital_id"],
                    "status": "SUCCESS",
                },
            ):
                response = _client().get("/api/ai/task/manager-ai-task")

        assert response.status_code == 200
        assert response.json()["status"] == "SUCCESS"
        assert response.json()["result"]["origin_type"] == "ai_suggestion"


class TestCDSSAsyncContract:
    """CDSS endpoints must be async and manager-only."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_manager_ask_returns_202_with_task_id(self) -> None:
        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch.object(
                cdss.rate_limiter,
                "check_rate_limit",
                new=AsyncMock(return_value=(True, None)),
            ):
                with patch("tasks.ai_tasks.cdss_ask_task.delay", return_value=_Task()):
                    response = _client().post(
                        "/api/cdss/ask",
                        json={"question": "Como revisar o protocolo de sepse?"},
                    )

        assert response.status_code == 202
        assert response.json() == {
            "task_id": "task-async-1",
            "status": "PENDING",
            "message": "Task queued for background processing.",
        }

    def test_ask_preserves_question_length_validation(self) -> None:
        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            response = _client().post("/api/cdss/ask", json={"question": "curta"})

        assert response.status_code == 422

    def test_doctor_ask_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().post(
                "/api/cdss/ask",
                json={"question": "Como revisar o protocolo de sepse?"},
            )

        assert response.status_code == 403

    def test_manager_embed_lesson_returns_202_with_task_id(self) -> None:
        app.dependency_overrides[get_db] = lambda: _Db()

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch(
                "tasks.ai_tasks.embed_single_lesson_task.delay", return_value=_Task()
            ):
                response = _client().post(
                    "/api/cdss/embed/00000000-0000-0000-0000-000000000001"
                )

        assert response.status_code == 202
        assert response.json()["task_id"] == "task-async-1"
        assert response.json()["status"] == "PENDING"

    def test_manager_embed_all_returns_202_with_task_id(self) -> None:
        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch.object(
                type(cdss.cdss_service),
                "embeddings_enabled",
                new_callable=PropertyMock,
                return_value=True,
            ):
                with patch(
                    "tasks.ai_tasks.embed_all_lessons_task.delay", return_value=_Task()
                ):
                    response = _client().post("/api/cdss/embed-all")

        assert response.status_code == 202
        assert response.json()["task_id"] == "task-async-1"
        assert response.json()["status"] == "PENDING"

    def test_doctor_cdss_endpoints_return_403(self) -> None:
        client = _client()

        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            responses = [
                client.post(
                    "/api/cdss/ask",
                    json={"question": "Como revisar o protocolo de sepse?"},
                ),
                client.post("/api/cdss/embed/00000000-0000-0000-0000-000000000001"),
                client.post("/api/cdss/embed-all"),
                client.get("/api/cdss/tasks/task-async-1"),
            ]

        assert [response.status_code for response in responses] == [403, 403, 403, 403]

    def test_manager_task_status_returns_contract(self) -> None:
        _LOCAL_TASK_OWNERS["task-cdss-status"] = MOCK_MANAGER["user_id"]

        async_result = MagicMock()
        async_result.status = "SUCCESS"
        async_result.ready.return_value = True
        async_result.successful.return_value = True
        async_result.result = {"answer": "ok", "citations": [], "sources_found": 0}

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch("celery.result.AsyncResult", return_value=async_result), patch(
                "services.ai_task_operation_service.AITaskOperationService.get_by_task_id",
                return_value={
                    "user_id": MOCK_MANAGER["user_id"],
                    "hospital_id": MOCK_MANAGER["hospital_id"],
                    "status": "SUCCESS",
                },
            ):
                response = _client().get("/api/cdss/tasks/task-cdss-status")

        assert response.status_code == 200
        assert response.json() == {
            "task_id": "task-cdss-status",
            "status": "SUCCESS",
            "result": {"answer": "ok", "citations": [], "sources_found": 0},
            "error": None,
        }

    def test_manager_task_status_returns_404_for_unknown_task(self) -> None:
        async_result = SimpleNamespace(status="PENDING")

        with _auth_patches(MOCK_MANAGER)[0], _auth_patches(MOCK_MANAGER)[1]:
            with patch("celery.result.AsyncResult", return_value=async_result), patch(
                "services.ai_task_operation_service.AITaskOperationService.get_by_task_id",
                return_value=None,
            ):
                response = _client().get("/api/cdss/tasks/unknown-task")

        assert response.status_code == 404
