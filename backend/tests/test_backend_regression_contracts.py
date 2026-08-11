"""Regression contracts for authentication, destructive admin flows and AI tasks."""

import inspect
import asyncio
import json
import os
import sys
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from starlette.requests import Request
from starlette.responses import Response

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SUPABASE_SERVICE_KEY": "test-service-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "test-hs256-secret-key-for-regression",
    "SUPABASE_JWT_ISSUER": "https://test-project-abc123.supabase.co/auth/v1",
    "SUPABASE_JWT_AUDIENCE": "authenticated",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

import jwt  # noqa: E402

from api.routes import admin  # noqa: E402
from api.routes import auth as auth_routes  # noqa: E402
from api.routes.ai import get_task_status, _queue_manager_ai_task  # noqa: E402
from core.config import settings  # noqa: E402
from middleware.auth import _decode_jwt_local_result  # noqa: E402
from services.ai_task_operation_service import AITaskOperationService  # noqa: E402
from utils.csrf import (  # noqa: E402
    CSRFDependencyUnavailable,
    _now,
    _load_record,
    _redis_or_raise,
    _token_hash,
)
from utils.celery_status import poll_task  # noqa: E402
from utils.purge_deleted import PurgeService  # noqa: E402
from utils.session import SessionDependencyUnavailable, get_current_user  # noqa: E402


JWT_SECRET = "test-hs256-secret-key-for-regression"
JWT_ISSUER = "https://test-project-abc123.supabase.co/auth/v1"
HOSPITAL_ID = "aaaaaaaa-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "bbbbbbbb-0000-0000-0000-000000000002"
SESSION = {
    "session_id": "session-regression-1",
    "jti": "jti-regression-1",
    "user_id": "user-regression-1",
    "hospital_id": HOSPITAL_ID,
    "role": "manager",
    "email": "manager@example.test",
}


@pytest.fixture(autouse=True)
def configure_local_jwt_settings(monkeypatch):
    """Keep JWT contract tests independent from module import order."""
    monkeypatch.setattr(settings, "supabase_jwt_issuer", JWT_ISSUER)
    monkeypatch.setattr(settings, "supabase_jwt_audience", "authenticated")


def _request(
    path: str = "/api/auth/logout", headers: dict[str, str] | None = None
) -> Request:
    raw_headers = [
        (key.lower().encode("latin-1"), value.encode("latin-1"))
        for key, value in (headers or {}).items()
    ]
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": path,
            "headers": raw_headers,
            "client": ("127.0.0.1", 1234),
        }
    )


def _jwt(**overrides: object) -> str:
    payload = {
        "sub": "user-regression-1",
        "iat": int(time.time()),
        "exp": int(time.time()) + 3600,
        "aud": "authenticated",
        "iss": JWT_ISSUER,
        "sid": "session-regression-1",
    }
    payload.update(overrides)
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


class TestJwtTrustBoundary:
    def test_valid_jwt_requires_expected_algorithm_issuer_and_audience(self):
        payload, error_code = _decode_jwt_local_result(_jwt(), JWT_SECRET)

        assert payload["sub"] == "user-regression-1"
        assert error_code == ""

    @pytest.mark.parametrize(
        "overrides,expected_code",
        [
            ({"aud": "other-service"}, "AUTH_JWT_CLAIMS_INVALID"),
            ({"iss": "https://attacker.example"}, "AUTH_JWT_CLAIMS_INVALID"),
            ({"exp": int(time.time()) - 3600}, "AUTH_JWT_EXPIRED"),
            ({"iat": int(time.time()) + 301}, "AUTH_JWT_CLAIMS_INVALID"),
            ({"nbf": int(time.time()) + 301}, "AUTH_JWT_CLAIMS_INVALID"),
        ],
    )
    def test_invalid_jwt_claims_return_stable_error_code(
        self, overrides, expected_code
    ):
        _payload, error_code = _decode_jwt_local_result(_jwt(**overrides), JWT_SECRET)

        assert error_code == expected_code

    @pytest.mark.parametrize("claim", ["sub", "iat", "exp", "aud", "iss"])
    def test_jwt_rejects_each_missing_required_claim(self, claim):
        claims = {
            "sub": "user-regression-1",
            "iat": int(time.time()),
            "exp": int(time.time()) + 3600,
            "aud": "authenticated",
            "iss": JWT_ISSUER,
            "sid": "session-regression-1",
        }
        claims.pop(claim)

        token = jwt.encode(claims, JWT_SECRET, algorithm="HS256")
        _payload, error_code = _decode_jwt_local_result(token, JWT_SECRET)

        assert error_code == "AUTH_JWT_CLAIMS_INVALID"

    def test_jwt_rejects_non_hs256_algorithm_before_decode(self):
        token = jwt.encode(
            {
                "sub": "user-regression-1",
                "iat": int(time.time()),
                "exp": int(time.time()) + 3600,
                "aud": "authenticated",
                "iss": JWT_ISSUER,
                "sid": "session-regression-1",
            },
            JWT_SECRET,
            algorithm="HS384",
        )

        _payload, error_code = _decode_jwt_local_result(token, JWT_SECRET)

        assert error_code == "AUTH_JWT_INVALID"

    def test_jwt_expiration_within_configured_clock_skew_is_accepted(self):
        _payload, error_code = _decode_jwt_local_result(
            _jwt(exp=int(time.time()) - 30), JWT_SECRET
        )

        assert error_code == ""


