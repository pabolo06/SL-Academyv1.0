"""
Unit tests for the module-level DI helpers added in Sprint 2:
  - _decode_jwt_local
  - _fetch_remote_user
  - _resolve_profile

Strategy: functions receive every dependency by parameter (DI), so all
external calls (httpx, Redis, DB) are trivially mocked without patching
import targets. No network access required.
"""

import json
import os
import sys
import time
from datetime import datetime
from unittest.mock import MagicMock, patch

# ── Path setup (mirrors the pattern used in the other test modules) ────────────
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

# Provide minimal env vars before any project module is imported.
# core.config.Settings has field validators that reject placeholder defaults;
# we supply valid-looking (but fake) values so the module imports without
# raising. setdefault ensures real env vars in CI / developer machines take
# precedence.
for _k, _v in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",  # empty → JWT_SECRET_RESOLVED = "" (safe)
    "SUPABASE_JWT_ISSUER": "https://test-project-abc123.supabase.co/auth/v1",
    "SUPABASE_JWT_AUDIENCE": "authenticated",
}.items():
    os.environ.setdefault(_k, _v)

import httpx  # noqa: E402
import jwt as jose_jwt  # noqa: E402
import pytest  # noqa: E402

from middleware.auth import (  # noqa: E402
    _decode_jwt_local,
    _fetch_remote_user,
    _resolve_profile,
)

# ─────────────────────────────────────────────────────────────────────────────
# Helpers shared across test classes
# ─────────────────────────────────────────────────────────────────────────────

_HS256_SECRET = "test-hs256-secret-key-for-sprint2"


def _make_jwt(
    secret: str = _HS256_SECRET,
    audience: str | None = "authenticated",
    exp_offset: int = 3600,
    **extra_claims,
) -> str:
    """Encode a minimal HS256 JWT for testing.

    Args:
        secret: Signing secret.
        audience: ``aud`` claim value; omit the claim when None.
        exp_offset: Seconds from *now* for ``exp``; negative = already expired.
        **extra_claims: Additional claims merged into the payload.
    """
    payload: dict = {
        "sub": "user-uuid-1234",
        "email": "user@test.com",
        "iat": int(time.time()),
        "exp": int(time.time()) + exp_offset,
        "iss": "https://test-project-abc123.supabase.co/auth/v1",
        **extra_claims,
    }
    if audience is not None:
        payload["aud"] = audience
    return jose_jwt.encode(payload, secret, algorithm="HS256")


# ─────────────────────────────────────────────────────────────────────────────
# _decode_jwt_local
# ─────────────────────────────────────────────────────────────────────────────


