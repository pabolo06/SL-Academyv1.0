"""Stable, non-sensitive HTTP error responses and request correlation."""

import logging
from typing import Any
from uuid import uuid4

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

logger = logging.getLogger(__name__)


_DETAIL_CODE_MAP = {
    "Not authenticated": "AUTH_SESSION_INVALID",
    "Session expired": "AUTH_SESSION_INVALID",
    "AUTH_SESSION_INVALID": "AUTH_SESSION_INVALID",
    "AUTH_SESSION_REVOKED": "AUTH_SESSION_REVOKED",
    "AUTH_JWT_INVALID": "AUTH_JWT_INVALID",
    "AUTH_JWT_EXPIRED": "AUTH_JWT_INVALID",
    "AUTH_JWT_CLAIMS_INVALID": "AUTH_JWT_INVALID",
    "SESSION_DEPENDENCY_UNAVAILABLE": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
    "SESSION_REVOCATION_UNAVAILABLE": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
    "SESSION_STORAGE_UNAVAILABLE": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
    "LOGIN_RATE_LIMIT_UNAVAILABLE": "RATE_LIMITER_UNAVAILABLE",
    "RATE_LIMIT_UNAVAILABLE": "RATE_LIMITER_UNAVAILABLE",
    "CSRF_DEPENDENCY_UNAVAILABLE": "CSRF_STORAGE_UNAVAILABLE",
    "DEPENDENCY_UNAVAILABLE": "CSRF_STORAGE_UNAVAILABLE",
    "CSRF_STORAGE_UNAVAILABLE": "CSRF_STORAGE_UNAVAILABLE",
    "IDEMPOTENCY_KEY_REQUIRED": "REQUEST_VALIDATION_ERROR",
    "IDEMPOTENCY_KEY_TOO_LONG": "REQUEST_VALIDATION_ERROR",
    "ai_metadata_timeout": "ai_queue_timeout",
    "ai_queue_timeout": "ai_queue_timeout",
    "AI_VALIDATION_TIMEOUT": "ai_validation_timeout",
    "AI_METADATA_TIMEOUT": "ai_queue_timeout",
    "AI_QUEUE_TIMEOUT": "ai_queue_timeout",
    "ai_status_timeout": "AI_QUEUE_UNAVAILABLE",
}

_ALLOWED_CODES_BY_STATUS = {
    400: {
        "REQUEST_VALIDATION_ERROR",
        "invalid_request",
    },
    408: {
        "ai_validation_timeout",
    },
    401: {
        "AUTH_SESSION_INVALID",
        "AUTH_SESSION_REVOKED",
        "AUTH_JWT_INVALID",
    },
    403: {"AUTH_FORBIDDEN", "CSRF_REJECTED", "CSRF_TOKEN_EXPIRED"},
    404: {"RESOURCE_NOT_FOUND", "not_found"},
    409: {
        "OPERATION_PENDING",
        "REVOCATION_INCONSISTENT",
        "IDEMPOTENCY_KEY_REUSED",
        "ACCOUNT_DELETION_IN_PROGRESS",
        "user_already_active",
        "resend_in_progress",
        "resend_reconciliation_required",
        "idempotency_in_progress",
        "PREVIEW_DIVERGED",
        "IMPORT_OPERATION_PENDING",
    },
    422: {
        "REQUEST_VALIDATION_ERROR",
        "EXPORT_ROW_LIMIT_EXCEEDED",
    },
    429: {"RATE_LIMITED", "quota_exceeded", "resend_rate_limit_exceeded"},
    410: {"PREVIEW_RECEIPT_EXPIRED"},
    503: {
        "AUTH_SESSION_REVOCATION_UNAVAILABLE",
        "AUTH_PROFILE_LOOKUP_UNAVAILABLE",
        "RATE_LIMITER_UNAVAILABLE",
        "CSRF_STORAGE_UNAVAILABLE",
        "ai_queue_timeout",
        "AI_QUEUE_UNAVAILABLE",
        "ACCOUNT_DELETION_REVOCATION_FAILED",
        "ACCOUNT_DELETION_OPERATION_UNAVAILABLE",
        "ACCOUNT_DELETION_CLEANUP_FAILED",
        "ACCOUNT_DELETION_AUTH_FAILED",
        "PURGE_DEPENDENCY_UNAVAILABLE",
        "dependency_unavailable",
    },
}

