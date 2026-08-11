"""Concurrency and terminal-state proofs for invite resend orchestration."""

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from services.invite_resend_service import InviteResendError, InviteResendService


ACTOR_ID = "30000000-0000-0000-0000-000000000001"
HOSPITAL_ID = "10000000-0000-0000-0000-000000000001"
USER_ID = "20000000-0000-0000-0000-000000000001"


class FakeTransactionalResendService(InviteResendService):
    """Small in-memory equivalent of the SQL lock/RPC contract for unit tests."""

    def __init__(self) -> None:
        super().__init__()
        self.lock = asyncio.Lock()
        self.operations: dict[str, dict[str, Any]] = {}
        self.active_targets: set[str] = set()
        self.reserve_count = 0
        self.auth_calls = 0
        self.shared_quota = 3
        self.auth_started = asyncio.Event()
        self.auth_gate: asyncio.Event | None = None
        self.auth_failure: Exception | None = None

    async def _claim_idempotency(self, key: str, endpoint: str):
        del key, endpoint
        return None

    async def _delete_idempotency(self, key: str, endpoint: str) -> None:
        del key, endpoint

    async def _check_manager_rate_limit(self, actor_id: str, hospital_id: str) -> None:
        del actor_id, hospital_id

    async def _reserve(self, actor_id: str, invited_user_id: str, key: str):
        del actor_id
        async with self.lock:
            for operation in self.operations.values():
                if operation["key"] == key and operation["status"] in {
                    "reserved",
                    "completed",
                }:
                    if operation["status"] == "reserved":
                        raise InviteResendError(
                            "idempotency_in_progress", 409, "in progress"
                        )
                    raise InviteResendError(
                        "resend_reconciliation_required", 409, "reconciliation required"
                    )
            if invited_user_id in self.active_targets:
                raise InviteResendError("resend_in_progress", 409, "in progress")
            terminal_count = sum(
                operation["status"] in {"reserved", "completed"}
                for operation in self.operations.values()
            )
            if terminal_count >= self.shared_quota:
                raise InviteResendError("quota_exceeded", 429, "quota", 321)
            operation_id = f"operation-{self.reserve_count + 1}"
            self.reserve_count += 1
            self.active_targets.add(invited_user_id)
            self.operations[operation_id] = {
                "target": invited_user_id,
                "key": key,
                "status": "reserved",
                "auth_started": False,
            }
            return {"operation_id": operation_id, "status": "reserved"}

    async def _resolve_auth_email(self, invited_user_id: str) -> str:
        return f"pending-{invited_user_id}@example.test"

    async def _mark_auth_started(self, operation_id: str) -> None:
        async with self.lock:
            self.operations[operation_id]["auth_started"] = True
        self.auth_started.set()

    async def _auth_request(self, method: str, path: str, *, json_body=None):
        del method, path, json_body
        self.auth_calls += 1
        if self.auth_failure is not None:
            raise self.auth_failure
        if self.auth_gate is not None:
            await self.auth_gate.wait()
        return SimpleNamespace(
            status_code=200,
            json=lambda: {
                "action_link": "https://supabase.example/auth/v1/verify?token=raw&type=recovery"
            },
        )

    async def _complete(self, operation_id: str, response):
        async with self.lock:
            operation = self.operations[operation_id]
            operation["status"] = "completed"
            operation["category"] = "confirmed" if response is not None else "ambiguous"
            self.active_targets.discard(operation["target"])

    async def _release(self, operation_id: str) -> None:
        async with self.lock:
            operation = self.operations[operation_id]
            operation["status"] = "released"
            self.active_targets.discard(operation["target"])

    async def _audit(self, **kwargs) -> None:
        del kwargs


def _sanitize(raw_link: str) -> str:
    del raw_link
    return "https://frontend.example/auth/accept-invite?token=safe&type=recovery"


async def _resend(service: InviteResendService, key: str, user_id: str = USER_ID):
    return await service.resend_invite(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=user_id,
        idempotency_key=key,
        sanitize_link=_sanitize,
    )


