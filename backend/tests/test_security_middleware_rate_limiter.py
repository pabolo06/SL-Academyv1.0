import asyncio
import base64
import fnmatch
import json
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from starlette.requests import Request  # noqa: E402

from core import cache as cache_module  # noqa: E402
from core.config import settings as core_settings  # noqa: E402
import middleware.auth as auth_middleware_module  # noqa: E402
from middleware.auth import SessionValidationMiddleware, _jwt_expires_soon  # noqa: E402
from middleware.auth import settings as auth_settings  # noqa: E402
from utils.rate_limiter import (  # noqa: E402
    _get_client_ip,
    check_login_rate_limit,
    rate_limiter,
)
import utils.rate_limiter as rate_limiter_module  # noqa: E402
from utils.rate_limiter import settings as rate_limit_settings  # noqa: E402


def _make_request(
    headers: dict[str, str] | None = None,
    host: str = "127.0.0.1",
) -> Request:
    raw_headers = [
        (name.lower().encode("latin-1"), value.encode("latin-1"))
        for name, value in (headers or {}).items()
    ]
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": raw_headers,
            "client": (host, 12345),
        }
    )


def test_cors_error_includes_headers_for_allowed_origin(monkeypatch):
    monkeypatch.setattr(auth_settings, "cors_origins", "https://app.example.com")
    middleware = SessionValidationMiddleware(app=lambda scope, receive, send: None)

    response = middleware._cors_error(
        _make_request({"origin": "https://app.example.com"}),
        status_code=401,
        detail="Not authenticated",
    )

    assert response.headers["access-control-allow-origin"] == "https://app.example.com"
    assert response.headers["access-control-allow-credentials"] == "true"


def test_cors_error_omits_headers_for_disallowed_origin(monkeypatch):
    monkeypatch.setattr(auth_settings, "cors_origins", "https://app.example.com")
    middleware = SessionValidationMiddleware(app=lambda scope, receive, send: None)

    response = middleware._cors_error(
        _make_request({"origin": "https://evil.example.com"}),
        status_code=401,
        detail="Not authenticated",
    )

    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-credentials" not in response.headers


def test_cors_error_omits_headers_without_origin(monkeypatch):
    monkeypatch.setattr(auth_settings, "cors_origins", "https://app.example.com")
    middleware = SessionValidationMiddleware(app=lambda scope, receive, send: None)

    response = middleware._cors_error(
        _make_request(),
        status_code=401,
        detail="Not authenticated",
    )

    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-credentials" not in response.headers


def test_worker_health_route_is_public():
    middleware = SessionValidationMiddleware(app=lambda scope, receive, send: None)

    assert middleware._is_public_route("/api/healthz/worker") is True


def _unsigned_jwt(exp: int) -> str:
    def encode(value: dict) -> str:
        raw = json.dumps(value, separators=(",", ":")).encode()
        return base64.urlsafe_b64encode(raw).decode().rstrip("=")

    return f"{encode({'alg': 'HS256'})}.{encode({'exp': exp})}.signature"


def test_jwt_expiry_check_uses_safety_window():
    assert _jwt_expires_soon(_unsigned_jwt(int(time.time()) + 120)) is False
    assert _jwt_expires_soon(_unsigned_jwt(int(time.time()) + 30)) is True
    assert _jwt_expires_soon("invalid-token") is True


