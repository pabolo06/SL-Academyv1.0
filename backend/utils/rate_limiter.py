"""
SL Academy Platform - Rate Limiting
Redis-backed rate limiter for API endpoints
"""

import logging
from typing import Callable, Tuple

from fastapi import Depends, HTTPException, Request, status

from core.config import settings
from core.cache import get_redis_client
from core.monitoring import metrics, security_dependency_unavailable_alert
from middleware.auth import require_role

logger = logging.getLogger(__name__)

_INCREMENT_RATE_LIMIT_SCRIPT = """
local current = redis.call("INCR", KEYS[1])
if current == 1 then
    redis.call("EXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("TTL", KEYS[1])
return {current, ttl}
"""


class RateLimiterUnavailable(RuntimeError):
    """Raised when the shared rate-limit datastore cannot be consulted."""


class RateLimiter:
    """Redis-backed fixed-window rate limiter."""

    async def check_rate_limit(
        self, identifier: str, max_requests: int, window_seconds: int
    ) -> Tuple[bool, int]:
        """
        Check if request is within rate limit
        Returns: (is_allowed, retry_after_seconds)
        """
        try:
            client = await get_redis_client()
        except Exception as exc:
            metrics.increment("rate_limiter_unavailable")
            security_dependency_unavailable_alert("rate_limiter", exc)
            if identifier.startswith("login:"):
                metrics.increment("login_rate_limiter_unavailable")
            logger.warning(
                "Rate limiter Redis client lookup failed; failing closed.",
                extra={"error_type": type(exc).__name__},
            )
            raise RateLimiterUnavailable("Rate limiter unavailable") from exc
        if client is None:
            metrics.increment("rate_limiter_unavailable")
            security_dependency_unavailable_alert("rate_limiter", None)
            if identifier.startswith("login:"):
                metrics.increment("login_rate_limiter_unavailable")
            logger.warning("Rate limiter Redis backend unavailable; failing closed.")
            raise RateLimiterUnavailable("Rate limiter unavailable")

        key = f"rate_limit:{identifier}:{window_seconds}"

        try:
            current_count, ttl = await client.eval(
                _INCREMENT_RATE_LIMIT_SCRIPT,
                1,
                key,
                window_seconds,
            )
        except Exception as exc:
            metrics.increment("rate_limiter_unavailable")
            security_dependency_unavailable_alert("rate_limiter", exc)
            if identifier.startswith("login:"):
                metrics.increment("login_rate_limiter_unavailable")
            logger.warning(
                "Rate limiter Redis operation failed; failing closed.",
                extra={"error_type": type(exc).__name__},
            )
            raise RateLimiterUnavailable("Rate limiter unavailable") from exc

        if int(current_count) > max_requests:
            retry_after = int(ttl)
            if retry_after < 1:
                retry_after = window_seconds
            return False, retry_after

        return True, 0

    async def cleanup_old_entries(self, max_age_hours: int = 24) -> None:
        """Compatibility hook; Redis TTL handles rate-limit cleanup."""


# Global rate limiter instance
rate_limiter = RateLimiter()


def _get_client_ip(request: Request) -> str:
    """Extract client IP from trusted proxy headers.

    Railway appends the edge proxy hop as the last X-Forwarded-For entry, so use
    the last value instead of the attacker-controlled first value.
    """
    forwarded_for = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        return forwarded_for.split(",")[-1].strip()
    real_ip = request.headers.get("X-Real-IP")
    if real_ip:
        return real_ip.strip()
    return request.client.host if request.client else "unknown"


def rate_limit(
    max_requests: int,
    window_seconds: int,
    prefix: str,
    message: str = "",
    use_ip: bool = False,
) -> Callable:
    """
    Factory that returns a FastAPI dependency enforcing the given rate limit.

    Args:
        max_requests: Maximum number of requests allowed in the window.
        window_seconds: Fixed window duration in seconds.
        prefix: Key prefix used to namespace the rate-limit bucket.
        message: Custom 429 detail message. Defaults to a generic one.
        use_ip: If True, identify the caller by IP (e.g. unauthenticated routes).
                If False (default), identify by authenticated user_id — requires
                the request to have an active session.
    """
    default_message = message or "Too many requests. Please try again later."

    async def _dependency(request: Request):
        if not settings.rate_limit_enabled:
            return
        if use_ip:
            client_ip = _get_client_ip(request)
            identifier = f"{prefix}:{client_ip}"
        else:
            from utils.session import session_manager

            session = getattr(
                request.state, "session", None
            ) or session_manager.get_session(request)
            if not session:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Not authenticated",
                )
            identifier = f"{prefix}:{session['user_id']}"

        try:
            is_allowed, retry_after = await rate_limiter.check_rate_limit(
                identifier=identifier,
                max_requests=max_requests,
                window_seconds=window_seconds,
            )
        except RateLimiterUnavailable as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "LOGIN_RATE_LIMIT_UNAVAILABLE"
                    if prefix == "login"
                    else "RATE_LIMIT_UNAVAILABLE"
                ),
                headers={
                    "Retry-After": str(
                        settings.rate_limit_unavailable_retry_after_seconds
                    ),
                },
            ) from exc

        if not is_allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=default_message,
                headers={"Retry-After": str(retry_after)},
            )

    return _dependency


