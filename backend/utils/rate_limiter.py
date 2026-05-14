"""
SL Academy Platform - Rate Limiting
Simple in-memory rate limiter for API endpoints
"""

import asyncio
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, Tuple

from fastapi import HTTPException, Request, status

from core.config import settings


class RateLimiter:
    """In-memory rate limiter with sliding window"""

    def __init__(self):
        # Store: {identifier: [(timestamp, count)]}
        self._requests: Dict[str, list] = defaultdict(list)
        self._lock = asyncio.Lock()

    async def check_rate_limit(
        self, identifier: str, max_requests: int, window_seconds: int
    ) -> Tuple[bool, int]:
        """
        Check if request is within rate limit
        Returns: (is_allowed, retry_after_seconds)
        """
        async with self._lock:
            now = datetime.now(timezone.utc)
            window_start = now - timedelta(seconds=window_seconds)

            # Clean old requests
            self._requests[identifier] = [
                req_time for req_time in self._requests[identifier] if req_time > window_start
            ]

            # Check limit
            current_count = len(self._requests[identifier])

            if current_count >= max_requests:
                # Calculate retry after
                oldest_request = min(self._requests[identifier])
                retry_after = int(
                    (oldest_request + timedelta(seconds=window_seconds) - now).total_seconds()
                )
                return False, max(retry_after, 1)

            # Add current request
            self._requests[identifier].append(now)
            return True, 0

    async def cleanup_old_entries(self, max_age_hours: int = 24) -> None:
        """Cleanup old entries to prevent memory leak"""
        async with self._lock:
            cutoff = datetime.now(timezone.utc) - timedelta(hours=max_age_hours)

            for identifier in list(self._requests.keys()):
                self._requests[identifier] = [
                    req_time for req_time in self._requests[identifier] if req_time > cutoff
                ]

                if not self._requests[identifier]:
                    del self._requests[identifier]


# Global rate limiter instance
rate_limiter = RateLimiter()


def _get_client_ip(request: Request) -> str:
    """Extract real client IP respecting X-Forwarded-For from proxies (Railway, Vercel)"""
    forwarded_for = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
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
        window_seconds: Sliding window duration in seconds.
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

            session = getattr(request.state, "session", None) or session_manager.get_session(
                request
            )
            if not session:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Not authenticated",
                )
            identifier = f"{prefix}:{session['user_id']}"

        is_allowed, retry_after = await rate_limiter.check_rate_limit(
            identifier=identifier,
            max_requests=max_requests,
            window_seconds=window_seconds,
        )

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
