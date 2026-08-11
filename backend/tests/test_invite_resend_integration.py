"""Real recovery-link invalidation test against an isolated Supabase project."""

import asyncio
import os
import re
import secrets
import uuid
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from scripts.verify_supabase_auth_config import (
    VerificationError,
    fetch_remote_otp_expiry,
    fetch_remote_project,
)


pytestmark = pytest.mark.invite_resend_integration


def _required_env(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        pytest.fail(f"Integration credentials are not configured: {name}")
    return value


def _admin_headers(service_key: str) -> dict[str, str]:
    return {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }


def _validate_non_production_target(
    base_url: str,
    project_ref: str,
    access_token: str,
) -> None:
    """Fail closed unless CI explicitly identifies one remote non-prod project."""
    environment = _required_env("SUPABASE_INVITE_INTEGRATION_ENVIRONMENT").casefold()
    if environment not in {"test", "staging", "development", "non-production"}:
        pytest.fail("Invite integration target must be explicitly non-production")

    allowed_ref = _required_env("SUPABASE_INVITE_INTEGRATION_ALLOWED_PROJECT_REF")
    if project_ref != allowed_ref:
        pytest.fail("Invite integration project is not on the non-production allowlist")

    parsed = urlparse(base_url)
    expected_hostname = f"{project_ref}.supabase.co"
    if parsed.scheme != "https" or parsed.hostname != expected_hostname:
        pytest.fail(
            "Invite integration URL does not match the allowed Supabase project"
        )

    try:
        remote_project = fetch_remote_project(project_ref, access_token)
    except VerificationError:
        pytest.fail("Supabase project identity could not be verified")
    remote_ref = str(remote_project.get("ref") or remote_project.get("id") or "")
    if remote_ref != project_ref:
        pytest.fail("Supabase project identity does not match the configured project")

    project_name = str(remote_project.get("name") or "").casefold()
    if not project_name:
        pytest.fail("Supabase project has no verifiable non-production name")
    if re.search(r"(?:^|[-_ ])(?:prod|production|live)(?:$|[-_ ])", project_name):
        pytest.fail("Invite integration target is marked as production")


def _action_link_metadata(action_link: str) -> tuple[str, str]:
    parsed = urlparse(action_link)
    query = parse_qs(parsed.query)
    token = query.get("token", [""])[0]
    link_type = query.get("type", [""])[0]
    redirect_to = query.get("redirect_to", [""])[0]
    if not token or link_type != "recovery":
        pytest.fail("Supabase did not return a recovery action link")
    if urlparse(redirect_to).path != "/auth/accept-invite":
        pytest.fail("Recovery link does not use the invite acceptance redirect")
    return token, link_type


async def _generate_link(
    client: httpx.AsyncClient,
    base_url: str,
    headers: dict[str, str],
    email: str,
) -> str:
    response = await client.post(
        f"{base_url}/auth/v1/admin/generate_link",
        headers=headers,
        json={
            "type": "recovery",
            "email": email,
            "options": {
                "redirect_to": (
                    f"{_required_env('SUPABASE_INVITE_INTEGRATION_REDIRECT_BASE').rstrip('/')}"
                    "/auth/accept-invite"
                )
            },
        },
    )
    if response.status_code not in (200, 201):
        pytest.fail("Supabase recovery link generation failed")
    try:
        action_link = response.json().get("action_link")
    except (TypeError, ValueError):
        pytest.fail("Supabase recovery response was not JSON")
    if not isinstance(action_link, str) or not action_link:
        pytest.fail("Supabase recovery response did not contain an action link")
    return action_link


def _is_accepted(response: httpx.Response) -> bool:
    if response.status_code < 300 or response.status_code >= 400:
        return False
    location = response.headers.get("location", "")
    parsed = urlparse(location)
    return parsed.path == "/auth/accept-invite" and "error" not in location.lower()


def _is_rejected(response: httpx.Response) -> bool:
    if response.status_code >= 400:
        return True
    return "error" in response.headers.get("location", "").lower()


@pytest.mark.asyncio
async def test_supabase_recovery_link_replacement_invalidates_previous_link() -> None:
    base_url = _required_env("SUPABASE_INVITE_INTEGRATION_URL").rstrip("/")
    service_key = _required_env("SUPABASE_INVITE_INTEGRATION_SERVICE_KEY")
    access_token = _required_env("SUPABASE_INVITE_INTEGRATION_ACCESS_TOKEN")
    project_ref = _required_env("SUPABASE_INVITE_INTEGRATION_PROJECT_REF")
    email_domain = _required_env("SUPABASE_INVITE_INTEGRATION_EMAIL_DOMAIN").lstrip("@")
    redirect_base = _required_env("SUPABASE_INVITE_INTEGRATION_REDIRECT_BASE")
    _validate_non_production_target(base_url, project_ref, access_token)

    hospital_id = str(uuid.uuid4())
    email = f"invite-resend-{uuid.uuid4().hex}@{email_domain}"
    password = secrets.token_urlsafe(32)
    user_id: str | None = None
    headers = _admin_headers(service_key)

    async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
        try:
            hospital_response = await client.post(
                f"{base_url}/rest/v1/hospitals",
                headers={**headers, "Prefer": "return=minimal"},
                json={
                    "id": hospital_id,
                    "name": f"Invite resend integration {hospital_id}",
                },
            )
            if hospital_response.status_code not in (201, 204):
                pytest.fail("Could not provision isolated integration hospital")

            user_response = await client.post(
                f"{base_url}/auth/v1/admin/users",
                headers=headers,
                json={
                    "email": email,
                    "password": password,
                    "email_confirm": False,
                    "user_metadata": {
                        "hospital_id": hospital_id,
                        "full_name": "Invite resend integration user",
                        "role": "doctor",
                    },
                },
            )
            if user_response.status_code not in (200, 201):
                pytest.fail("Could not provision isolated pending integration user")
            try:
                user_payload: Any = user_response.json()
            except (TypeError, ValueError):
                pytest.fail("Supabase user provisioning response was not JSON")
            user_id = str(user_payload.get("id") or "")
            if not user_id:
                pytest.fail("Supabase did not return the provisioned user id")
            if user_payload.get("email_confirmed_at") is not None:
                pytest.fail("Integration user was not pending")

            first_link = await _generate_link(client, base_url, headers, email)
            first_token, first_type = _action_link_metadata(first_link)
            assert first_type == "recovery"
            await asyncio.sleep(1.1)
            second_link = await _generate_link(client, base_url, headers, email)
            second_token, second_type = _action_link_metadata(second_link)
            assert second_type == "recovery"
            assert first_token != second_token

            found_expiry = await asyncio.to_thread(
                fetch_remote_otp_expiry,
                project_ref,
                access_token,
            )
            assert found_expiry == 604800
            assert urlparse(redirect_base).scheme in {"http", "https"}

            old_response = await client.get(first_link)
            new_response = await client.get(second_link)
            assert _is_rejected(old_response)
            assert _is_accepted(new_response)
        finally:
            cleanup_errors: list[str] = []
            if user_id:
                try:
                    delete_user = await client.delete(
                        f"{base_url}/auth/v1/admin/users/{user_id}",
                        headers=headers,
                    )
                    if delete_user.status_code not in (200, 204, 404):
                        cleanup_errors.append("user")
                except httpx.HTTPError:
                    cleanup_errors.append("user")
            try:
                delete_hospital = await client.delete(
                    f"{base_url}/rest/v1/hospitals",
                    headers=headers,
                    params={"id": f"eq.{hospital_id}"},
                )
                if delete_hospital.status_code not in (200, 204):
                    cleanup_errors.append("hospital")
            except httpx.HTTPError:
                cleanup_errors.append("hospital")
            if cleanup_errors:
                pytest.fail("Could not clean up isolated integration resources")
