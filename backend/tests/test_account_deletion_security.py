import os
import sys
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from starlette.requests import Request
from starlette.responses import Response

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SUPABASE_SERVICE_KEY": "test-service-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
}.items():
    os.environ.setdefault(_key, _value)

from api.routes import admin  # noqa: E402
from api.routes.auth import delete_user_account  # noqa: E402
from services.account_deletion_service import (  # noqa: E402
    AccountDeletionDependencyUnavailable,
    AccountDeletionInProgress,
    claim_account_deletion,
    prepare_account_deletion_audit,
)
from utils.session import (  # noqa: E402
    SessionDependencyUnavailable,
    SessionManager,
    SessionStorageUnavailable,
)


MANAGER = {
    "user_id": "manager-1",
    "hospital_id": "hospital-1",
    "role": "manager",
}


@pytest.mark.parametrize("data", [None, False, [], {}])
def test_deletion_requires_positive_confirmation_of_durable_audit(data):
    db = MagicMock()
    db.rpc.return_value.execute.return_value.data = data
    with pytest.raises(AccountDeletionDependencyUnavailable):
        prepare_account_deletion_audit(db, "operation-1", "hospital-1")


@pytest.mark.asyncio
async def test_deletion_prepares_durable_audit_before_any_cleanup():
    events = []
    db = MagicMock()
    db.table.return_value.delete.return_value.eq.return_value.execute.side_effect = (
        lambda: (events.append("delete") or SimpleNamespace(data=[{}]))
    )
    db.table.return_value.update.return_value.eq.return_value.execute.return_value = (
        SimpleNamespace(data=[{}])
    )
    db.auth.admin.delete_user.side_effect = lambda _: events.append("auth")
    request = Request({"type": "http", "headers": []})
    with (
        patch("api.routes.auth.validate_mutation_source"),
        patch("api.routes.auth.session_manager.revoke_user_sessions"),
        patch("api.routes.auth.session_manager.destroy_session") as destroy,
        patch(
            "api.routes.auth.claim_account_deletion",
            return_value={"id": "operation-1", "claimed": True, "status": "processing"},
        ),
        patch(
            "api.routes.auth.prepare_account_deletion_audit",
            side_effect=lambda *_: events.append("prepare"),
        ),
        patch(
            "api.routes.auth.complete_account_deletion_with_audit",
            side_effect=lambda *_: events.append("complete"),
        ) as complete,
        patch(
            "api.routes.auth.record_account_deletion_cleanup",
            side_effect=lambda *_: events.append("record"),
        ),
    ):
        result = await delete_user_account(request, Response(), MANAGER, db)
    assert result["success"] is True
    assert events[0] == "prepare"
    assert events[-2:] == ["auth", "complete"]
    assert events.index("record") < events.index("auth")
    complete.assert_called_once_with(db, "operation-1", 1, 1, 1)
    destroy.assert_called_once()


@pytest.mark.asyncio
async def test_outbox_unavailable_stops_before_deleting_user_data():
    db = MagicMock()
    with (
        patch("api.routes.auth.validate_mutation_source"),
        patch("api.routes.auth.session_manager.revoke_user_sessions"),
        patch(
            "api.routes.auth.claim_account_deletion",
            return_value={"id": "operation-1", "claimed": True, "status": "processing"},
        ),
        patch(
            "api.routes.auth.prepare_account_deletion_audit",
            side_effect=AccountDeletionDependencyUnavailable,
        ),
        patch("api.routes.auth.mark_account_deletion"),
    ):
        with pytest.raises(HTTPException) as error:
            await delete_user_account(
                Request({"type": "http", "headers": []}), Response(), MANAGER, db
            )
    assert error.value.detail["code"] == "ACCOUNT_DELETION_AUDIT_UNAVAILABLE"
    db.table.assert_not_called()
    db.auth.admin.delete_user.assert_not_called()