class TestSessionFailureContracts:
    def test_missing_session_is_401_not_dependency_unavailable(self):
        request = _request(path="/api/auth/me", headers={})

        with patch("utils.session.session_manager.get_session", return_value=None):
            with pytest.raises(HTTPException) as error:
                get_current_user(request)

        assert error.value.status_code == 401

    def test_revocation_store_failure_is_503_with_retry_after(self):
        request = _request(path="/api/auth/me", headers={})

        with patch(
            "utils.session.session_manager.get_session",
            side_effect=SessionDependencyUnavailable("revocation store unavailable"),
        ):
            with pytest.raises(HTTPException) as error:
                get_current_user(request)

        assert error.value.status_code == 503
        assert error.value.detail == "AUTH_SESSION_REVOCATION_UNAVAILABLE"
        assert error.value.headers["Retry-After"]

    @pytest.mark.asyncio
    async def test_logout_revokes_only_the_current_session(self):
        request = _request(headers={"Origin": "http://localhost:3000"})
        request.state.session = SESSION
        response = Response()

        with (
            patch("api.routes.auth.validate_mutation_source"),
            patch("api.routes.auth.session_manager.destroy_session") as destroy,
        ):
            result = await auth_routes.logout(request, response, SESSION)

        assert result.success is True
        destroy.assert_called_once_with(response, SESSION)

    @pytest.mark.asyncio
    async def test_logout_maps_revocation_failure_to_503(self):
        request = _request(headers={"Origin": "http://localhost:3000"})
        request.state.session = SESSION

        with (
            patch("api.routes.auth.validate_mutation_source"),
            patch(
                "api.routes.auth.session_manager.destroy_session",
                side_effect=SessionDependencyUnavailable("redis unavailable"),
            ),
        ):
            with pytest.raises(HTTPException) as error:
                await auth_routes.logout(request, Response(), SESSION)

        assert error.value.status_code == 503
        assert error.value.detail == "AUTH_SESSION_REVOCATION_UNAVAILABLE"


class TestAccountDeletionIdempotency:
    @pytest.mark.asyncio
    async def test_completed_deletion_retry_does_not_repeat_cleanup(self):
        request = _request(
            path="/api/auth/me",
            headers={"Origin": "http://localhost:3000"},
        )
        response = Response()
        admin_db = MagicMock()

        with (
            patch("api.routes.auth.validate_mutation_source"),
            patch("api.routes.auth.session_manager.revoke_user_sessions"),
            patch(
                "api.routes.auth.claim_account_deletion",
                return_value={"id": "operation-1", "status": "completed"},
            ),
            patch("api.routes.auth.session_manager.destroy_session") as destroy,
        ):
            result = await auth_routes.delete_user_account(
                request=request,
                response=response,
                current_user=SESSION,
                admin_db=admin_db,
                logger_service=MagicMock(),
            )

        assert result["success"] is True
        admin_db.table.assert_not_called()
        destroy.assert_called_once_with(response)


class _PurgeQuery:
    def __init__(self, response: SimpleNamespace):
        self.response = response
        self.operations: list[tuple] = []
        self.delete_called = False

    @property
    def not_(self):
        return self

    def select(self, *args, **kwargs):
        self.operations.append(("select", args, kwargs))
        return self

    def delete(self):
        self.delete_called = True
        self.operations.append(("delete",))
        return self

    def eq(self, column, value):
        self.operations.append(("eq", column, value))
        return self

    def is_(self, column, value):
        self.operations.append(("is", column, value))
        return self

    def lt(self, column, value):
        self.operations.append(("lt", column, value))
        return self

    def execute(self):
        return self.response