class TestDecodeJwtLocal:
    """Tests for _decode_jwt_local(token, secret) -> Optional[dict]."""

    def setup_method(self):
        # Other test modules may import Settings before this module sets its
        # environment variables. Keep this class deterministic in either order.
        from core.config import settings

        settings.supabase_jwt_issuer = "https://test-project-abc123.supabase.co/auth/v1"
        settings.supabase_jwt_audience = "authenticated"

    # ── Happy paths ───────────────────────────────────────────────────────────

    def test_attempt1_success_authenticated_audience(self):
        """Attempt 1 succeeds when token carries audience='authenticated'."""
        token = _make_jwt(audience="authenticated")
        result = _decode_jwt_local(token, _HS256_SECRET)
        assert result is not None
        assert result["sub"] == "user-uuid-1234"

    def test_wrong_audience_is_rejected(self):
        """Audience is part of the local JWT contract and cannot be bypassed."""
        token = _make_jwt(audience="custom-audience")
        result = _decode_jwt_local(token, _HS256_SECRET)
        assert result is None

    def test_missing_audience_is_rejected(self):
        """The required audience claim cannot be omitted."""
        token = _make_jwt(audience=None)
        result = _decode_jwt_local(token, _HS256_SECRET)
        assert result is None

    # ── Failure paths ─────────────────────────────────────────────────────────

    def test_wrong_secret_returns_none(self):
        """Both attempts fail with wrong secret → None, never raises."""
        token = _make_jwt()
        result = _decode_jwt_local(token, "completely-wrong-secret")
        assert result is None

    def test_garbage_token_returns_none(self):
        """Unstructured input → None."""
        assert _decode_jwt_local("not.a.jwt", _HS256_SECRET) is None

    def test_empty_token_returns_none(self):
        assert _decode_jwt_local("", _HS256_SECRET) is None

    def test_expired_token_returns_none(self):
        """Expired token must return None — verify_exp=False MUST NOT be used."""
        token = _make_jwt(exp_offset=-3600)  # expired 1 hour ago
        result = _decode_jwt_local(token, _HS256_SECRET)
        assert result is None

    def test_wrong_issuer_is_rejected(self):
        token = _make_jwt(iss="https://attacker.example/auth/v1")

        assert _decode_jwt_local(token, _HS256_SECRET) is None

    def test_unsupported_algorithm_is_rejected(self):
        token = jose_jwt.encode(
            {
                "sub": "user-uuid-1234",
                "iat": int(time.time()),
                "exp": int(time.time()) + 3600,
                "aud": "authenticated",
                "iss": "https://test-project-abc123.supabase.co/auth/v1",
            },
            _HS256_SECRET,
            algorithm="HS384",
        )

        assert _decode_jwt_local(token, _HS256_SECRET) is None

    def test_missing_required_claim_is_rejected(self):
        payload = {
            "sub": "user-uuid-1234",
            "iat": int(time.time()),
            "exp": int(time.time()) + 3600,
            "aud": "authenticated",
        }
        token = jose_jwt.encode(payload, _HS256_SECRET, algorithm="HS256")

        assert _decode_jwt_local(token, _HS256_SECRET) is None

    def test_clock_skew_allows_small_expiration_drift(self):
        token = _make_jwt(exp_offset=-30)

        assert _decode_jwt_local(token, _HS256_SECRET) is not None

    def test_clock_skew_rejects_future_issued_at_beyond_leeway(self):
        token = _make_jwt(iat=int(time.time()) + 61)

        assert _decode_jwt_local(token, _HS256_SECRET) is None

    def test_none_inputs_never_raises(self):
        """Passing None values must never propagate an exception."""
        try:
            result = _decode_jwt_local(None, None)  # type: ignore[arg-type]
            assert result is None
        except Exception as exc:
            pytest.fail(f"_decode_jwt_local raised unexpectedly: {exc!r}")

    # ── Logging assertions ────────────────────────────────────────────────────

    def test_success_log_has_jwt_local_phase(self, caplog):
        """Successful decode emits a DEBUG record with phase='jwt_local'."""
        import logging

        token = _make_jwt()
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _decode_jwt_local(token, _HS256_SECRET)

        phase_records = [
            r for r in caplog.records if getattr(r, "phase", None) == "jwt_local"
        ]
        assert phase_records, "Expected at least one log record with phase='jwt_local'"

    def test_success_log_contains_no_claims(self, caplog):
        """Log message on success must not contain claim values."""
        import logging

        token = _make_jwt()
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _decode_jwt_local(token, _HS256_SECRET)

        for record in caplog.records:
            assert "user-uuid-1234" not in record.getMessage()
            assert "user@test.com" not in record.getMessage()

    def test_failure_log_has_error_type_not_str_e(self, caplog):
        """Failure record carries error_type; str(e) is never logged."""
        import logging

        token = _make_jwt()
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _decode_jwt_local(token, "bad-secret")

        error_records = [
            r
            for r in caplog.records
            if getattr(r, "phase", None) == "jwt_local" and hasattr(r, "error_type")
        ]
        assert error_records, "Expected failure log with error_type field"

    def test_uses_one_strict_decode_attempt(self):
        """JWT validation must not retry with weaker verification options."""
        token = _make_jwt()
        with patch("middleware.auth.jose_jwt.decode") as decode:
            decode.side_effect = Exception("decode error")
            result = _decode_jwt_local(token, _HS256_SECRET)

        assert result is None
        assert decode.call_count == 1

    def test_decode_uses_required_claims_and_issuer(self):
        """The strict decoder configures audience, issuer and required claims."""
        token = _make_jwt()
        with patch("middleware.auth.jose_jwt.decode") as decode:
            decode.side_effect = Exception("decode error")
            _decode_jwt_local(token, _HS256_SECRET)

        call_kwargs = decode.call_args.kwargs
        assert call_kwargs["audience"] == "authenticated"
        assert (
            call_kwargs["issuer"] == "https://test-project-abc123.supabase.co/auth/v1"
        )
        assert call_kwargs["algorithms"] == ["HS256"]
        assert call_kwargs["options"]["require"] == ["exp", "iat", "sub", "aud", "iss"]

    def test_decode_does_not_disable_expiration_verification(self):
        """The decoder must keep expiration and issued-at verification enabled."""
        token = _make_jwt()
        with patch("middleware.auth.jose_jwt.decode") as decode:
            decode.side_effect = Exception("fail")
            _decode_jwt_local(token, _HS256_SECRET)

        options = decode.call_args.kwargs["options"]
        assert options["verify_exp"] is True
        assert options["verify_iat"] is True
        assert options["verify_nbf"] is True