@pytest.mark.asyncio
async def test_concurrent_same_target_has_one_reservation_and_one_auth_emission() -> None:
    service = FakeTransactionalResendService()
    service.auth_gate = asyncio.Event()
    tasks = [
        asyncio.create_task(_resend(service, f"idem-{index}")) for index in range(5)
    ]

    await asyncio.wait_for(service.auth_started.wait(), timeout=1)
    await asyncio.sleep(0.05)
    service.auth_gate.set()
    results = await asyncio.gather(*tasks, return_exceptions=True)

    successes = [result for result in results if isinstance(result, dict)]
    conflicts = [result for result in results if isinstance(result, InviteResendError)]
    assert len(successes) == 1
    assert len(conflicts) == 4
    assert all(result.code == "resend_in_progress" for result in conflicts)
    assert service.reserve_count == 1
    assert service.auth_calls == 1
    assert list(service.operations.values())[0]["category"] == "confirmed"


@pytest.mark.asyncio
async def test_shared_quota_counts_effective_emissions_across_targets() -> None:
    service = FakeTransactionalResendService()

    results = [
        await _resend(service, f"idem-{index}", f"user-{index}") for index in range(3)
    ]
    with pytest.raises(InviteResendError) as raised:
        await _resend(service, "idem-quota", "user-quota")

    assert all(result["status"] == "resent" for result in results)
    assert raised.value.code == "quota_exceeded"
    assert raised.value.status_code == 429
    assert service.auth_calls == 3
    assert service.reserve_count == 3
    assert all(
        operation["status"] == "completed" for operation in service.operations.values()
    )


@pytest.mark.asyncio
async def test_concurrent_distinct_targets_consume_shared_quota_once() -> None:
    service = FakeTransactionalResendService()
    tasks = [
        asyncio.create_task(
            _resend(service, f"idem-concurrent-{index}", f"user-{index}")
        )
        for index in range(5)
    ]

    results = await asyncio.gather(*tasks, return_exceptions=True)
    successes = [result for result in results if isinstance(result, dict)]
    quota_errors = [
        result
        for result in results
        if isinstance(result, InviteResendError) and result.code == "quota_exceeded"
    ]

    assert len(successes) == 3
    assert len(quota_errors) == 2
    assert service.reserve_count == 3
    assert service.auth_calls == 3
    assert all(
        operation["status"] == "completed" for operation in service.operations.values()
    )


@pytest.mark.asyncio
async def test_same_idempotency_key_cannot_retry_external_emission() -> None:
    service = FakeTransactionalResendService()

    first = await _resend(service, "idem-replay")
    with pytest.raises(InviteResendError) as raised:
        await _resend(service, "idem-replay")

    assert first["status"] == "resent"
    assert raised.value.code == "resend_reconciliation_required"
    assert service.reserve_count == 1
    assert service.auth_calls == 1


@pytest.mark.asyncio
async def test_pre_auth_failure_releases_before_any_auth_call() -> None:
    service = FakeTransactionalResendService()

    async def fail_before_auth(user_id: str) -> str:
        del user_id
        raise InviteResendError("not_found", 404, "not found")

    service._resolve_auth_email = fail_before_auth
    with pytest.raises(InviteResendError) as raised:
        await _resend(service, "idem-before-auth")

    assert raised.value.status_code == 404
    assert service.auth_calls == 0
    assert list(service.operations.values())[0]["status"] == "released"


@pytest.mark.asyncio
async def test_failure_after_auth_marker_is_ambiguous_without_external_retry() -> None:
    service = FakeTransactionalResendService()
    service.auth_failure = InviteResendError(
        "dependency_unavailable", 503, "Auth unavailable"
    )

    with pytest.raises(InviteResendError) as raised:
        await _resend(service, "idem-after-auth")

    assert raised.value.status_code == 503
    assert service.auth_calls == 1
    operation = list(service.operations.values())[0]
    assert operation["status"] == "completed"
    assert operation["category"] == "ambiguous"
    assert not service.active_targets


def test_expired_lease_with_auth_marker_is_completed_not_released() -> None:
    migration = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "058_invite_resend_operations.sql"
    ).read_text(encoding="utf-8")

    assert "IF FOUND AND v_active.lease_expires_at <= v_now THEN" in migration
    assert "v_active.auth_call_started_at IS NULL" in migration
    assert "completion_category = 'ambiguous'" in migration
    assert "released_at = v_now" in migration
    assert "FOR UPDATE SKIP LOCKED" in migration