class _PurgeDb:
    def __init__(self, responses: list[SimpleNamespace]):
        self.responses = responses
        self.queries: list[_PurgeQuery] = []

    def table(self, _table_name):
        query = _PurgeQuery(self.responses[len(self.queries)])
        self.queries.append(query)
        return query


class TestPurgeTenantAndMutationContracts:
    @pytest.mark.asyncio
    async def test_dry_run_filters_by_hospital_and_never_deletes(self):
        db = _PurgeDb([SimpleNamespace(count=2, data=[])])

        result = await PurgeService.purge_table(
            db=db,
            table_name="profiles",
            cutoff_date="2025-01-01T00:00:00",
            hospital_id=HOSPITAL_ID,
            dry_run=True,
        )

        assert result["status"] == "dry_run"
        assert ("eq", "hospital_id", HOSPITAL_ID) in db.queries[0].operations
        assert db.queries[0].delete_called is False

    @pytest.mark.asyncio
    async def test_hospitals_purge_uses_hospital_id_as_scoped_primary_key(self):
        db = _PurgeDb(
            [
                SimpleNamespace(count=1, data=[]),
                SimpleNamespace(data=[{"id": "hospital-record"}]),
            ]
        )

        result = await PurgeService.purge_table(
            db=db,
            table_name="hospitals",
            cutoff_date="2025-01-01T00:00:00",
            hospital_id=HOSPITAL_ID,
            dry_run=False,
        )

        assert result["status"] == "success"
        assert ("eq", "id", HOSPITAL_ID) in db.queries[0].operations
        assert ("eq", "id", HOSPITAL_ID) in db.queries[1].operations
        assert db.queries[1].delete_called is True

    @pytest.mark.asyncio
    @pytest.mark.parametrize("path", ["/api/admin/purge", "/api/admin/purge-deleted"])
    @pytest.mark.parametrize(
        "headers,expected_code",
        [
            ({}, "CSRF_REJECTED"),
            ({"Origin": "https://attacker.example"}, "CSRF_REJECTED"),
            ({"Origin": "http://localhost:3000"}, "CSRF_REJECTED"),
            (
                {
                    "Origin": "http://localhost:3000",
                    "X-CSRF-Token": "expired-token",
                },
                "CSRF_TOKEN_EXPIRED",
            ),
        ],
    )
    async def test_each_purge_alias_rejects_invalid_csrf_before_mutation(
        self, path, headers, expected_code
    ):
        request = _request(path=path, headers=headers)
        purge = AsyncMock()
        expired_record = {
            "session_id": SESSION["session_id"],
            "jti": SESSION["jti"],
            "current_hash": _token_hash("expired-token"),
            "current_issued_at": _now() - 3601,
        }

        with (
            patch("api.routes.admin.purge_service.purge_all_tables", new=purge),
            patch("utils.csrf.get_sync_redis_client") as redis_factory,
        ):
            redis_factory.return_value.get.return_value = json.dumps(expired_record)
            with pytest.raises(HTTPException) as error:
                admin._require_purge_access(request, SESSION)

        assert error.value.status_code == 403
        assert error.value.detail["code"] == expected_code
        purge.assert_not_called()

    def test_purge_handler_uses_session_tenant_and_not_client_input(self):
        source = inspect.getsource(admin.purge_deleted_records)

        assert "_get_purge_hospital_id(current_user)" in source
        assert "hospital_id = body" not in source