# ─────────────────────────────────────────────────────────────────────────────
# _fetch_remote_user
# ─────────────────────────────────────────────────────────────────────────────


class TestFetchRemoteUser:
    """Tests for _fetch_remote_user(token, url, anon_key, http_client) -> Optional[dict]."""

    _BASE_URL = "https://project.supabase.co"

    def _mock_client(self, status_code: int, body: dict) -> MagicMock:
        """Return a spec'd httpx.Client mock with a pre-configured response."""
        client = MagicMock(spec=httpx.Client)
        response = MagicMock()
        response.status_code = status_code
        response.json.return_value = body
        client.get.return_value = response
        return client

    # ── Happy paths ───────────────────────────────────────────────────────────

    def test_200_with_valid_id_returns_dict(self):
        client = self._mock_client(200, {"id": "user-abc", "email": "u@t.com"})
        result = _fetch_remote_user("tok", self._BASE_URL, "anon", client)
        assert result == {"id": "user-abc", "email": "u@t.com"}

    def test_200_missing_email_returns_empty_string(self):
        client = self._mock_client(200, {"id": "user-abc"})
        result = _fetch_remote_user("tok", self._BASE_URL, "anon", client)
        assert result is not None
        assert result["email"] == ""

    # ── Failure paths ─────────────────────────────────────────────────────────

    def test_non_200_returns_none(self):
        for status in (401, 403, 404, 500):
            client = self._mock_client(status, {})
            assert _fetch_remote_user("tok", self._BASE_URL, "anon", client) is None

    def test_empty_id_returns_none(self):
        client = self._mock_client(200, {"id": "", "email": "u@t.com"})
        assert _fetch_remote_user("tok", self._BASE_URL, "anon", client) is None

    def test_null_id_returns_none(self):
        client = self._mock_client(200, {"id": None, "email": "u@t.com"})
        assert _fetch_remote_user("tok", self._BASE_URL, "anon", client) is None

    def test_connect_error_returns_none(self):
        client = MagicMock(spec=httpx.Client)
        client.get.side_effect = httpx.ConnectError("connection refused")
        result = _fetch_remote_user("tok", self._BASE_URL, "anon", client)
        assert result is None

    def test_arbitrary_exception_returns_none(self):
        client = MagicMock(spec=httpx.Client)
        client.get.side_effect = RuntimeError("unexpected")
        try:
            result = _fetch_remote_user("tok", self._BASE_URL, "anon", client)
            assert result is None
        except Exception as exc:
            pytest.fail(f"_fetch_remote_user raised unexpectedly: {exc!r}")

    # ── Contract: uses httpx, NOT urllib ──────────────────────────────────────

    def test_uses_http_client_get_not_urllib(self):
        """http_client.get() must be called; urllib must NOT be used."""
        client = self._mock_client(200, {"id": "u1", "email": "e@t.com"})
        _fetch_remote_user("tok", self._BASE_URL, "anon-key", client)
        client.get.assert_called_once()

    def test_calls_correct_endpoint_url(self):
        client = self._mock_client(200, {"id": "u1", "email": "e@t.com"})
        _fetch_remote_user("tok", self._BASE_URL, "anon", client)
        called_url = client.get.call_args.args[0]
        assert called_url == f"{self._BASE_URL}/auth/v1/user"

    def test_passes_authorization_header(self):
        client = self._mock_client(200, {"id": "u1", "email": "e@t.com"})
        _fetch_remote_user("my-bearer-token", self._BASE_URL, "anon", client)
        headers = client.get.call_args.kwargs.get("headers", {})
        assert headers.get("Authorization") == "Bearer my-bearer-token"

    def test_passes_apikey_header(self):
        client = self._mock_client(200, {"id": "u1", "email": "e@t.com"})
        _fetch_remote_user("tok", self._BASE_URL, "my-anon-key", client)
        headers = client.get.call_args.kwargs.get("headers", {})
        assert headers.get("apikey") == "my-anon-key"

    # ── Logging assertions ────────────────────────────────────────────────────

    def test_success_log_has_remote_supabase_phase(self, caplog):
        import logging

        client = self._mock_client(200, {"id": "u1", "email": "e@t.com"})
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _fetch_remote_user("tok", self._BASE_URL, "anon", client)

        phase_records = [
            r for r in caplog.records if getattr(r, "phase", None) == "remote_supabase"
        ]
        assert phase_records

    def test_success_log_includes_duration_ms(self, caplog):
        import logging

        client = self._mock_client(200, {"id": "u1", "email": "e@t.com"})
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _fetch_remote_user("tok", self._BASE_URL, "anon", client)

        records_with_duration = [
            r
            for r in caplog.records
            if getattr(r, "phase", None) == "remote_supabase"
            and hasattr(r, "duration_ms")
        ]
        assert records_with_duration, "Success log must carry duration_ms"

    def test_logs_never_contain_token(self, caplog):
        import logging

        secret_token = "super-secret-bearer-token-value"
        client = self._mock_client(200, {"id": "u1", "email": "user@domain.com"})
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _fetch_remote_user(secret_token, self._BASE_URL, "anon", client)

        for record in caplog.records:
            assert secret_token not in record.getMessage()

    def test_logs_never_contain_email(self, caplog):
        import logging

        client = self._mock_client(200, {"id": "u1", "email": "private@domain.com"})
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _fetch_remote_user("tok", self._BASE_URL, "anon", client)

        for record in caplog.records:
            assert "private@domain.com" not in record.getMessage()

    def test_logs_never_contain_user_id(self, caplog):
        import logging

        client = self._mock_client(
            200, {"id": "sensitive-user-id-xyz", "email": "e@t.com"}
        )
        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _fetch_remote_user("tok", self._BASE_URL, "anon", client)

        for record in caplog.records:
            assert "sensitive-user-id-xyz" not in record.getMessage()


