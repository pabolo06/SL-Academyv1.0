"""Unit contracts for invite resend orchestration without network access."""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from services.invite_resend_service import InviteResendError, InviteResendService


ACTOR_ID = "30000000-0000-0000-0000-000000000001"
HOSPITAL_ID = "10000000-0000-0000-0000-000000000001"
USER_ID = "20000000-0000-0000-0000-000000000001"


def _auth_response(link: str = "https://supabase.example/auth?token=raw&type=recovery"):
    return SimpleNamespace(
        status_code=200,
        json=lambda: {"action_link": link},
    )


def _service() -> InviteResendService:
    service = InviteResendService()
    service._check_manager_rate_limit = AsyncMock()
    service._reserve = AsyncMock(return_value={"operation_id": "operation-1"})
    service._resolve_auth_email = AsyncMock(return_value="pending@example.test")
    service._mark_auth_started = AsyncMock()
    service._complete = AsyncMock()
    service._release = AsyncMock()
    service._postgrest_request = AsyncMock()
    service._store_idempotency = AsyncMock()
    service._delete_idempotency = AsyncMock()
    service._audit = AsyncMock()
    return service


@pytest.mark.asyncio
async def test_success_generates_one_recovery_link_without_persisting_response():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock(return_value=_auth_response())

    result = await service.resend_invite(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
        sanitize_link=lambda raw: (
            "https://frontend.example/auth/accept-invite?token=safe&type=recovery"
        ),
    )

    assert result == {
        "user_id": USER_ID,
        "email": "pending@example.test",
        "status": "resent",
        "invite_link": "https://frontend.example/auth/accept-invite?token=safe&type=recovery",
    }
    assert service._auth_request.await_count == 1
    assert service._auth_request.await_args.args[0] == "POST"
    service._complete.assert_awaited_once_with("operation-1", {"status": "resent"})
    service._store_idempotency.assert_not_awaited()
    service._delete_idempotency.assert_not_awaited()


@pytest.mark.asyncio
async def test_idempotent_replay_does_not_touch_rate_limit_or_auth():
    service = _service()
    cached = {
        "user_id": USER_ID,
        "email": "pending@example.test",
        "status": "resent",
        "invite_link": "https://frontend.example/auth/accept-invite?token=safe&type=recovery",
    }
    service._claim_idempotency = AsyncMock(return_value=cached)
    service._auth_request = AsyncMock()

    result = await service.resend_invite(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
        sanitize_link=lambda raw: raw,
    )

    assert result == cached
    service._check_manager_rate_limit.assert_not_awaited()
    service._reserve.assert_not_awaited()
    service._auth_request.assert_not_awaited()


@pytest.mark.asyncio
async def test_invite_idempotency_claim_does_not_use_shared_response_reservation():
    service = InviteResendService()
    service._rpc = AsyncMock(return_value=[{"id": "reservation-1"}])
    service._postgrest_request = AsyncMock()

    result = await service._claim_idempotency(
        "idem-1", service.endpoint_key(ACTOR_ID, HOSPITAL_ID, USER_ID)
    )

    assert result is None
    service._rpc.assert_not_awaited()
    service._postgrest_request.assert_not_awaited()


@pytest.mark.asyncio
async def test_invite_idempotency_claim_is_owned_by_operations_rpc():
    service = InviteResendService()
    service._rpc = AsyncMock(return_value=[{"id": "reservation-1"}])

    result = await service._claim_idempotency(
        "idem-1",
        service.endpoint_key(ACTOR_ID, HOSPITAL_ID, USER_ID),
    )

    assert result is None
    service._rpc.assert_not_awaited()


@pytest.mark.asyncio
async def test_existing_reserved_idempotency_operation_returns_in_progress():
    service = InviteResendService()
    service._rpc = AsyncMock(
        return_value=[
            {
                "operation_id": "operation-1",
                "status": "reserved",
                "quota_category": "idempotent",
                "retry_after_seconds": 4,
            }
        ]
    )

    with pytest.raises(InviteResendError) as raised:
        await service._reserve(ACTOR_ID, USER_ID, "idem-1")

    assert raised.value.code == "idempotency_in_progress"
    assert raised.value.retry_after_seconds == 4


@pytest.mark.asyncio
async def test_quota_error_does_not_call_auth_and_preserves_retry_after():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._reserve = AsyncMock(side_effect=InviteResendError("quota_exceeded", 429, "quota", 321))
    service._auth_request = AsyncMock()

    with pytest.raises(InviteResendError) as raised:
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
            sanitize_link=lambda raw: raw,
        )

    assert raised.value.code == "quota_exceeded"
    assert raised.value.retry_after_seconds == 321
    service._auth_request.assert_not_awaited()
    service._delete_idempotency.assert_not_awaited()


