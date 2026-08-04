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
        logger.warning("Invalid CSRF store record.", extra={"error_type": type(exc).__name__})
        return None
    return record if isinstance(record, dict) else None


def _store_record(session: dict, record: dict) -> None:
    client = _redis_or_raise()
    try:
        client.setex(_csrf_key(session), settings.csrf_token_ttl_seconds, json.dumps(record))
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


def issue_csrf_token(
    session: dict,
    response: Response,
    *,
    rotate: bool = True,
) -> str:
    """Issue a token and retain only its hash in the shared store."""
    # Rotation keeps exactly one previous hash so concurrent browser requests
    # can finish during the configured grace window.
    previous = _load_record(session)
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
    if record.get("session_id") != str(session.get("session_id") or ""):
        _raise_csrf("CSRF_REJECTED", "CSRF token is invalid")
    record_jti = record.get("jti")
    session_jti = session.get("jti")
    if record_jti and session_jti and record_jti != session_jti:
        _raise_csrf("CSRF_REJECTED", "CSRF token is invalid")

    presented_hash = _token_hash(token)
    current_hash = str(record.get("current_hash") or "")
    if current_hash and hmac.compare_digest(presented_hash, current_hash):
        return

    previous_hash = str(record.get("previous_hash") or "")
    previous_issued_at = record.get("previous_issued_at")
    if previous_hash and previous_issued_at:
        try:
            age = _now() - int(previous_issued_at)
        except (TypeError, ValueError):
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
    origin = request.headers.get("origin")
    referer = request.headers.get("referer")
    source = origin or referer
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
            _raise_csrf("AUTH_SESSION_INVALID", "Session is invalid")
        try:
            validate_csrf_token(active_session, request.headers.get(CSRF_HEADER_NAME))
        except CSRFDependencyUnavailable as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "DEPENDENCY_UNAVAILABLE", "message": "CSRF store unavailable"},
            ) from exc


def require_csrf(request: Request) -> None:
    """FastAPI-compatible guard for routes that always use browser cookies."""
    validate_mutation_source(request, getattr(request.state, "session", None))
