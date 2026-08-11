"""Route and public-contract tests for pending invite resends."""

import os
import sys
from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from fastapi import HTTPException, Response
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.requests import Request

from api.routes import admin
from main import app
from services.invite_resend_service import InviteResendError


sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


ACTOR_ID = "30000000-0000-0000-0000-000000000001"
HOSPITAL_ID = "10000000-0000-0000-0000-000000000001"
USER_ID = "20000000-0000-0000-0000-000000000001"
MANAGER = {
    "user_id": ACTOR_ID,
    "hospital_id": HOSPITAL_ID,
    "role": "manager",
    "session_id": "session-1",
    "jti": "jti-1",
    "last_activity": "2026-01-01T00:00:00",
}


def _client() -> TestClient:
    return TestClient(app, raise_server_exceptions=False)


def _auth_patches():
    return (
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=MANAGER,
        ),
    )


def _http_headers(key: str = "http-idem-1") -> dict[str, str]:
    return {
        "Authorization": "Bearer test-token",
        "Origin": "http://localhost:3000",
        "Idempotency-Key": key,
    }


def _request() -> Request:
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": f"/api/admin/users/{USER_ID}/resend-invite",
            "headers": [
                (b"origin", b"http://localhost:3000"),
                (b"idempotency-key", b"idem-1"),
            ],
            "client": ("127.0.0.1", 1234),
        }
    )
    request.state.request_id = "request-1"
    return request


def test_resend_body_rejects_client_authority_fields() -> None:
    with pytest.raises(ValidationError):
        admin.EmptyInviteResendRequest.model_validate({"hospital_id": HOSPITAL_ID})


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "query_value, header_value", [(HOSPITAL_ID, None), (None, HOSPITAL_ID)]
)
async def test_resend_rejects_client_hospital_query_or_header(
    query_value: str | None,
    header_value: str | None,
) -> None:
    with pytest.raises(HTTPException) as raised:
        await admin.resend_user_invite(
            user_id=UUID(USER_ID),
            request=_request(),
            response=Response(),
            body=admin.EmptyInviteResendRequest(),
            idempotency_key="idem-1",
            client_hospital_query=query_value,
            client_hospital_header=header_value,
            current_user=MANAGER,
        )

    assert raised.value.status_code == 422
    assert raised.value.detail["code"] == "invalid_request"


@pytest.mark.parametrize(
    ("json_body", "query", "extra_headers"),
    [
        ({"hospital_id": HOSPITAL_ID}, {}, {}),
        ({}, {"hospital_id": HOSPITAL_ID}, {}),
        ({}, {}, {"hospital_id": HOSPITAL_ID}),
    ],
    ids=["body", "query", "header"],
)
def test_http_contract_rejects_client_hospital_authority(
    json_body: dict[str, str],
    query: dict[str, str],
    extra_headers: dict[str, str],
) -> None:
    headers = {**_http_headers(), **extra_headers}
    patches = _auth_patches()
    with patches[0], patches[1], patch.object(admin, "validate_mutation_source"):
        response = _client().post(
            f"/api/admin/users/{USER_ID}/resend-invite",
            json=json_body,
            params=query,
            headers=headers,
        )

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "REQUEST_VALIDATION_ERROR"


@pytest.mark.parametrize(
    ("scenario", "internal_message"),
    [
        ("cross-tenant", "target belongs to another hospital"),
        ("excluded", "target profile was deleted"),
        ("nonexistent", "target profile does not exist"),
    ],
)
def test_http_isolation_failures_share_generic_not_found_response(
    scenario: str, internal_message: str
) -> None:
    resend = AsyncMock(
        side_effect=InviteResendError("not_found", 404, internal_message)
    )
    patches = _auth_patches()
    with (
        patches[0],
        patches[1],
        patch.object(admin, "validate_mutation_source"),
        patch.object(admin.invite_resend_service, "resend_invite", new=resend),
    ):
        response = _client().post(
            f"/api/admin/users/{USER_ID}/resend-invite",
            json={},
            headers=_http_headers(f"http-{scenario}"),
        )

    assert response.status_code == 404
    assert response.json()["detail"] == {
        "code": "not_found",
        "message": "O usuário convidado não foi encontrado.",
    }
    assert internal_message not in response.text


def test_sanitizer_rebuilds_only_the_configured_frontend_path(monkeypatch) -> None:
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
async def test_resend_route_uses_authoritative_session_and_no_store_response() -> None:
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


def test_idempotency_key_requires_non_empty_value_and_maximum_length() -> None:
    with pytest.raises(HTTPException) as missing:
        admin._require_invite_resend_idempotency(" ")
    assert missing.value.status_code == 400

    with pytest.raises(HTTPException) as too_long:
        admin._require_invite_resend_idempotency("x" * 256)
    assert too_long.value.status_code == 422


@pytest.mark.asyncio
async def test_status_route_uses_original_namespace_and_no_store_response() -> None:
    status_read = AsyncMock(
        return_value={
            "user_id": USER_ID,
            "status": "ambiguous",
            "invite_link": None,
        }
    )
    request = _request()
    response = Response()

    with patch.object(
        admin.invite_resend_service, "get_resend_status", new=status_read
    ):
        result = await admin.get_resend_user_invite_status(
            user_id=UUID(USER_ID),
            request=request,
            response=response,
            idempotency_key="idem-1",
            current_user=MANAGER,
        )

    assert result == {
        "user_id": USER_ID,
        "status": "ambiguous",
        "invite_link": None,
    }
    assert response.headers["Cache-Control"] == "no-store, private"
    status_read.assert_awaited_once_with(
        actor_id=ACTOR_ID,
        hospital_id=HOSPITAL_ID,
        invited_user_id=USER_ID,
        idempotency_key="idem-1",
    )


def test_status_response_rejects_links_for_non_completed_states() -> None:
    with pytest.raises(ValidationError):
        admin.InviteResendStatusResponse(
            user_id=UUID(USER_ID),
            status="processing",
            invite_link="https://frontend.example/link",
        )

    with pytest.raises(ValidationError):
        admin.InviteResendStatusResponse(
            user_id=UUID(USER_ID),
            status="completed",
            invite_link=None,
        )