@pytest.mark.asyncio
async def test_failure_before_auth_marker_releases_reservation():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._resolve_auth_email = AsyncMock(
        side_effect=InviteResendError("not_found", 404, "not found")
    )
    service._auth_request = AsyncMock()

    with pytest.raises(InviteResendError) as raised:
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
            sanitize_link=lambda raw: raw,
        )

    assert raised.value.code == "not_found"
    service._release.assert_awaited_once_with("operation-1")
    service._auth_request.assert_not_awaited()
    service._delete_idempotency.assert_not_awaited()


@pytest.mark.asyncio
async def test_failure_after_auth_marker_completes_ambiguous_without_release():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock(
        side_effect=InviteResendError("dependency_unavailable", 503, "Auth unavailable")
    )
    service._release = AsyncMock()

    with pytest.raises(InviteResendError) as raised:
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
            sanitize_link=lambda raw: raw,
        )

    assert raised.value.status_code == 503
    assert raised.value.code == "dependency_unavailable"
    service._complete.assert_awaited_once_with("operation-1", None)
    service._release.assert_not_awaited()
    service._store_idempotency.assert_not_awaited()


@pytest.mark.asyncio
async def test_completion_failure_keeps_operation_state_without_persisting_response():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock(return_value=_auth_response())
    service._complete = AsyncMock(
        side_effect=[
            InviteResendError("dependency_unavailable", 503, "completion unavailable"),
            None,
        ]
    )

    with pytest.raises(InviteResendError):
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
            sanitize_link=lambda raw: (
                "https://frontend.example/auth/accept-invite?token=safe&type=recovery"
            ),
        )

    service._store_idempotency.assert_not_awaited()


@pytest.mark.asyncio
async def test_empty_sanitized_link_after_auth_marker_is_ambiguous():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock(return_value=_auth_response())

    with pytest.raises(InviteResendError) as raised:
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
            sanitize_link=lambda raw: "",
        )

    assert raised.value.status_code == 503
    service._complete.assert_awaited_once_with("operation-1", None)
    service._release.assert_not_awaited()
    service._store_idempotency.assert_not_awaited()


@pytest.mark.asyncio
async def test_auth_marker_failure_is_fail_closed_and_never_releases_reservation():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._mark_auth_started = AsyncMock(
        side_effect=InviteResendError("dependency_unavailable", 503, "marker unavailable")
    )
    service._auth_request = AsyncMock()

    with pytest.raises(InviteResendError) as raised:
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
            sanitize_link=lambda raw: raw,
        )

    assert raised.value.code == "dependency_unavailable"
    service._complete.assert_awaited_once_with("operation-1", None)
    service._release.assert_not_awaited()
    service._auth_request.assert_not_awaited()


@pytest.mark.asyncio
async def test_status_does_not_recover_a_persisted_idempotency_response():
    service = _service()
    service._rpc = AsyncMock(return_value=[{"operation_id": "operation-1", "status": "completed"}])
    service._postgrest_request = AsyncMock(
        return_value=SimpleNamespace(
            status_code=200,
            json=lambda: [
                {
                    "response": {
                        "status": "resent",
                        "invite_link": "https://frontend.example/recovered-link",
                    }
                }
            ],
        )
    )

    result = await service.get_resend_status(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
    )

    assert result["status"] == "completed"
    assert result["invite_link"] is None
    service._postgrest_request.assert_not_awaited()


@pytest.mark.asyncio
async def test_ambiguous_status_never_reads_or_exposes_a_link():
    service = _service()
    service._rpc = AsyncMock(return_value=[{"operation_id": "operation-1", "status": "ambiguous"}])
    service._postgrest_request = AsyncMock()

    result = await service.get_resend_status(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
    )

    assert result == {"user_id": USER_ID, "status": "ambiguous", "invite_link": None}
    service._postgrest_request.assert_not_awaited()


@pytest.mark.asyncio
async def test_status_maps_reserved_to_processing_without_auth_access():
    service = _service()
    service._rpc = AsyncMock(return_value=[{"operation_id": "operation-1", "status": "reserved"}])
    service._postgrest_request = AsyncMock()

    result = await service.get_resend_status(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
    )

    assert result == {"user_id": USER_ID, "status": "processing", "invite_link": None}
    service._postgrest_request.assert_not_awaited()


@pytest.mark.asyncio
async def test_unknown_persisted_status_fails_closed():
    service = _service()
    service._rpc = AsyncMock(
        return_value=[{"operation_id": "operation-1", "status": "reserved_old"}]
    )

    with pytest.raises(InviteResendError) as raised:
        await service.get_resend_status(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
        )

    assert raised.value.code == "dependency_unavailable"


@pytest.mark.asyncio
async def test_completed_status_does_not_read_or_expose_a_persisted_link():
    service = _service()
    service._rpc = AsyncMock(return_value=[{"operation_id": "operation-1", "status": "completed"}])
    result = await service.get_resend_status(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
    )

    assert result == {"user_id": USER_ID, "status": "completed", "invite_link": None}
    service._postgrest_request.assert_not_awaited()