def rate_limit_by_user_and_hospital(
    max_requests: int,
    window_seconds: int,
    prefix: str,
    message: str = "",
    user_dependency: Callable | None = None,
) -> Callable:
    """Create a manager-aware limiter keyed by user and hospital.

    This is used by multi-tenant mutation domains where a user can belong to
    more than one hospital over time. The session is the source of both
    identifiers; request bodies and query strings are never used for scope.

    ``user_dependency`` should be the same object the route depends on. FastAPI
    caches dependencies by callable identity, so reusing it resolves the role
    check once per request instead of running it again for the limiter.
    """
    default_message = message or "Too many requests. Please try again later."
    resolve_user = user_dependency or require_role("manager")

    async def _dependency(
        current_user: dict = Depends(resolve_user),
    ) -> None:
        if not settings.rate_limit_enabled:
            return

        hospital_id = str(current_user.get("hospital_id") or "")
        user_id = str(current_user.get("user_id") or "")
        if not hospital_id or not user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Not authenticated",
            )

        try:
            is_allowed, retry_after = await rate_limiter.check_rate_limit(
                identifier=f"{prefix}:{hospital_id}:{user_id}",
                max_requests=max_requests,
                window_seconds=window_seconds,
            )
        except RateLimiterUnavailable as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="RATE_LIMIT_UNAVAILABLE",
                headers={
                    "Retry-After": str(
                        settings.rate_limit_unavailable_retry_after_seconds
                    ),
                },
            ) from exc

        if not is_allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=default_message,
                headers={"Retry-After": str(retry_after)},
            )

    return _dependency


# ── Pre-built dependencies (backward-compatible names) ────────────────────────

check_login_rate_limit = rate_limit(
    max_requests=5,
    window_seconds=15 * 60,
    prefix="login",
    message="Too many login attempts. Please try again later.",
    use_ip=True,
)

check_test_submission_rate_limit = rate_limit(
    max_requests=20,
    window_seconds=60 * 60,
    prefix="test_submission",
    message="Too many test submissions. Please try again later.",
)

check_doubt_submission_rate_limit = rate_limit(
    max_requests=10,
    window_seconds=60 * 60,
    prefix="doubt_submission",
    message="Too many doubt submissions. Please try again later.",
)

check_indicator_import_rate_limit = rate_limit(
    max_requests=1,
    window_seconds=60,
    prefix="indicator_import",
    message="Too many indicator imports. Please try again later.",
)

check_ai_request_rate_limit = rate_limit(
    max_requests=5,
    window_seconds=60 * 60,
    prefix="ai_request",
    message="Too many AI requests. Please try again later.",
)

check_chat_rate_limit = rate_limit(
    max_requests=30,
    window_seconds=60 * 60,
    prefix="chat_request",
    message="Limite de mensagens atingido. Tente novamente mais tarde.",
)

check_youtube_duration_rate_limit = rate_limit(
    max_requests=30,
    window_seconds=60,
    prefix="youtube_duration",
    message="Too many YouTube duration requests. Please try again later.",
    use_ip=True,
)

check_swap_request_rate_limit = rate_limit(
    max_requests=10,
    window_seconds=60 * 60,
    prefix="swap_request",
    message="Too many swap requests. Please try again in an hour.",
)

check_swap_approve_rate_limit = rate_limit(
    max_requests=20,
    window_seconds=60 * 60,
    prefix="swap_approve",
    message="Too many swap approvals. Please try again in an hour.",
)

check_elite_status_rate_limit = rate_limit(
    max_requests=20,
    window_seconds=60 * 60,
    prefix="elite_status",
    message="Muitas consultas de status Elite. Tente novamente em breve.",
)

check_constraints_rate_limit = rate_limit(
    max_requests=30,
    window_seconds=60 * 60,
    prefix="swap_constraints",
    message="Muitas consultas de restrições. Tente novamente em breve.",
)