@pytest.mark.asyncio
async def test_cookie_session_refresh_rotates_expired_supabase_tokens(monkeypatch):
    expired_token = _unsigned_jwt(int(time.time()) - 60)
    fresh_token = _unsigned_jwt(int(time.time()) + 3600)
    session = {
        "user_id": "user-test",
        "access_token": expired_token,
        "refresh_token": "old-refresh-token",
    }
    posted: dict = {}

    class FakeRefreshResponse:
        status_code = 200

        @staticmethod
        def json():
            return {
                "access_token": fresh_token,
                "refresh_token": "new-refresh-token",
            }

    class FakeAsyncClient:
        def __init__(self, **kwargs):
            posted["client_kwargs"] = kwargs

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def post(self, url, **kwargs):
            posted["url"] = url
            posted["request_kwargs"] = kwargs
            return FakeRefreshResponse()

    monkeypatch.setattr(auth_middleware_module.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(
        auth_middleware_module,
        "get_session_access_token",
        lambda current_session: current_session["access_token"],
    )
    monkeypatch.setattr(
        auth_middleware_module,
        "get_session_refresh_token",
        lambda current_session: current_session["refresh_token"],
    )

    def update_auth_tokens(current_session, access_token, refresh_token):
        current_session["access_token"] = access_token
        current_session["refresh_token"] = refresh_token

    monkeypatch.setattr(
        auth_middleware_module.session_manager,
        "update_auth_tokens",
        update_auth_tokens,
    )

    middleware = SessionValidationMiddleware(app=lambda scope, receive, send: None)
    refreshed_session, changed = await middleware._ensure_session_access_token(session)

    assert changed is True
    assert refreshed_session is session
    assert session["access_token"] == fresh_token
    assert session["refresh_token"] == "new-refresh-token"
    assert posted["request_kwargs"]["json"] == {"refresh_token": "old-refresh-token"}
    assert "grant_type=refresh_token" in posted["url"]


@pytest.mark.asyncio
async def test_expired_cookie_session_without_refresh_token_is_rejected(monkeypatch):
    expired_token = _unsigned_jwt(int(time.time()) - 60)
    session = {"user_id": "user-test", "access_token": expired_token}
    monkeypatch.setattr(
        auth_middleware_module,
        "get_session_access_token",
        lambda current_session: current_session["access_token"],
    )
    monkeypatch.setattr(
        auth_middleware_module,
        "get_session_refresh_token",
        lambda current_session: "",
    )

    middleware = SessionValidationMiddleware(app=lambda scope, receive, send: None)
    refreshed_session, changed = await middleware._ensure_session_access_token(session)

    assert refreshed_session is None
    assert changed is False


def test_get_client_ip_uses_last_x_forwarded_for_hop():
    request = _make_request(
        {"X-Forwarded-For": "203.0.113.10, 198.51.100.20, 192.0.2.30"},
        host="10.0.0.1",
    )

    assert _get_client_ip(request) == "192.0.2.30"


class FakeRateLimitRedis:
    def __init__(self):
        self.counts: dict[str, int] = {}
        self.ttls: dict[str, int] = {}

    async def eval(self, script: str, key_count: int, key: str, window_seconds: int):
        self.counts[key] = self.counts.get(key, 0) + 1
        if self.counts[key] == 1:
            self.ttls[key] = window_seconds
        return [self.counts[key], self.ttls[key]]


@pytest.mark.asyncio
async def test_login_rate_limit_uses_real_proxy_ip_when_first_hop_changes(monkeypatch):
    monkeypatch.setattr(rate_limit_settings, "rate_limit_enabled", True)
    fake_redis = FakeRateLimitRedis()

    async def get_fake_redis():
        return fake_redis

    monkeypatch.setattr(rate_limiter_module, "get_redis_client", get_fake_redis)
    proxy_ip = "192.0.2.30"

    for attempt in range(5):
        request = _make_request({"X-Forwarded-For": f"203.0.113.{attempt}, {proxy_ip}"})
        await check_login_rate_limit(request)

    blocked_request = _make_request({"X-Forwarded-For": f"203.0.113.99, {proxy_ip}"})
    with pytest.raises(HTTPException) as exc_info:
        await check_login_rate_limit(blocked_request)

    assert exc_info.value.status_code == 429
    assert exc_info.value.headers is not None
    assert exc_info.value.headers["Retry-After"] == "900"
    assert fake_redis.counts[f"rate_limit:login:{proxy_ip}:900"] == 6


@pytest.mark.asyncio
async def test_rate_limiter_fails_closed_when_redis_unavailable(monkeypatch):
    async def get_disabled_redis():
        return None

    monkeypatch.setattr(rate_limiter_module, "get_redis_client", get_disabled_redis)

    from utils.rate_limiter import RateLimiterUnavailable

    with pytest.raises(RateLimiterUnavailable):
        await rate_limiter.check_rate_limit(
            identifier="login:192.0.2.30",
            max_requests=5,
            window_seconds=900,
        )


@pytest.mark.asyncio
async def test_login_rate_limit_maps_redis_exception_to_503_with_retry_after(
    monkeypatch,
):
    monkeypatch.setattr(rate_limit_settings, "rate_limit_enabled", True)

    async def broken_redis():
        raise RuntimeError("redis connection failed")

    monkeypatch.setattr(rate_limiter_module, "get_redis_client", broken_redis)
    request = _make_request({"X-Forwarded-For": "192.0.2.30"})

    with pytest.raises(HTTPException) as error:
        await check_login_rate_limit(request)

    assert error.value.status_code == 503
    assert error.value.detail == "LOGIN_RATE_LIMIT_UNAVAILABLE"
    assert error.value.headers["Retry-After"] == str(
        rate_limit_settings.rate_limit_unavailable_retry_after_seconds
    )


@pytest.mark.asyncio
async def test_user_rate_limit_without_session_returns_401_without_touching_redis(
    monkeypatch,
):
    monkeypatch.setattr(rate_limit_settings, "rate_limit_enabled", True)
    monkeypatch.setattr(
        rate_limiter_module,
        "get_redis_client",
        lambda: pytest.fail("Redis must not be consulted without a session"),
    )
    dependency = rate_limiter_module.rate_limit(
        max_requests=1,
        window_seconds=60,
        prefix="protected",
    )
    with pytest.raises(HTTPException) as error:
        await dependency(_make_request())

    assert error.value.status_code == 401


class FakeInitRedis:
    def __init__(self):
        self.ping_count = 0
        self.closed = False

    async def ping(self):
        self.ping_count += 1
        await asyncio.sleep(0.01)

    async def aclose(self):
        self.closed = True


@pytest.mark.asyncio
async def test_get_redis_uses_single_connection_pool_for_concurrent_lazy_init(
    monkeypatch,
):
    created_clients: list[FakeInitRedis] = []

    def fake_from_url(*args, **kwargs):
        client = FakeInitRedis()
        created_clients.append(client)
        return client

    monkeypatch.setattr(core_settings, "redis_url", "redis://localhost:6379/0")
    monkeypatch.setattr(cache_module.redis, "from_url", fake_from_url)
    monkeypatch.setattr(cache_module, "_redis_client", None)
    monkeypatch.setattr(cache_module, "_redis_disabled", False)

    clients = await asyncio.gather(*(cache_module._get_redis() for _ in range(50)))

    assert len(created_clients) == 1
    assert all(client is created_clients[0] for client in clients)
    assert created_clients[0].ping_count == 1


class FakeScanRedis:
    def __init__(self, keys: list[str]):
        self.keys = keys
        self.deleted: list[str] = []
        self.scan_calls: list[tuple[int, str, int]] = []

    async def scan(self, cursor: int = 0, match: str | None = None, count: int = 10):
        self.scan_calls.append((cursor, match or "*", count))
        matched_keys = [key for key in self.keys if fnmatch.fnmatch(key, match or "*")]
        batch = matched_keys[cursor : cursor + 2]  # noqa: E203
        next_cursor = cursor + 2 if cursor + 2 < len(matched_keys) else 0
        return next_cursor, batch

    async def delete(self, *keys: str):
        self.deleted.extend(keys)
        return len(keys)


@pytest.mark.asyncio
async def test_invalidate_cache_uses_scan_batches(monkeypatch):
    fake_redis = FakeScanRedis(
        [
            "tracks:a",
            "tracks:b",
            "lessons:a",
            "tracks:c",
        ]
    )

    async def get_fake_redis():
        return fake_redis

    monkeypatch.setattr(cache_module, "_get_redis", get_fake_redis)

    await cache_module.invalidate_cache("tracks:*")

    assert fake_redis.deleted == ["tracks:a", "tracks:b", "tracks:c"]
    assert fake_redis.scan_calls == [(0, "tracks:*", 100), (2, "tracks:*", 100)]