class TestAiQueueAndPollingContracts:
    @pytest.mark.asyncio
    async def test_enqueue_uses_session_hospital_and_fixed_task_id(self):
        operation_service = MagicMock()
        operation_service.claim_operation.return_value = {
            "operation_id": "operation-1",
            "operation_task_id": "task-fixed",
            "operation_status": "CREATED",
            "idempotency_conflict": False,
        }
        operation_service.mark_queued.return_value = {"updated": True}
        task = MagicMock()

        with (
            patch(
                "api.routes.ai.AITaskOperationService", return_value=operation_service
            ),
            patch("api.routes.ai._register_manager_ai_task"),
        ):
            result = await _queue_manager_ai_task(
                request_data=SimpleNamespace(
                    model_dump=lambda mode: {"hospital_id": OTHER_HOSPITAL_ID}
                ),
                current_user={"user_id": "user-1", "hospital_id": HOSPITAL_ID},
                task_type="manager_pattern_summary",
                endpoint="/api/ai/manager/pattern-summary",
                idempotency_key="idem-1",
                task=task,
                validate=lambda: None,
            )

        assert result.task_id == "task-fixed"
        claim_kwargs = operation_service.claim_operation.call_args.kwargs
        assert claim_kwargs["hospital_id"] == HOSPITAL_ID
        task.apply_async.assert_called_once_with(
            args=["operation-1", HOSPITAL_ID, {"hospital_id": OTHER_HOSPITAL_ID}],
            task_id="task-fixed",
        )

    @pytest.mark.asyncio
    async def test_enqueue_failure_happens_before_metadata_mutation(self):
        operation_service = MagicMock()
        operation_service.claim_operation.return_value = {
            "operation_id": "operation-1",
            "operation_task_id": "task-fixed",
            "operation_status": "CREATED",
        }
        task = MagicMock()
        task.apply_async.side_effect = RuntimeError("broker unavailable")

        with patch(
            "api.routes.ai.AITaskOperationService", return_value=operation_service
        ):
            with pytest.raises(HTTPException) as error:
                await _queue_manager_ai_task(
                    request_data=SimpleNamespace(model_dump=lambda mode: {}),
                    current_user={"user_id": "user-1", "hospital_id": HOSPITAL_ID},
                    task_type="manager_pattern_summary",
                    endpoint="/api/ai/manager/pattern-summary",
                    idempotency_key="idem-1",
                    task=task,
                    validate=lambda: None,
                )

        assert error.value.status_code == 503
        assert operation_service.mark_queued.call_count == 0

    def test_operation_service_passes_tenant_to_every_transition(self):
        db = MagicMock()
        db.rpc.return_value.execute.return_value = SimpleNamespace(
            data={"operation_status": "STARTED", "updated": True}
        )
        service = AITaskOperationService(db=db)

        service.claim_processing(
            operation_id="operation-1",
            task_id="task-1",
            hospital_id=HOSPITAL_ID,
        )

        assert db.rpc.call_args.args[0] == "claim_ai_task_processing"
        assert db.rpc.call_args.args[1]["p_hospital_id"] == HOSPITAL_ID

    def test_polling_rejects_operation_from_another_hospital(self):
        operation = {
            "user_id": "user-1",
            "hospital_id": OTHER_HOSPITAL_ID,
            "status": "QUEUED",
        }

        with patch(
            "services.ai_task_operation_service.AITaskOperationService.get_by_task_id",
            return_value=operation,
        ):
            with pytest.raises(HTTPException) as error:
                poll_task(
                    "task-1",
                    "user-1",
                    owner_hospital_id=HOSPITAL_ID,
                    require_registered=True,
                )

        assert error.value.status_code == 403

    def test_polling_maps_metadata_dependency_failure_to_503(self):
        from services.ai_task_operation_service import AITaskOperationError

        with patch(
            "services.ai_task_operation_service.AITaskOperationService.get_by_task_id",
            side_effect=AITaskOperationError("metadata timeout"),
        ):
            with pytest.raises(HTTPException) as error:
                poll_task(
                    "task-1",
                    "user-1",
                    owner_hospital_id=HOSPITAL_ID,
                    require_registered=True,
                )

        assert error.value.status_code == 503
        assert error.value.detail["code"] == "ai_status_timeout"

    @pytest.mark.asyncio
    async def test_status_endpoint_maps_poll_timeout_to_503(self):
        with patch("api.routes.ai.asyncio.wait_for", side_effect=asyncio.TimeoutError):
            with pytest.raises(HTTPException) as error:
                await get_task_status(
                    task_id="task-timeout",
                    current_user={"user_id": "user-1", "hospital_id": HOSPITAL_ID},
                )

        assert error.value.status_code == 503
        assert error.value.detail["code"] == "AI_QUEUE_UNAVAILABLE"


def test_csrf_dependency_unavailability_emits_security_alert():
    with (
        patch("utils.csrf.get_sync_redis_client", return_value=None),
        patch("utils.csrf.security_dependency_unavailable_alert") as alert,
    ):
        with pytest.raises(CSRFDependencyUnavailable):
            _redis_or_raise()

    alert.assert_called_once_with("csrf", None)


def test_csrf_loader_uses_server_store_and_never_accepts_client_record():
    fake_redis = MagicMock()
    fake_redis.get.return_value = json.dumps({"session_id": SESSION["session_id"]})

    with patch("utils.csrf.get_sync_redis_client", return_value=fake_redis):
        record = _load_record(SESSION)

    assert record == {"session_id": SESSION["session_id"]}
    fake_redis.get.assert_called_once_with("csrf:session:session-regression-1")
