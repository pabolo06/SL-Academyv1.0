"""Public contract coverage for pending invite resends."""

from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError
from starlette.requests import Request

from api.routes import admin
from services.invite_resend_service import InviteResendError


ACTOR_ID = "30000000-0000-0000-0000-000000000001"
HOSPITAL_ID = "10000000-0000-0000-0000-000000000001"
USER_ID = "20000000-0000-0000-0000-000000000001"
MANAGER = {
    "user_id": ACTOR_ID,
    "hospital_id": HOSPITAL_ID,
    "role": "manager",
    "session_id": "session-1",
    "jti": "jti-1",
}


def _request() -> Request:
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": f"/api/admin/users/{USER_ID}/resend-invite",
            "headers": [(b"origin", b"http://localhost:3000")],
            "client": ("127.0.0.1", 1234),
        }
    )
    request.state.request_id = "request-1"
    return request


def test_empty_body_and_client_authority_are_rejected() -> None:
    assert admin.EmptyInviteResendRequest.model_validate({}).model_dump() == {}
    with pytest.raises(ValidationError):
        admin.EmptyInviteResendRequest.model_validate({"hospital_id": HOSPITAL_ID})


def test_idempotency_key_is_required_and_bounded() -> None:
    with pytest.raises(HTTPException) as missing:
        admin._require_invite_resend_idempotency(" ")
    assert missing.value.status_code == 400

    with pytest.raises(HTTPException) as too_long:
        admin._require_invite_resend_idempotency("x" * 256)
    assert too_long.value.status_code == 422


def test_required_http_failures_have_stable_codes_and_retry_headers() -> None:
    cases = [
        (401, "AUTH_SESSION_INVALID", None),
        (403, "FORBIDDEN", None),
        (404, "not_found", None),
        (409, "resend_in_progress", None),
        (429, "quota_exceeded", 321),
        (503, "dependency_unavailable", 30),
    ]
    for status_code, code, retry_after in cases:
        error = InviteResendError(code, status_code, "Mensagem segura", retry_after)
        response_error = admin._invite_resend_error(error)
        assert response_error.status_code == status_code
        expected_message = (
            "O usuário convidado não foi encontrado."
            if code == "not_found"
            else "Mensagem segura"
        )
        assert response_error.detail == {"code": code, "message": expected_message}
        if retry_after is None:
            assert response_error.headers is None
        else:
            assert response_error.headers == {"Retry-After": str(retry_after)}


def test_sanitizer_keeps_only_frontend_token_and_recovery_type(monkeypatch) -> None:
    monkeypatch.setattr(admin.settings, "frontend_url", "https://frontend.example")
    monkeypatch.setattr(admin.settings, "site_url", "https://fallback.example")

    result = admin._sanitize_supabase_invite_link(
        "https://project.supabase.co/auth/v1/verify?token=a%2Bb&type=recovery&foo=secret"
    )

    assert result == (
        "https://frontend.example/auth/accept-invite?token=a%2Bb&type=recovery"
    )
    assert "supabase.co" not in result
    assert "foo" not in result


@pytest.mark.asyncio
async def test_success_sets_no_store_and_uses_authoritative_manager_session() -> None:
    resend = AsyncMock(
        return_value={
            "user_id": USER_ID,
            "email": "pending@example.test",
            "status": "resent",
            "invite_link": "https://frontend.example/auth/accept-invite?token=safe&type=recovery",
        }
    )
    request = _request()
    response = Response()

    with (
        patch.object(admin, "validate_mutation_source") as validate_source,
        patch.object(admin.invite_resend_service, "resend_invite", new=resend),
    ):
        result = await admin.resend_user_invite(
            user_id=UUID(USER_ID),
            request=request,
            response=response,
            body=admin.EmptyInviteResendRequest(),
            idempotency_key="idem-1",
            current_user=MANAGER,
        )

    assert result["status"] == "resent"
    assert response.headers["Cache-Control"] == "no-store, private"
    validate_source.assert_called_once_with(request, MANAGER, require_token=True)
    resend.assert_awaited_once_with(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
        sanitize_link=admin._sanitize_supabase_invite_link,
        request_id="request-1",
    )


def test_status_contract_never_exposes_link_for_non_completed_states() -> None:
    for state in ("released", "processing", "ambiguous"):
        with pytest.raises(ValidationError):
            admin.InviteResendStatusResponse(
                user_id=UUID(USER_ID),
                status=state,
                invite_link="https://frontend.example/auth/accept-invite?token=x&type=recovery",
            )
