"""Server-side CSRF token issuance and validation for cookie sessions."""

import hashlib
import hmac
import json
import logging
import secrets
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse

from fastapi import HTTPException, Request, Response, status

from core.cache import get_sync_redis_client
from core.config import settings
from core.monitoring import metrics, security_dependency_unavailable_alert

logger = logging.getLogger(__name__)

CSRF_COOKIE_NAME = "sl_academy_csrf"
CSRF_HEADER_NAME = "X-CSRF-Token"


class CSRFDependencyUnavailable(RuntimeError):
    """Raised when the server-side CSRF store cannot be consulted."""


def _now() -> int:
    return int(datetime.now(timezone.utc).timestamp())


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _csrf_key(session: dict) -> str:
    session_id = str(session.get("session_id") or "")
    if not session_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_SESSION_INVALID", "message": "Session is invalid"},
        )
    return f"csrf:session:{session_id}"


def _redis_or_raise():
    try:
        client = get_sync_redis_client()
    except Exception as exc:
        security_dependency_unavailable_alert("csrf", exc)
        raise CSRFDependencyUnavailable("CSRF store unavailable") from exc
    if client is None:
        security_dependency_unavailable_alert("csrf", None)
        raise CSRFDependencyUnavailable("CSRF store unavailable")
    return client


def _load_record(session: dict) -> Optional[dict]:
    client = _redis_or_raise()
    try:
        raw = client.get(_csrf_key(session))
    except Exception as exc:
        security_dependency_unavailable_alert("csrf", exc)
        raise CSRFDependencyUnavailable("CSRF store unavailable") from exc
    if raw is None:
        return None
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8")
    try:
        record = json.loads(str(raw))
    except (TypeError, ValueError) as exc:
        logger.warning(
            "Invalid CSRF store record.", extra={"error_type": type(exc).__name__}
        )
        return None
    return record if isinstance(record, dict) else None


def _store_record(session: dict, record: dict) -> None:
    client = _redis_or_raise()
    try:
        client.setex(
            _csrf_key(session), settings.csrf_token_ttl_seconds, json.dumps(record)
        )
    except Exception as exc:
        security_dependency_unavailable_alert("csrf", exc)
        raise CSRFDependencyUnavailable("CSRF store unavailable") from exc


def _set_cookie(response: Response, token: str) -> None:
    is_prod = settings.environment == "production"
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=token,
        max_age=settings.csrf_token_ttl_seconds,
        httponly=True,
        secure=is_prod,
        samesite="none" if is_prod else "lax",
        path="/",
    )


def _record_matches_session(record: dict, session: dict) -> bool:
    """Bind a stored token record to the exact encrypted session metadata."""
    session_id = str(session.get("session_id") or "")
    if not session_id or str(record.get("session_id") or "") != session_id:
        return False

    record_jti = str(record.get("jti") or "")
    session_jti = str(session.get("jti") or "")
    return bool(record_jti == session_jti) if record_jti or session_jti else True


def _issued_at_age(value: object) -> Optional[int]:
    try:
        issued_at = int(value)
    except (TypeError, ValueError):
        return None
    return max(0, _now() - issued_at)


def issue_csrf_token(
    session: dict,
    response: Response,
    *,
    rotate: bool = True,
) -> str:
    """Issue a token and retain only its hash in the shared store."""
    # Rotation keeps exactly one previous hash so concurrent browser requests
    # can finish during the configured grace window.
    previous = _load_record(session) if rotate else None
    token = secrets.token_urlsafe(32)
    now = _now()
    record = {
        "session_id": str(session.get("session_id") or ""),
        "jti": str(session.get("jti") or "") or None,
        "current_hash": _token_hash(token),
        "current_issued_at": now,
        "previous_hash": previous.get("current_hash") if previous else None,
        "previous_issued_at": previous.get("current_issued_at") if previous else None,
    }
    _store_record(session, record)
    _set_cookie(response, token)
    return token


def _raise_csrf(code: str, message: str) -> None:
    metrics.increment("csrf_rejected")
    logger.warning(
        "CSRF request rejected.",
        extra={"csrf_code": code, "csrf_reason": message},
    )
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={"code": code, "message": message},
    )


def validate_csrf_token(session: dict, token: Optional[str]) -> None:
    """Validate the header token against the current session record."""
    if not token:
        _raise_csrf("CSRF_REJECTED", "CSRF token is required")
    record = _load_record(session)
    if not record:
        _raise_csrf("CSRF_TOKEN_EXPIRED", "CSRF token expired")
    if not _record_matches_session(record, session):
        _raise_csrf("CSRF_REJECTED", "CSRF token is invalid")

    presented_hash = _token_hash(token)
    current_hash = str(record.get("current_hash") or "")
    if current_hash and hmac.compare_digest(presented_hash, current_hash):
        current_age = _issued_at_age(record.get("current_issued_at"))
        if current_age is None or current_age > settings.csrf_token_ttl_seconds:
            _raise_csrf("CSRF_TOKEN_EXPIRED", "CSRF token expired")
        return

    previous_hash = str(record.get("previous_hash") or "")
    previous_issued_at = record.get("previous_issued_at")
    if previous_hash and previous_issued_at:
        age = _issued_at_age(previous_issued_at)
        if age is None:
            age = settings.csrf_previous_token_grace_seconds + 1
        if hmac.compare_digest(presented_hash, previous_hash):
            if age <= settings.csrf_previous_token_grace_seconds:
                return
            _raise_csrf("CSRF_TOKEN_EXPIRED", "CSRF token expired")

    _raise_csrf("CSRF_REJECTED", "CSRF token is invalid")


def _origin_from_header(value: str) -> str:
    parsed = urlparse(value)
    return f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme else value.rstrip("/")


def validate_mutation_source(
    request: Request,
    session: Optional[dict] = None,
    *,
    require_token: bool = False,
) -> None:
    """Validate origin and CSRF for cookie-authenticated browser mutations."""
    origin = request.headers.get("origin") or None
    referer = request.headers.get("referer") or None
    # An explicit Origin always wins. Referer is only a fallback when Origin
    # is absent, so an external Origin cannot be masked by a valid Referer.
    source = origin if origin is not None else referer
    if not source:
        _raise_csrf("CSRF_REJECTED", "Request origin is required")
    source_origin = _origin_from_header(source)
    if source_origin not in settings.csrf_allowed_origins_list:
        _raise_csrf("CSRF_REJECTED", "Request origin is not allowed")

    cookie_session = request.cookies.get("sl_academy_session")
    if require_token:
        cookie_session = cookie_session or "required"
    if cookie_session:
        active_session = session or getattr(request.state, "session", None)
        if not active_session:
            # A cookie without a usable session is an authentication failure, not
            # an origin/CSRF failure. It must stay 401 so the browser client can
            # recognize the dead session and restart the login flow.
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={
                    "code": "AUTH_SESSION_INVALID",
                    "message": "Session is invalid",
                },
            )
        try:
            validate_csrf_token(active_session, request.headers.get(CSRF_HEADER_NAME))
        except CSRFDependencyUnavailable as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "code": "DEPENDENCY_UNAVAILABLE",
                    "message": "CSRF store unavailable",
                },
            ) from exc


def require_csrf(request: Request) -> None:
    """FastAPI-compatible guard for routes that always use browser cookies."""
    validate_mutation_source(request, getattr(request.state, "session", None))
