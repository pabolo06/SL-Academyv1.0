"""OSLO-23: the invite route is the only place that creates a profile.

handle_new_user() no longer builds profiles from auth metadata (migration 072),
so the invite must insert the profile itself from the authenticated manager,
and role/hospital must never travel in the auth metadata.
"""

from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException

from api.routes.admin import InviteUserRequest, invite_user

MANAGER = {
    "user_id": "11111111-1111-1111-1111-111111111111",
    "email": "gestor@hospital.example",
    "hospital_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    "role": "manager",
}
OTHER_HOSPITAL = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
NEW_USER_ID = "22222222-2222-2222-2222-222222222222"


class _Response:
    def __init__(self, status_code: int, payload: dict):
        self.status_code = status_code
        self._payload = payload

    def json(self) -> dict:
        return self._payload


class _HttpClient:
    """Stands in for httpx.AsyncClient and records every POST body."""

    def __init__(self, posts: list[dict]):
        self._posts = posts

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, url: str, headers: dict, json: dict) -> _Response:
        self._posts.append(json)
        return _Response(
            200,
            {
                "action_link": (
                    "https://project.supabase.co/auth/v1/verify"
                    "?token=tok123&type=invite&redirect_to=https://app.example"
                ),
                "user": {"id": NEW_USER_ID},
            },
        )


class _Query:
    def __init__(self, db: "_Db"):
        self._db = db

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def upsert(self, payload: dict, on_conflict: str):
        self._db.upserts.append((payload, on_conflict))
        return self

    def execute(self):
        return type("Result", (), {"data": self._db.existing_profiles})()


class _Db:
    def __init__(self, existing_profiles: list[dict] | None = None):
        self.existing_profiles = existing_profiles or []
        self.upserts: list[tuple[dict, str]] = []

    def from_(self, table: str) -> _Query:
        assert table == "profiles"
        return _Query(self)


async def _invite(role: str, db: _Db, posts: list[dict]):
    admin = type("Admin", (), {"supabase_key": "service-key-fake"})()
    with (
        patch("api.routes.admin.get_admin_supabase", return_value=admin),
        patch("api.routes.admin.get_admin_db", return_value=db),
        patch(
            "api.routes.admin.httpx.AsyncClient",
            side_effect=lambda **_kwargs: _HttpClient(posts),
        ),
        patch(
            "utils.audit_logger.audit_logger.log_cross_hospital_access",
            new=AsyncMock(),
        ) as audit,
    ):
        request = InviteUserRequest(
            email="novo@hospital.example", full_name="Pessoa Nova", role=role
        )
        result = await invite_user(request, current_user=MANAGER)
    return result, audit


@pytest.mark.asyncio
@pytest.mark.parametrize("role", ["doctor", "manager"])
async def test_invite_creates_profile_from_manager_without_prior_profile(role):
    db, posts = _Db(), []

    result, _ = await _invite(role, db, posts)

    assert result["status"] == "invited"
    assert result["user_id"] == NEW_USER_ID
    assert db.upserts == [
        (
            {
                "id": NEW_USER_ID,
                "hospital_id": MANAGER["hospital_id"],
                "full_name": "Pessoa Nova",
                "role": role,
                "is_focal_point": False,
                "deleted_at": None,
            },
            "id",
        )
    ]


@pytest.mark.asyncio
async def test_invite_metadata_carries_only_full_name():
    db, posts = _Db(), []

    await _invite("manager", db, posts)

    assert len(posts) == 1
    assert posts[0]["type"] == "invite"
    assert posts[0]["options"]["data"] == {"full_name": "Pessoa Nova"}


@pytest.mark.asyncio
async def test_invite_still_blocks_active_user_from_another_hospital():
    db = _Db([{"id": NEW_USER_ID, "hospital_id": OTHER_HOSPITAL, "deleted_at": None}])
    posts: list[dict] = []

    with pytest.raises(HTTPException) as exc_info:
        await _invite("doctor", db, posts)

    assert exc_info.value.status_code == 409
    assert db.upserts == []


@pytest.mark.asyncio
async def test_invite_rejects_unknown_role_before_calling_supabase():
    db, posts = _Db(), []

    with pytest.raises(HTTPException) as exc_info:
        await _invite("admin", db, posts)

    assert exc_info.value.status_code == 400
    assert posts == []
    assert db.upserts == []