class _Query:
    def __init__(self, response: SimpleNamespace, events: list[str], label: str):
        self.response = response
        self.events = events
        self.label = label

    def eq(self, *_args, **_kwargs):
        return self

    def is_(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def select(self, *_args, **_kwargs):
        return self

    def execute(self):
        self.events.append(self.label)
        return self.response


class _SessionRevocationDb:
    def __init__(self, events: list[str]):
        self.events = events
        self.inserted: list[dict] = []

    def table(self, name: str):
        if name != "session_revocations":
            raise AssertionError(name)
        return self

    def select(self, *_args, **_kwargs):
        return _Query(SimpleNamespace(data=[]), self.events, "revocation_lookup")

    def insert(self, payload: dict):
        self.inserted.append(payload)
        return _Query(SimpleNamespace(data=[payload]), self.events, "revocation_insert")


def test_update_user_request_rejects_explicit_null_fields():
    with pytest.raises(ValidationError):
        admin.UpdateUserRequest(role=None)


def test_update_user_request_allows_omitted_optional_fields():
    request = admin.UpdateUserRequest()
    assert request.model_fields_set == set()


def test_claim_account_deletion_normalizes_rpc_contract():
    db = MagicMock()
    db.rpc.return_value.execute.return_value = SimpleNamespace(
        data=[
            {
                "operation_id": "operation-1",
                "operation_user_id": "user-1",
                "operation_status": "processing",
                "claimed": True,
                "error_code": None,
            }
        ]
    )

    operation = claim_account_deletion(db, "user-1")

    assert operation == {
        "id": "operation-1",
        "user_id": "user-1",
        "status": "processing",
        "claimed": True,
        "last_error_code": None,
    }


def test_claim_account_deletion_rejects_existing_processing_operation():
    db = MagicMock()
    db.rpc.return_value.execute.return_value = SimpleNamespace(
        data=[
            {
                "operation_id": "operation-1",
                "operation_user_id": "user-1",
                "operation_status": "processing",
                "claimed": False,
                "error_code": None,
            }
        ]
    )

    with pytest.raises(AccountDeletionInProgress):
        claim_account_deletion(db, "user-1")


def test_claim_account_deletion_accepts_reconciled_processing_operation():
    db = MagicMock()
    db.rpc.return_value.execute.return_value = SimpleNamespace(
        data=[
            {
                "operation_id": "operation-1",
                "operation_user_id": "user-1",
                "operation_status": "processing",
                "claimed": True,
                "error_code": "ACCOUNT_DELETION_CLEANUP_FAILED",
            }
        ]
    )

    operation = claim_account_deletion(db, "user-1")

    assert operation["id"] == "operation-1"
    assert operation["status"] == "processing"
    assert operation["claimed"] is True
    assert operation["last_error_code"] == "ACCOUNT_DELETION_CLEANUP_FAILED"


def test_global_session_revocation_is_persisted_before_token_cleanup():
    manager = SessionManager()
    events: list[str] = []
    db = _SessionRevocationDb(events)
    redis_client = MagicMock()
    redis_client.smembers.return_value = {"session-1"}
    redis_client.delete.side_effect = lambda *_keys: events.append("redis_delete")

    with (
        patch("core.database.Database") as database,
        patch("core.cache.get_sync_redis_client", return_value=redis_client),
    ):
        database.get_client.return_value = db
        manager.revoke_user_sessions("user-1")

    assert db.inserted[0]["reason"] == "account_deleted"
    assert events.index("revocation_insert") < events.index("redis_delete")


@pytest.mark.asyncio
async def test_account_deletion_stops_before_cleanup_when_global_revocation_fails() -> None:
    request = Request(
        {
            "type": "http",
            "method": "DELETE",
            "path": "/api/auth/me",
            "headers": [(b"origin", b"http://localhost:3000")],
            "client": ("127.0.0.1", 1234),
        }
    )
    admin_db = MagicMock()

    with (
        patch("api.routes.auth.validate_mutation_source"),
        patch(
            "api.routes.auth.session_manager.revoke_user_sessions",
            side_effect=SessionDependencyUnavailable("revocation unavailable"),
        ),
        patch("api.routes.auth.claim_account_deletion") as claim,
    ):
        with pytest.raises(HTTPException) as error:
            await delete_user_account(
                request=request,
                response=Response(),
                current_user={**MANAGER, "user_id": "user-1"},
                admin_db=admin_db,
            )

    assert error.value.status_code == 503
    assert error.value.detail["code"] == "ACCOUNT_DELETION_REVOCATION_FAILED"
    claim.assert_not_called()
    admin_db.table.assert_not_called()


@pytest.mark.asyncio
async def test_account_deletion_stops_when_operation_is_not_claimed() -> None:
    request = Request(
        {
            "type": "http",
            "method": "DELETE",
            "path": "/api/auth/me",
            "headers": [(b"origin", b"http://localhost:3000")],
            "client": ("127.0.0.1", 1234),
        }
    )
    admin_db = MagicMock()

    with (
        patch("api.routes.auth.validate_mutation_source"),
        patch("api.routes.auth.session_manager.revoke_user_sessions"),
        patch(
            "api.routes.auth.claim_account_deletion",
            return_value={
                "id": "operation-1",
                "status": "failed",
                "claimed": False,
            },
        ),
    ):
        with pytest.raises(HTTPException) as error:
            await delete_user_account(
                request=request,
                response=Response(),
                current_user={**MANAGER, "user_id": "user-1"},
                admin_db=admin_db,
            )

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "ACCOUNT_DELETION_IN_PROGRESS"
    admin_db.table.assert_not_called()


@pytest.mark.asyncio
async def test_role_change_does_not_write_profile_when_session_revocation_fails() -> None:
    profile_db = MagicMock()
    profile_query = (
        profile_db.from_.return_value.select.return_value.eq.return_value.eq.return_value.is_.return_value.maybe_single.return_value
    )
    profile_query.execute.return_value = SimpleNamespace(
        data={
            "id": "doctor-1",
            "hospital_id": MANAGER["hospital_id"],
            "full_name": "Doctor",
            "role": "doctor",
            "is_focal_point": False,
        }
    )
    admin_db = MagicMock()

    with (
        patch("api.routes.admin.get_admin_db", return_value=admin_db),
        patch(
            "api.routes.admin.session_manager.revoke_user_sessions",
            side_effect=SessionDependencyUnavailable("revocation unavailable"),
        ),
    ):
        with pytest.raises(HTTPException) as error:
            await admin.update_user(
                user_id="doctor-1",
                request=admin.UpdateUserRequest(role="manager"),
                current_user=MANAGER,
                db=profile_db,
            )

    assert error.value.status_code == 503
    admin_db.from_.assert_not_called()


@pytest.mark.asyncio
async def test_role_change_maps_session_storage_failure_before_profile_write() -> None:
    profile_db = MagicMock()
    profile_query = (
        profile_db.from_.return_value.select.return_value.eq.return_value.eq.return_value.is_.return_value.maybe_single.return_value
    )
    profile_query.execute.return_value = SimpleNamespace(
        data={
            "id": "doctor-1",
            "hospital_id": MANAGER["hospital_id"],
            "full_name": "Doctor",
            "role": "doctor",
            "is_focal_point": False,
        }
    )
    admin_db = MagicMock()

    with (
        patch("api.routes.admin.get_admin_db", return_value=admin_db),
        patch(
            "api.routes.admin.session_manager.revoke_user_sessions",
            side_effect=SessionStorageUnavailable("storage unavailable"),
        ),
    ):
        with pytest.raises(HTTPException) as error:
            await admin.update_user(
                user_id="doctor-1",
                request=admin.UpdateUserRequest(role="manager"),
                current_user=MANAGER,
                db=profile_db,
            )

    assert error.value.status_code == 503
    assert error.value.detail["code"] == "AUTH_SESSION_REVOCATION_UNAVAILABLE"
    admin_db.from_.assert_not_called()


@pytest.mark.asyncio
async def test_role_change_maps_unexpected_revocation_failure_before_profile_write() -> None:
    profile_db = MagicMock()
    profile_query = (
        profile_db.from_.return_value.select.return_value.eq.return_value.eq.return_value.is_.return_value.maybe_single.return_value
    )
    profile_query.execute.return_value = SimpleNamespace(
        data={
            "id": "doctor-1",
            "hospital_id": MANAGER["hospital_id"],
            "full_name": "Doctor",
            "role": "doctor",
            "is_focal_point": False,
        }
    )
    admin_db = MagicMock()

    with (
        patch("api.routes.admin.get_admin_db", return_value=admin_db),
        patch(
            "api.routes.admin.session_manager.revoke_user_sessions",
            side_effect=RuntimeError("unexpected dependency failure"),
        ),
    ):
        with pytest.raises(HTTPException) as error:
            await admin.update_user(
                user_id="doctor-1",
                request=admin.UpdateUserRequest(role="manager"),
                current_user=MANAGER,
                db=profile_db,
            )

    assert error.value.status_code == 503
    assert error.value.detail["code"] == "AUTH_SESSION_REVOCATION_UNAVAILABLE"
    admin_db.from_.assert_not_called()


@pytest.mark.asyncio
async def test_role_change_repeats_hospital_scope_on_profile_write() -> None:
    profile_db = MagicMock()
    profile_query = (
        profile_db.from_.return_value.select.return_value.eq.return_value.eq.return_value.is_.return_value.maybe_single.return_value
    )
    profile_query.execute.return_value = SimpleNamespace(
        data={
            "id": "doctor-1",
            "hospital_id": MANAGER["hospital_id"],
            "full_name": "Doctor",
            "role": "doctor",
            "is_focal_point": False,
        }
    )
    admin_db = MagicMock()
    update_query = admin_db.from_.return_value.update.return_value
    update_by_id = update_query.eq.return_value
    update_by_hospital = update_by_id.eq.return_value
    update_by_role = update_by_hospital.eq.return_value
    update_by_role.execute.return_value = SimpleNamespace(data=[{"id": "doctor-1"}])

    with (
        patch("api.routes.admin.get_admin_db", return_value=admin_db),
        patch("api.routes.admin.session_manager.revoke_user_sessions"),
    ):
        result = await admin.update_user(
            user_id="doctor-1",
            request=admin.UpdateUserRequest(role="manager"),
            current_user=MANAGER,
            db=profile_db,
        )

    assert result == {"status": "updated", "user_id": "doctor-1"}
    update_query.eq.assert_called_once_with("id", "doctor-1")
    update_by_id.eq.assert_called_once_with("hospital_id", MANAGER["hospital_id"])
    update_by_hospital.eq.assert_called_once_with("role", "doctor")