@pytest.mark.asyncio
async def test_operational_cleanup_recovers_then_prunes_without_auth_calls():
    service = _service()
    service._rpc = AsyncMock(
        side_effect=[
            [{"released_count": 1, "completed_count": 2}],
            [{"operations_deleted_count": 3, "idempotency_deleted_count": 4}],
        ]
    )

    result = await service.run_operational_cleanup()

    assert result == {
        "released_count": 1,
        "completed_count": 2,
        "operations_deleted_count": 3,
        "idempotency_deleted_count": 4,
    }
    assert [call.args[0] for call in service._rpc.await_args_list] == [
        "recover_expired_invite_resend_leases",
        "cleanup_invite_resend_retention",
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("error_code", "event_type"),
    [
        ("not_found", "INVITE_RESEND_DENIED"),
        ("dependency_unavailable", "INVITE_RESEND_DENIED"),
        ("resend_in_progress", "INVITE_RESEND_CONFLICT"),
        ("quota_exceeded", "INVITE_RESEND_RATE_LIMITED"),
    ],
)
async def test_failure_audit_uses_the_expected_event_category(error_code, event_type):
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._reserve = AsyncMock(
        side_effect=InviteResendError(
            error_code, 503 if error_code == "dependency_unavailable" else 409, "safe"
        )
    )

    with pytest.raises(InviteResendError):
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-1",
            sanitize_link=lambda raw: raw,
        )

    assert service._audit.await_args.kwargs["event_type"] == event_type


@pytest.mark.asyncio
async def test_reservation_conflict_does_not_spend_the_manager_allowance():
    """SPEC: a replay or conflict must not consume the transversal Redis limit.

    The reservation owns idempotency, per-invite quota and tenant checks. A
    request rejected there never reaches Supabase Auth, so charging it against
    the manager's 30/h allowance would let repeated clicks on an error lock the
    manager out without a single invite being resent.
    """
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock()
    service._reserve = AsyncMock(
        side_effect=InviteResendError(
            "resend_in_progress", 409, "Já existe um reenvio em processamento."
        )
    )

    for _ in range(3):
        with pytest.raises(InviteResendError) as error:
            await service.resend_invite(
                actor_id=ACTOR_ID,
                hospital_id=HOSPITAL_ID,
                invited_user_id=USER_ID,
                idempotency_key="idem-conflict",
                sanitize_link=lambda raw: raw,
            )
        assert error.value.code == "resend_in_progress"

    assert service._check_manager_rate_limit.await_count == 0
    assert service._auth_request.await_count == 0


@pytest.mark.asyncio
async def test_allowance_is_checked_only_after_a_reservation_is_granted():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock(return_value=_auth_response())
    order: list[str] = []
    service._reserve = AsyncMock(
        side_effect=lambda *a, **k: order.append("reserve") or {"operation_id": "operation-1"}
    )
    service._check_manager_rate_limit = AsyncMock(
        side_effect=lambda *a, **k: order.append("rate_limit")
    )

    await service.resend_invite(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-order",
        sanitize_link=lambda raw: (
            "https://frontend.example/auth/accept-invite?token=safe&type=recovery"
        ),
    )

    assert order == ["reserve", "rate_limit"]


@pytest.mark.asyncio
async def test_rate_limited_reservation_is_released():
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock()
    service._check_manager_rate_limit = AsyncMock(
        side_effect=InviteResendError("resend_rate_limit_exceeded", 429, "Limite atingido.", 42)
    )

    with pytest.raises(InviteResendError) as error:
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-limited",
            sanitize_link=lambda raw: raw,
        )

    assert error.value.code == "resend_rate_limit_exceeded"
    assert error.value.retry_after_seconds == 42
    # Auth was never called, so the reservation must not stay held.
    assert service._release.await_count == 1
    assert service._auth_request.await_count == 0


@pytest.mark.asyncio
async def test_failed_release_preserves_the_original_error():
    """A release-side failure must not rewrite the caller-visible reason.

    Auth was never called, so the lease recovery routine reclaims the
    reservation. Reporting the release failure instead would turn a 404 into a
    misleading 503 with an unrelated Retry-After.
    """
    service = _service()
    service._claim_idempotency = AsyncMock(return_value=None)
    service._auth_request = AsyncMock()
    service._resolve_auth_email = AsyncMock(
        side_effect=InviteResendError("not_found", 404, "O usuário convidado não foi encontrado.")
    )
    service._release = AsyncMock(
        side_effect=InviteResendError(
            "dependency_unavailable", 503, "A reserva não pôde ser liberada.", 30
        )
    )

    with pytest.raises(InviteResendError) as error:
        await service.resend_invite(
            actor_id=ACTOR_ID,
            hospital_id=HOSPITAL_ID,
            invited_user_id=USER_ID,
            idempotency_key="idem-release",
            sanitize_link=lambda raw: raw,
        )

    assert error.value.status_code == 404
    assert error.value.code == "not_found"