_LOGIN_VALIDATION_BAD_REQUEST_PATHS = {
    "/api/auth/login",
    "/api/auth/login/medico",
    "/api/auth/login/gestor",
}


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Attach a request id and return it in every response."""

    async def dispatch(self, request: Request, call_next):
        request_id = str(uuid4())
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response


def _message_for_status(status_code: int) -> str:
    return {
        400: "The request is invalid",
        408: "The AI validation operation timed out",
        401: "Authentication is required",
        403: "Access denied",
        404: "Resource not found",
        409: "The request conflicts with the current resource state",
        422: "The request contains invalid fields",
        429: "Too many requests",
        503: "A required service is temporarily unavailable",
    }.get(status_code, "An internal error occurred")


def _detail_parts(status_code: int, detail: Any) -> tuple[str, str, Any | None]:
    supplied_code = ""
    supplied_message = ""
    extras = None
    if isinstance(detail, dict):
        supplied_code = str(detail.get("code") or "").strip()
        supplied_message = str(detail.get("message") or "").strip()
        extras = detail.get("errors")
    if isinstance(detail, str):
        supplied_code = detail
        supplied_message = detail

    code = _DETAIL_CODE_MAP.get(supplied_code, supplied_code)
    if status_code in (400, 422) and code not in _ALLOWED_CODES_BY_STATUS[status_code]:
        code = "REQUEST_VALIDATION_ERROR"
    elif status_code == 404 and code not in _ALLOWED_CODES_BY_STATUS[404]:
        code = "RESOURCE_NOT_FOUND"
    elif status_code == 429 and code not in _ALLOWED_CODES_BY_STATUS[429]:
        code = "RATE_LIMITED"
    elif status_code == 500:
        code = "INTERNAL_ERROR"
    elif status_code == 401 and code not in _ALLOWED_CODES_BY_STATUS[401]:
        code = "AUTH_SESSION_INVALID"
    elif status_code == 403 and code not in _ALLOWED_CODES_BY_STATUS[403]:
        code = "AUTH_FORBIDDEN"
    elif status_code == 409 and code not in _ALLOWED_CODES_BY_STATUS[409]:
        code = "OPERATION_PENDING"
    elif status_code == 503 and code not in _ALLOWED_CODES_BY_STATUS[503]:
        code = "AUTH_SESSION_REVOCATION_UNAVAILABLE"

    # Do not reflect arbitrary exception text. Messages supplied by controlled
    # domain errors are retained only for the codes explicitly allowed above.
    # Exception objects and arbitrary non-structured values never reach the
    # public response. String details are explicit HTTPException messages from
    # route code and remain available for useful conflict/validation feedback.
    message = supplied_message if isinstance(detail, (dict, str)) else ""
    if code not in _ALLOWED_CODES_BY_STATUS.get(status_code, set()):
        message = ""
    return (
        code or f"HTTP_{status_code}",
        message or _message_for_status(status_code),
        extras,
    )


def normalize_error_code(status_code: int, detail: Any) -> str:
    """Return the public error code without exposing the original detail."""
    return _detail_parts(status_code, detail)[0]


def _response(
    request: Request, status_code: int, detail: Any, headers: dict | None = None
):
    code, message, errors = _detail_parts(status_code, detail)
    body_detail: dict[str, Any] = {"code": code, "message": message}
    if errors is not None:
        body_detail["errors"] = errors
    response_headers = dict(headers or {})
    request_id = getattr(request.state, "request_id", str(uuid4()))
    response_headers["X-Request-ID"] = request_id
    return JSONResponse(
        status_code=status_code,
        content={"detail": body_detail, "request_id": request_id},
        headers=response_headers,
    )


async def http_exception_handler(request: Request, exc: HTTPException):
    return _response(request, exc.status_code, exc.detail, exc.headers)


async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = [
        {
            "field": ".".join(
                str(item) for item in error.get("loc", []) if item != "body"
            ),
            "message": str(error.get("msg") or "Invalid value"),
            "type": str(error.get("type") or "validation_error"),
        }
        for error in exc.errors()
    ]
    status_code = (
        400 if request.url.path in _LOGIN_VALIDATION_BAD_REQUEST_PATHS else 422
    )
    return _response(
        request,
        status_code,
        {"code": "REQUEST_VALIDATION_ERROR", "errors": errors},
    )


async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.error(
        "Unhandled application error.",
        extra={"error_type": type(exc).__name__},
    )
    return _response(request, 500, {"code": "INTERNAL_ERROR"})