# ─────────────────────────────────────────────────────────────────────────────
# _resolve_profile
# ─────────────────────────────────────────────────────────────────────────────


class TestResolveProfile:
    """Tests for _resolve_profile(user_id, user_email, token, redis_client, db_client)."""

    _USER_ID = "user-uuid-12345678-full"
    _EMAIL = "user@hospital.com"
    _TOKEN = "bearer-jwt-token"

    # ── Fixtures / builders ───────────────────────────────────────────────────

    def _make_db(
        self,
        profile_data: dict | None = None,
        raise_error: Exception | None = None,
    ) -> MagicMock:
        """Return a mocked Supabase/postgrest client."""
        db = MagicMock()
        chain = (
            db.table.return_value.select.return_value.eq.return_value.is_.return_value.single.return_value
        )
        if raise_error is not None:
            chain.execute.side_effect = raise_error
        else:
            resp = MagicMock()
            resp.data = profile_data
            chain.execute.return_value = resp
        return db

    def _make_redis(
        self,
        cached: dict | None = None,
        raise_get: bool = False,
        raise_setex: bool = False,
    ) -> MagicMock:
        """Return a mocked synchronous Redis client."""
        redis = MagicMock()
        if raise_get:
            redis.get.side_effect = Exception("redis unavailable")
        else:
            redis.get.return_value = json.dumps(cached) if cached is not None else None
        if raise_setex:
            redis.setex.side_effect = Exception("setex error")
        return redis

    # ── Redis cache hit ───────────────────────────────────────────────────────

    def test_cache_hit_returns_profile_without_db_call(self):
        """When Redis has data the DB must never be queried."""
        cached = {"hospital_id": "hosp-1", "role": "doctor"}
        redis = self._make_redis(cached=cached)
        db = self._make_db()

        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        assert result is not None
        assert result["user_id"] == self._USER_ID
        assert result["email"] == self._EMAIL
        assert result["hospital_id"] == "hosp-1"
        assert result["role"] == "doctor"
        db.table.assert_not_called()

    def test_cache_hit_hospital_id_always_str(self):
        """hospital_id from cache is coerced to str regardless of stored type."""
        redis = self._make_redis(cached={"hospital_id": 42, "role": "nurse"})
        result = _resolve_profile(
            self._USER_ID, self._EMAIL, self._TOKEN, redis, MagicMock()
        )
        assert isinstance(result["hospital_id"], str)
        assert result["hospital_id"] == "42"

    # ── redis_client=None (graceful degradation) ──────────────────────────────

    def test_redis_none_queries_db_directly(self):
        """When redis_client is None, skip cache and go straight to DB."""
        profile = {"id": self._USER_ID, "hospital_id": "hosp-2", "role": "manager"}
        db = self._make_db(profile_data=profile)

        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, None, db)

        assert result is not None
        assert result["hospital_id"] == "hosp-2"
        assert result["role"] == "manager"

    def test_redis_none_does_not_raise(self):
        """redis_client=None must not raise AttributeError or any other error."""
        db = self._make_db(
            profile_data={"id": self._USER_ID, "hospital_id": "h", "role": "r"}
        )
        try:
            _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, None, db)
        except Exception as exc:
            pytest.fail(f"raised with redis_client=None: {exc!r}")

    # ── Cache miss → DB lookup → cache write ─────────────────────────────────

    def test_cache_miss_queries_db_and_writes_cache(self):
        """After a DB lookup the result is stored in Redis via SETEX."""
        profile = {"id": self._USER_ID, "hospital_id": "hosp-3", "role": "technician"}
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=profile)

        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        assert result is not None
        assert result["hospital_id"] == "hosp-3"
        redis.setex.assert_called_once()

    def test_cache_write_key_format(self):
        """SETEX must be called with key 'user_profile:{user_id}'."""
        profile = {"id": self._USER_ID, "hospital_id": "h1", "role": "r1"}
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=profile)

        _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        key_arg = redis.setex.call_args.args[0]
        assert key_arg == f"user_profile:{self._USER_ID}"

    def test_cache_write_ttl_is_900(self):
        """SETEX TTL must be exactly 900 seconds."""
        profile = {"id": self._USER_ID, "hospital_id": "h1", "role": "r1"}
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=profile)

        _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        ttl_arg = redis.setex.call_args.args[1]
        assert ttl_arg == 900

    def test_cache_read_key_format(self):
        """Redis.get() must be called with key 'user_profile:{user_id}'."""
        redis = self._make_redis(cached=None)
        db = self._make_db(
            profile_data={"id": self._USER_ID, "hospital_id": "h1", "role": "r1"}
        )

        _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        redis.get.assert_called_once_with(f"user_profile:{self._USER_ID}")

    # ── DB failure paths ──────────────────────────────────────────────────────

    def test_db_no_data_returns_none(self):
        """DB returns no profile → None."""
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=None)
        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)
        assert result is None

    def test_db_exception_returns_none(self):
        """DB raises → None, never propagates."""
        redis = self._make_redis(cached=None)
        db = self._make_db(raise_error=Exception("DB connection failed"))
        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)
        assert result is None

    # ── Redis error recovery ──────────────────────────────────────────────────

    def test_redis_get_error_falls_through_to_db(self):
        """Redis.get() raises → graceful fallthrough to DB, no exception."""
        profile = {"id": self._USER_ID, "hospital_id": "h1", "role": "doctor"}
        redis = self._make_redis(raise_get=True)
        db = self._make_db(profile_data=profile)

        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        assert result is not None
        assert result["role"] == "doctor"

    def test_redis_setex_error_still_returns_profile(self):
        """Redis.setex() raises → profile is still returned."""
        profile = {"id": self._USER_ID, "hospital_id": "h1", "role": "doctor"}
        redis = self._make_redis(cached=None, raise_setex=True)
        db = self._make_db(profile_data=profile)

        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        assert result is not None
        assert result["role"] == "doctor"

    # ── Return dict contract ──────────────────────────────────────────────────

    def test_return_dict_keys(self):
        """Return dict must have exactly the 6 expected keys."""
        profile = {"id": self._USER_ID, "hospital_id": "h1", "role": "doctor"}
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=profile)

        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        assert result is not None
        assert set(result.keys()) == {
            "user_id",
            "email",
            "hospital_id",
            "role",
            "created_at",
            "last_activity",
        }

    def test_now_format_is_datetime_utcnow_isoformat(self):
        """created_at / last_activity must use datetime.utcnow().isoformat() format."""
        cached = {"hospital_id": "h1", "role": "doctor"}
        redis = self._make_redis(cached=cached)

        before = datetime.utcnow()
        result = _resolve_profile(
            self._USER_ID, self._EMAIL, self._TOKEN, redis, MagicMock()
        )
        after = datetime.utcnow()

        assert result is not None
        ts = datetime.fromisoformat(result["created_at"])
        assert before <= ts <= after
        assert result["created_at"] == result["last_activity"]

    def test_hospital_id_from_db_is_str(self):
        """hospital_id from DB is cast to str."""
        profile = {"id": self._USER_ID, "hospital_id": 99, "role": "manager"}
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=profile)

        result = _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)
        assert isinstance(result["hospital_id"], str)
        assert result["hospital_id"] == "99"

    def test_db_authenticated_with_token(self):
        """postgrest.auth(token) must be called before the query."""
        profile = {"id": self._USER_ID, "hospital_id": "h1", "role": "r1"}
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=profile)

        _resolve_profile(self._USER_ID, self._EMAIL, "my-user-token", redis, db)

        db.postgrest.auth.assert_called_once_with("my-user-token")

    # ── Safety net ────────────────────────────────────────────────────────────

    def test_none_inputs_never_raises(self):
        """Passing all-None inputs must never propagate an exception."""
        try:
            result = _resolve_profile(None, None, None, None, None)  # type: ignore[arg-type]
            assert result is None
        except Exception as exc:
            pytest.fail(f"_resolve_profile raised unexpectedly: {exc!r}")

    # ── Logging / privacy ─────────────────────────────────────────────────────

    def test_warning_logs_never_contain_full_user_id(self, caplog):
        """WARNING-level logs must use uid_ref (first 8 chars + ellipsis), never full user_id."""
        import logging

        full_id = "abcdef12-long-uuid-that-must-not-appear-in-full"
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=None)  # triggers a WARNING

        with caplog.at_level(logging.WARNING, logger="middleware.auth"):
            _resolve_profile(full_id, "e@t.com", "tok", redis, db)

        for record in caplog.records:
            if record.levelno >= logging.WARNING:
                msg = record.getMessage()
                assert full_id not in msg, f"Full user_id found in WARNING log: {msg!r}"

    def test_redis_cache_log_uses_redis_cache_phase(self, caplog):
        """Cache hit log must carry phase='redis_cache'."""
        import logging

        cached = {"hospital_id": "h1", "role": "doctor"}
        redis = self._make_redis(cached=cached)

        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _resolve_profile(
                self._USER_ID, self._EMAIL, self._TOKEN, redis, MagicMock()
            )

        phase_records = [
            r for r in caplog.records if getattr(r, "phase", None) == "redis_cache"
        ]
        assert phase_records

    def test_db_lookup_log_uses_profile_lookup_phase(self, caplog):
        """DB lookup log must carry phase='profile_lookup'."""
        import logging

        profile = {"id": self._USER_ID, "hospital_id": "h1", "role": "doctor"}
        redis = self._make_redis(cached=None)
        db = self._make_db(profile_data=profile)

        with caplog.at_level(logging.DEBUG, logger="middleware.auth"):
            _resolve_profile(self._USER_ID, self._EMAIL, self._TOKEN, redis, db)

        phase_records = [
            r for r in caplog.records if getattr(r, "phase", None) == "profile_lookup"
        ]
        assert phase_records
