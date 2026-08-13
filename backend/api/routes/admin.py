"""
SL Academy Platform - Admin Routes
Handles administrative operations like purging deleted records and user management
"""

import json
import logging
from datetime import datetime, timezone
from typing import Literal, Optional, Self
from urllib.parse import parse_qs, quote, urlencode, urlparse
from uuid import UUID

import httpx
from fastapi import (
    APIRouter,
    Body,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    ValidationError,
    model_validator,
)
from supabase import Client

from core.cache import CacheDependencyUnavailable, get_cache_stats
from core.config import settings
from core.database import get_admin_db, get_db
from middleware.auth import require_role
from services.admin_supabase import get_admin_supabase
from services.invite_resend_service import InviteResendError, invite_resend_service
from utils.purge_deleted import PurgeDependencyUnavailable, purge_service
from utils.csrf import validate_mutation_source
from utils.session import session_manager

logger = logging.getLogger(__name__)


def _raise_admin_dependency_unavailable(operation: str, exc: Exception) -> None:
    """Convert administrative dependency failures into a stable 503 response."""
    logger.error(
        "Administrative dependency unavailable.",
        extra={"operation": operation, "error_type": type(exc).__name__},
    )
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail={
            "code": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
            "message": "A required service is temporarily unavailable",
        },
        headers={
            "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
        },
    ) from exc


class InviteUserRequest(BaseModel):
    email: str
    full_name: str
    role: str  # 'manager' | 'doctor'


class UpdateUserRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: Optional[str] = None
    role: Optional[str] = None
    is_focal_point: Optional[bool] = None

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> Self:
        for field_name in self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null")
        return self


class PurgeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: StrictBool = False


class PurgeResponse(BaseModel):
    """Stable response shared by both destructive purge aliases."""

    model_config = ConfigDict(extra="forbid")

    dry_run: bool
    total_purged: int = Field(ge=0)
    purged_by_table: dict[str, int]


class EmptyInviteResendRequest(BaseModel):
    """The resend endpoint accepts only an empty JSON object."""

    model_config = ConfigDict(extra="forbid")


class InviteResendStatusResponse(BaseModel):
    """Legacy strict model retained for callers that require a completed link."""

    model_config = ConfigDict(extra="forbid")

    user_id: UUID
    status: Literal["released", "processing", "completed", "ambiguous"]
    invite_link: Optional[str] = None

    @model_validator(mode="after")
    def validate_link_for_status(self) -> Self:
        if self.status == "completed" and not self.invite_link:
            raise ValueError(
                "completed status requires a link from the original response"
            )
        if self.status != "completed" and self.invite_link is not None:
            raise ValueError("invite link is only available for completed status")
        return self


class InviteResendStatusPublicResponse(BaseModel):
    """Status contract that exposes a recovered link only for completed operations."""

    model_config = ConfigDict(extra="forbid")

    user_id: UUID
    status: Literal["released", "processing", "completed", "ambiguous"]
    invite_link: Optional[str] = None

    @model_validator(mode="after")
    def reject_link_for_non_completed_status(self) -> Self:
        if self.status != "completed" and self.invite_link is not None:
            raise ValueError("invite link is only available for completed status")
        return self


def _require_invite_resend_idempotency(key: Optional[str]) -> str:
    if not key or not key.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "invalid_request",
                "message": "Idempotency-Key é obrigatória.",
            },
        )
    if len(key) > 255:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "invalid_request",
                "message": "Idempotency-Key excede 255 caracteres.",
            },
        )
    return key


def _invite_resend_error(exc: InviteResendError) -> HTTPException:
    headers = {}
    if exc.retry_after_seconds is not None and exc.retry_after_seconds > 0:
        headers["Retry-After"] = str(exc.retry_after_seconds)
    message = (
        "O usuário convidado não foi encontrado."
        if exc.code == "not_found"
        else exc.message
    )
    return HTTPException(
        status_code=exc.status_code,
        detail={"code": exc.code, "message": message},
        headers=headers or None,
    )


router = APIRouter()


def _get_purge_hospital_id(current_user: dict) -> str:
    """Return the canonical tenant id from the authoritative session."""
    raw_hospital_id = current_user.get("hospital_id")
    try:
        return str(UUID(str(raw_hospital_id)))
    except (AttributeError, TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "AUTH_FORBIDDEN",
                "message": "A valid hospital is required",
            },
        ) from exc


def _require_purge_confirmation(dry_run: bool, body: Optional[PurgeRequest]) -> None:
    """Require an explicit JSON confirmation only for permanent execution."""
    if dry_run or (body is not None and body.confirm is True):
        return
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail={
            "code": "REQUEST_VALIDATION_ERROR",
            "message": "confirm=true is required for destructive execution",
            "errors": [
                {
                    "field": "confirm",
                    "message": "confirm must be true when dry_run is false",
                    "type": "value_error",
                }
            ],
        },
    )


def _require_purge_access(
    request: Request,
    current_user: Optional[dict] = Depends(require_role("manager")),
) -> dict:
    """Run every purge security check before FastAPI reads the request body."""
    # The fallback keeps this dependency directly callable in focused unit tests;
    # FastAPI injects the authoritative session in normal request handling.
    if not isinstance(current_user, dict):
        current_user = require_role("manager")(request)
    validate_mutation_source(request, current_user, require_token=True)
    _get_purge_hospital_id(current_user)
    return current_user


def _raise_purge_body_validation(
    message: str, errors: Optional[list[dict]] = None
) -> None:
    """Raise the stable validation envelope used by administrative requests."""
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail={
            "code": "REQUEST_VALIDATION_ERROR",
            "message": message,
            "errors": errors or [],
        },
    )


async def _parse_purge_body(
    request: Request,
    _current_user: dict = Depends(_require_purge_access),
) -> Optional[PurgeRequest]:
    """Parse the optional JSON body only after purge access is authorized."""
    raw_body = await request.body()
    if not raw_body.strip():
        return None

    content_type = (
        request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    )
    if content_type != "application/json" and not content_type.endswith("+json"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "CSRF_REJECTED",
                "message": "Purge requests must use a JSON body",
            },
        )

    try:
        parsed_body = json.loads(raw_body)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "CSRF_REJECTED",
                "message": "Purge requests must use a JSON body",
            },
        ) from exc

    if not isinstance(parsed_body, dict):
        _raise_purge_body_validation("Purge request body must be a JSON object")

    try:
        return PurgeRequest.model_validate(parsed_body)
    except ValidationError as exc:
        errors = [
            {
                "field": ".".join(str(part) for part in error["loc"]),
                "message": error["msg"],
                "type": error["type"],
            }
            for error in exc.errors()
        ]
        _raise_purge_body_validation("Invalid purge request body", errors)

    return None


async def _load_auth_users_by_id(user_ids: list[str]) -> dict[str, dict]:
    """Load Auth records for profiles already scoped to the manager's hospital."""
    admin_svc = get_admin_supabase()
    service_key = admin_svc.supabase_key
    auth_users: dict[str, dict] = {}
    server_errors: list[httpx.HTTPStatusError] = []
    healthy_responses = 0

    async with httpx.AsyncClient(timeout=30.0) as client:
        for user_id in dict.fromkeys(str(user_id) for user_id in user_ids):
            response = await client.get(
                f"{settings.supabase_url}/auth/v1/admin/users/{quote(user_id, safe='')}",
                headers={
                    "apikey": service_key,
                    "Authorization": f"Bearer {service_key}",
                },
            )

            if response.status_code == status.HTTP_404_NOT_FOUND:
                healthy_responses += 1
                continue
            if response.status_code >= status.HTTP_500_INTERNAL_SERVER_ERROR:
                try:
                    response.raise_for_status()
                except httpx.HTTPStatusError as exc:
                    server_errors.append(exc)
                continue

            response.raise_for_status()
            healthy_responses += 1
            user = response.json()
            if isinstance(user, dict):
                auth_users[user_id] = user

    if server_errors and healthy_responses == 0:
        raise server_errors[0]
    if server_errors:
        logger.warning(
            "Skipped unavailable individual Auth records during user listing.",
            extra={"failed_count": len(server_errors)},
        )

    return auth_users


# ─── Invite-link helpers ───────────────────────────────────────────────────────


def _get_invite_base_url() -> str:
    """Resolve the frontend base URL for invite/recovery links.

    Returns:
        ``settings.frontend_url`` if non-empty, otherwise ``settings.site_url``,
        with any trailing slash stripped via ``.rstrip('/')``.
    """
    return (settings.frontend_url or settings.site_url).rstrip("/")


def _sanitize_supabase_invite_link(raw_url: str) -> str:
    """Parse a Supabase ``generate_link`` URL and return a clean frontend invite URL.

    Extracts the ``token`` and ``type`` query parameters from the raw Supabase
    URL and rebuilds the URL using the configured frontend domain.  This ensures
    Supabase-internal URLs are never exposed to API clients.

    Args:
        raw_url: Raw ``action_link`` returned by the Supabase Admin API
            ``/auth/v1/admin/generate_link`` endpoint.

    Returns:
        Sanitized URL in the form
        ``{frontend_url}/auth/accept-invite?token=...&type=...``
        where the query string is constructed with :func:`urllib.parse.urlencode`
        to handle special characters in tokens correctly.

    Raises:
        HTTPException: HTTP 500 if ``token`` is missing from *raw_url* (logged
            with a message identifying the missing parameter).
        HTTPException: HTTP 500 if ``type`` is missing from *raw_url* (logged
            with a **distinct** message to differentiate from the token-missing
            case).  Both cases return the same generic user-facing detail.
    """
    parsed = urlparse(raw_url)
    qs = parse_qs(parsed.query)

    token_list = qs.get("token")
    if not token_list or not token_list[0]:
        logger.error(
            "Supabase invite link is missing required 'token' parameter — "
            "cannot construct sanitized invite URL"
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Erro ao processar o convite. Tente novamente ou contate o suporte.",
        )

    type_list = qs.get("type")
    if not type_list or not type_list[0]:
        logger.error(
            "Supabase invite link is missing required 'type' parameter — "
            "link type could not be determined for invite URL reconstruction"
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Erro ao processar o convite. Tente novamente ou contate o suporte.",
        )

    base = _get_invite_base_url()
    return f"{base}/auth/accept-invite?{urlencode({'token': token_list[0], 'type': type_list[0]})}"


@router.get("/users", status_code=status.HTTP_200_OK)
async def list_users(
    team_id: Optional[UUID] = Query(default=None),
    current_user: dict = Depends(require_role("manager")),
):
    """List users in the same hospital, optionally filtered by primary team."""
    # Use service client to bypass RLS for admin listing
    svc = get_admin_db()
    hospital_id = current_user["hospital_id"]

    primary_teams_by_doctor = _load_primary_teams_by_doctor(
        db=svc,
        hospital_id=hospital_id,
        team_id=str(team_id) if team_id else None,
    )

    if team_id and not primary_teams_by_doctor:
        return []

    query = (
        svc.from_("profiles")
        .select(
            "id, full_name, role, is_focal_point, created_at, activated_at, deleted_at, hospital_id"
        )
        .eq("hospital_id", hospital_id)
    )
    if team_id:
        query = query.eq("role", "doctor").in_(
            "id", sorted(primary_teams_by_doctor.keys())
        )

    response = query.order("created_at", desc=False).execute()
    users = response.data or []
    auth_users_by_id = await _load_auth_users_by_id([str(user["id"]) for user in users])

    return [
        {
            **user,
            "email": auth_users_by_id.get(user["id"], {}).get("email"),
            "activation_status": "active" if user.get("activated_at") else "pending",
            "last_sign_in_at": auth_users_by_id.get(user["id"], {}).get(
                "last_sign_in_at"
            ),
            "is_active": not bool(user.get("deleted_at")),
            "primary_team": primary_teams_by_doctor.get(user["id"])
            if user.get("role") == "doctor" and not user.get("deleted_at")
            else None,
        }
        for user in users
    ]


def _load_primary_teams_by_doctor(
    db: Client,
    hospital_id: str,
    team_id: Optional[str] = None,
) -> dict[str, dict]:
    """Return active primary team data keyed by doctor id for one hospital."""
    if team_id:
        team_check = (
            db.table("hospital_teams")
            .select("id")
            .eq("id", team_id)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        if not team_check.data:
            return {}

    query = (
        db.table("doctor_team_assignments")
        .select("doctor_id, team_id")
        .eq("hospital_id", hospital_id)
        .eq("is_primary", True)
        .is_("ended_at", "null")
    )
    if team_id:
        query = query.eq("team_id", team_id)

    assignments = query.execute().data or []
    if not assignments:
        return {}

    team_ids = sorted({row["team_id"] for row in assignments})
    teams = (
        db.table("hospital_teams")
        .select("id, name, description, is_active")
        .eq("hospital_id", hospital_id)
        .is_("deleted_at", "null")
        .in_("id", team_ids)
        .execute()
    )
    teams_by_id = {row["id"]: row for row in teams.data or []}

    return {
        row["doctor_id"]: teams_by_id[row["team_id"]]
        for row in assignments
        if row["team_id"] in teams_by_id
    }


@router.post("/purge", response_model=PurgeResponse, status_code=status.HTTP_200_OK)
@router.post(
    "/purge-deleted", response_model=PurgeResponse, status_code=status.HTTP_200_OK
)
async def purge_deleted_records(
    request: Request,
    current_user: dict = Depends(_require_purge_access),
    body: Optional[PurgeRequest] = Depends(_parse_purge_body),
    dry_run: bool = Query(
        False, description="If true, only count records without deleting"
    ),
    db: Client = Depends(get_db),
):
    """
    Permanently purge soft-deleted records older than 90 days (manager only)

    - **dry_run**: If true, only count records without actually deleting them

    This operation permanently removes records that have been soft-deleted
    for more than 90 days. Use dry_run=true to preview what would be deleted.

    Returns summary with count of purged records per table.
    """
    hospital_id = _get_purge_hospital_id(current_user)
    _require_purge_confirmation(dry_run, body)
    try:
        result = await purge_service.purge_all_tables(
            db=db, hospital_id=hospital_id, dry_run=dry_run
        )
        if result.get("errors"):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "code": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
                    "message": "Purge dependencies are temporarily unavailable",
                },
                headers={
                    "Retry-After": str(
                        settings.rate_limit_unavailable_retry_after_seconds
                    )
                },
            )

        logger.info(
            "Purge operation completed.",
            extra={
                "dry_run": dry_run,
                "total_purged": result["total_purged"],
                "operation": "purge_deleted_records",
            },
        )

        # Log purge operation
        from utils.audit_logger import audit_logger

        await audit_logger.log_event(
            db=db,
            event_type="purge_deleted_records",
            user_id=current_user["user_id"],
            hospital_id=hospital_id,
            details={
                "dry_run": dry_run,
                "total_purged": result["total_purged"],
                "tables_processed": result["tables_processed"],
            },
        )

        return PurgeResponse(
            dry_run=dry_run,
            total_purged=result["total_purged"],
            purged_by_table=result["purged_by_table"],
        )

    except HTTPException:
        raise
    except CacheDependencyUnavailable as exc:
        logger.error(
            "Purge dependency unavailable.",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
                "message": "A required service is temporarily unavailable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    except PurgeDependencyUnavailable as exc:
        logger.error(
            "Purge dependency unavailable.",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "PURGE_DEPENDENCY_UNAVAILABLE",
                "message": "Purge dependencies are temporarily unavailable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    except Exception as exc:
        logger.error(
            "Purge operation failed.",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
                "message": "A required service is temporarily unavailable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc


@router.get("/cache/stats", status_code=status.HTTP_200_OK)
async def get_cache_statistics(current_user: dict = Depends(require_role("manager"))):
    """
    Get Redis cache statistics (manager only)

    Returns cache metrics including:
    - Memory usage
    - Hit/miss rates
    - Connected clients
    - Total keys

    Useful for monitoring cache performance and health.
    """
    try:
        stats = await get_cache_stats()

        logger.info("Cache statistics requested.")

        return stats

    except CacheDependencyUnavailable as exc:
        logger.error(
            "Cache statistics dependency unavailable.",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "AUTH_SESSION_REVOCATION_UNAVAILABLE",
                "message": "A required service is temporarily unavailable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    except Exception as exc:
        logger.error(
            "Cache statistics operation failed.",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"code": "INTERNAL_ERROR", "message": "An internal error occurred"},
        ) from exc


# ─── User Management ──────────────────────────────────────────────────────────


@router.post("/users/invite", status_code=status.HTTP_201_CREATED)
async def invite_user(
    request: InviteUserRequest,
    current_user: dict = Depends(require_role("manager")),
):
    """Invite a new user to the hospital (manager only)"""
    hospital_id = current_user["hospital_id"]

    if request.role not in ("manager", "doctor"):
        raise HTTPException(
            status_code=400, detail="Invalid role. Must be 'manager' or 'doctor'"
        )

    try:
        # Supabase generate_link — creates auth user (if new) and returns the
        # invitation action_link without depending on SMTP delivery.
        _admin_svc = get_admin_supabase()
        _svc_key = _admin_svc.supabase_key
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{settings.supabase_url}/auth/v1/admin/generate_link",
                headers={
                    "apikey": _svc_key,
                    "Authorization": f"Bearer {_svc_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "type": "invite",
                    "email": request.email,
                    "options": {
                        "data": {
                            "full_name": request.full_name,
                            "role": request.role,
                            "hospital_id": hospital_id,
                        },
                        "redirect_to": f"{_get_invite_base_url()}/auth/accept-invite",
                    },
                },
            )

        if resp.status_code not in (200, 201):
            detail = resp.json()
            msg = (detail.get("msg") or detail.get("error_description") or "").lower()

            # If user already registered, try to attach an existing profile to
            # this hospital instead of failing — handles re-invites cleanly.
            if "already" in msg and ("registered" in msg or "exists" in msg):
                _svc = get_admin_db()
                # Look up the auth user by email via admin listUsers
                async with httpx.AsyncClient(timeout=30.0) as client:
                    lookup = await client.get(
                        f"{settings.supabase_url}/auth/v1/admin/users",
                        headers={
                            "apikey": _svc_key,
                            "Authorization": f"Bearer {_svc_key}",
                        },
                        params={"email": request.email},
                    )
                if lookup.status_code == 200:
                    users = lookup.json().get("users", []) or []
                    matched = next(
                        (
                            u
                            for u in users
                            if (u.get("email") or "").lower() == request.email.lower()
                        ),
                        None,
                    )
                    if matched:
                        existing_uid = matched["id"]
                        prof = (
                            _svc.from_("profiles")
                            .select("id, hospital_id, deleted_at")
                            .eq("id", existing_uid)
                            .execute()
                        )
                        if prof.data:
                            row = prof.data[0]
                            if row.get("hospital_id") == hospital_id and not row.get(
                                "deleted_at"
                            ):
                                raise HTTPException(
                                    status_code=400,
                                    detail="Já existe um usuário ativo com este e-mail neste hospital",
                                )
                            if row.get("hospital_id") != hospital_id and not row.get(
                                "deleted_at"
                            ):
                                from utils.audit_logger import audit_logger

                                logger.warning(
                                    "Blocked cross-hospital invite reassignment for active user "
                                    f"{request.email} by {current_user['email']}"
                                )
                                await audit_logger.log_cross_hospital_access(
                                    db=_svc,
                                    user_id=current_user["user_id"],
                                    user_hospital_id=hospital_id,
                                    attempted_hospital_id=row["hospital_id"],
                                    resource="profiles.invite_reassignment",
                                )
                                raise HTTPException(
                                    status_code=status.HTTP_409_CONFLICT,
                                    detail=(
                                        "Este e-mail pertence a um usuário ativo em outro hospital"
                                    ),
                                )
                            # Reassign profile to current hospital
                            _svc.from_("profiles").update(
                                {
                                    "hospital_id": hospital_id,
                                    "full_name": request.full_name,
                                    "role": request.role,
                                    "deleted_at": None,
                                }
                            ).eq("id", existing_uid).execute()
                        else:
                            _svc.from_("profiles").insert(
                                {
                                    "id": existing_uid,
                                    "hospital_id": hospital_id,
                                    "full_name": request.full_name,
                                    "role": request.role,
                                    "is_focal_point": False,
                                }
                            ).execute()
                        # Generate a recovery link so the manager can share
                        # access with the (re-)attached user; sanitize to prevent
                        # Supabase-internal URLs from leaking to clients.
                        recovery_link = ""
                        try:
                            async with httpx.AsyncClient(timeout=30.0) as client:
                                rec = await client.post(
                                    f"{settings.supabase_url}/auth/v1/admin/generate_link",
                                    headers={
                                        "apikey": _svc_key,
                                        "Authorization": f"Bearer {_svc_key}",
                                        "Content-Type": "application/json",
                                    },
                                    json={
                                        "type": "recovery",
                                        "email": request.email,
                                        "options": {
                                            "redirect_to": f"{_get_invite_base_url()}/auth/accept-invite",
                                        },
                                    },
                                )
                            if rec.status_code in (200, 201):
                                raw_recovery = rec.json().get("action_link") or ""
                                if raw_recovery:
                                    recovery_link = _sanitize_supabase_invite_link(
                                        raw_recovery
                                    )
                            else:
                                logger.warning(
                                    "Supabase recovery link generation returned "
                                    f"HTTP {rec.status_code} for user {request.email} "
                                    "— invite_link will be empty"
                                )
                        except HTTPException:
                            # Sanitization failed (missing token or type) — degrade gracefully.
                            logger.warning(
                                f"Could not sanitize recovery link for re-attached "
                                f"user {request.email} — invite_link will be empty"
                            )
                            recovery_link = ""
                        except Exception as _exc:
                            logger.warning(
                                f"Failed to generate recovery link for re-attached user "
                                f"{request.email} ({type(_exc).__name__}) "
                                "— invite_link will be empty"
                            )
                            recovery_link = ""

                        logger.info(
                            f"User {request.email} re-attached to hospital by {current_user['email']}"
                        )
                        return {
                            "status": "reattached",
                            "user_id": existing_uid,
                            "email": request.email,
                            "invite_link": recovery_link,
                        }
                raise HTTPException(
                    status_code=400, detail="Já existe um usuário com este e-mail"
                )

            raise HTTPException(
                status_code=400, detail=detail.get("msg", "Falha ao convidar usuário")
            )

        body = resp.json()
        action_link_raw = body.get("action_link") or ""
        # generate_link nests the user object; older invite endpoints return id at root
        user_obj = body.get("user") or body
        user_id = user_obj.get("id")
        if not user_id:
            raise HTTPException(
                status_code=500, detail="Supabase não retornou ID do usuário"
            )

        # Sanitize: extract token/type from the Supabase URL and reconstruct as
        # a clean frontend URL — prevents internal Supabase URLs from leaking.
        invite_link = _sanitize_supabase_invite_link(action_link_raw)

        # Create profile using service client (bypasses RLS — manager cannot
        # insert a profile row for another user's id via anon/user JWT)
        _svc = get_admin_db()
        existing_profile = (
            _svc.from_("profiles")
            .select("id, hospital_id, deleted_at")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        if existing_profile.data:
            row = existing_profile.data[0]
            if row.get("hospital_id") != hospital_id and not row.get("deleted_at"):
                from utils.audit_logger import audit_logger

                logger.warning(
                    "Blocked cross-hospital invite reassignment for active user "
                    f"{request.email} by {current_user['email']}"
                )
                await audit_logger.log_cross_hospital_access(
                    db=_svc,
                    user_id=current_user["user_id"],
                    user_hospital_id=hospital_id,
                    attempted_hospital_id=row["hospital_id"],
                    resource="profiles.invite_reassignment",
                )
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Este e-mail pertence a um usuário ativo em outro hospital",
                )

        _svc.from_("profiles").upsert(
            {
                "id": user_id,
                "hospital_id": hospital_id,
                "full_name": request.full_name,
                "role": request.role,
                "is_focal_point": False,
                "deleted_at": None,
            },
            on_conflict="id",
        ).execute()

        logger.info("User invitation completed.")
        return {
            "status": "invited",
            "user_id": user_id,
            "email": request.email,
            "invite_link": invite_link,
        }

    except HTTPException:
        raise
    except Exception as exc:
        # Log only type to avoid exposing tokens or sensitive URLs in logs.
        logger.error(
            "User invitation failed.",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"code": "INTERNAL_ERROR", "message": "An internal error occurred"},
        ) from exc


@router.post("/users/{user_id}/resend-invite", status_code=status.HTTP_200_OK)
async def resend_user_invite(
    user_id: UUID,
    request: Request,
    response: Response,
    body: EmptyInviteResendRequest = Body(default_factory=EmptyInviteResendRequest),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    client_hospital_query: Optional[str] = Query(default=None, alias="hospital_id"),
    client_hospital_header: Optional[str] = Header(default=None, alias="hospital_id"),
    current_user: dict = Depends(require_role("manager")),
):
    """Reissue a pending user's recovery link exactly once per operation."""
    del body
    if isinstance(client_hospital_query, str) or isinstance(
        client_hospital_header, str
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "invalid_request",
                "message": "hospital_id must come from the authenticated session.",
            },
        )
    key = _require_invite_resend_idempotency(idempotency_key)
    validate_mutation_source(request, current_user, require_token=True)
    hospital_id = str(current_user.get("hospital_id") or "")
    actor_id = str(current_user.get("user_id") or "")
    if not hospital_id or not actor_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_SESSION_INVALID", "message": "Sessão inválida."},
        )

    try:
        result = await invite_resend_service.resend_invite(
            actor_id=actor_id,
            hospital_id=hospital_id,
            invited_user_id=str(user_id),
            idempotency_key=key,
            sanitize_link=_sanitize_supabase_invite_link,
            request_id=getattr(request.state, "request_id", None),
        )
    except InviteResendError as exc:
        raise _invite_resend_error(exc) from exc

    response.headers["Cache-Control"] = "no-store, private"
    return result


@router.get(
    "/users/{user_id}/resend-invite/status",
    response_model=InviteResendStatusPublicResponse,
    status_code=status.HTTP_200_OK,
)
async def get_resend_user_invite_status(
    user_id: UUID,
    request: Request,
    response: Response,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    client_hospital_query: Optional[str] = Query(default=None, alias="hospital_id"),
    client_hospital_header: Optional[str] = Header(default=None, alias="hospital_id"),
    current_user: dict = Depends(require_role("manager")),
):
    """Read a resend operation without starting another Auth emission."""
    if isinstance(client_hospital_query, str) or isinstance(
        client_hospital_header, str
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "invalid_request",
                "message": "hospital_id must come from the authenticated session.",
            },
        )
    key = _require_invite_resend_idempotency(idempotency_key)
    hospital_id = str(current_user.get("hospital_id") or "")
    actor_id = str(current_user.get("user_id") or "")
    if not hospital_id or not actor_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_SESSION_INVALID", "message": "Sessão inválida."},
        )

    try:
        result = await invite_resend_service.get_resend_status(
            actor_id=actor_id,
            hospital_id=hospital_id,
            invited_user_id=str(user_id),
            idempotency_key=key,
        )
    except InviteResendError as exc:
        raise _invite_resend_error(exc) from exc

    response.headers["Cache-Control"] = "no-store, private"
    return result


@router.patch("/users/{user_id}", status_code=status.HTTP_200_OK)
async def update_user(
    user_id: str,
    request: UpdateUserRequest,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """Update a user profile (manager only, same hospital)"""
    hospital_id = current_user["hospital_id"]

    try:
        check = (
            db.from_("profiles")
            .select("id, hospital_id, full_name, role, is_focal_point")
            .eq("id", user_id)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .maybe_single()
            .execute()
        )
    except Exception as exc:
        _raise_admin_dependency_unavailable("update_user_scope_lookup", exc)
    if not check.data or check.data["hospital_id"] != hospital_id:
        raise HTTPException(status_code=404, detail="User not found")

    current_profile = check.data
    if current_profile.get("role") not in ("manager", "doctor"):
        raise HTTPException(
            status_code=409, detail="User role is not eligible for update"
        )

    updates: dict = {}
    if (
        "full_name" in request.model_fields_set
        and request.full_name != current_profile.get("full_name")
    ):
        updates["full_name"] = request.full_name
    if "role" in request.model_fields_set:
        if request.role not in ("manager", "doctor"):
            raise HTTPException(status_code=400, detail="Invalid role")
        if request.role != current_profile.get("role"):
            updates["role"] = request.role
    if (
        "is_focal_point" in request.model_fields_set
        and request.is_focal_point != current_profile.get("is_focal_point")
    ):
        updates["is_focal_point"] = request.is_focal_point

    if not updates:
        raise HTTPException(status_code=400, detail="No updates provided")

    try:
        admin_db = get_admin_db()
    except Exception as exc:
        _raise_admin_dependency_unavailable("update_user_admin_client", exc)

    if "role" in updates:
        try:
            session_manager.revoke_user_sessions(user_id, reason="role_changed")
        except Exception as exc:
            _raise_admin_dependency_unavailable("update_user_session_revocation", exc)

    try:
        update_query = (
            admin_db.from_("profiles")
            .update(updates)
            .eq("id", user_id)
            .eq("hospital_id", hospital_id)
            .eq("role", current_profile["role"])
        )
        update_response = update_query.execute()
    except Exception as exc:
        _raise_admin_dependency_unavailable("update_user_write", exc)

    if not update_response.data:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="User changed concurrently; retry the operation",
        )

    logger.info(
        "Administrative user update completed.", extra={"fields": sorted(updates)}
    )
    return {"status": "updated", "user_id": user_id}


@router.get("/stats/users", status_code=status.HTTP_200_OK)
async def get_hospital_user_stats(
    current_user: dict = Depends(require_role("manager")),
):
    """Return aggregate user counts for the manager's hospital."""
    hospital_id = current_user["hospital_id"]
    try:
        svc = get_admin_db()
        rows = (
            svc.from_("profiles")
            .select("role, is_focal_point")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
    except Exception as exc:
        _raise_admin_dependency_unavailable("get_hospital_user_stats", exc)

    data = rows.data or []
    return {
        "total": len(data),
        "doctors": sum(1 for r in data if r["role"] == "doctor"),
        "managers": sum(1 for r in data if r["role"] == "manager"),
        "focal_points": sum(1 for r in data if r.get("is_focal_point")),
    }


@router.get("/stats/users/{user_id}", status_code=status.HTTP_200_OK)
async def get_user_activity_stats(
    user_id: str,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """Return activity counts (doubts, test_attempts, micro_learning_tasks) for a specific user."""
    hospital_id = current_user["hospital_id"]
    # Verify the user belongs to the manager's hospital
    check = (
        db.from_("profiles")
        .select("hospital_id")
        .eq("id", user_id)
        .is_("deleted_at", "null")
        .maybe_single()
        .execute()
    )
    if not check.data or check.data["hospital_id"] != hospital_id:
        raise HTTPException(status_code=404, detail="User not found")

    doubts_resp = (
        db.table("doubts")
        .select("id", count="exact")
        .eq("profile_id", user_id)
        .execute()
    )
    attempts_resp = (
        db.table("test_attempts")
        .select("id", count="exact")
        .eq("profile_id", user_id)
        .execute()
    )
    tasks_resp = (
        db.table("micro_learning_tasks")
        .select("id", count="exact")
        .eq("doctor_id", user_id)
        .execute()
    )

    return {
        "doubts_count": doubts_resp.count or 0,
        "attempts_count": attempts_resp.count or 0,
        "tasks_count": tasks_resp.count or 0,
    }


@router.delete("/users/{user_id}", status_code=status.HTTP_200_OK)
async def delete_user(
    user_id: str,
    current_user: dict = Depends(require_role("manager")),
):
    """Soft-delete a user (manager only, same hospital, cannot delete self)"""
    hospital_id = current_user["hospital_id"]

    if user_id == current_user["user_id"]:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")

    # Service-role client: tenancy enforced server-side via current_user
    try:
        svc = get_admin_db()
        check = (
            svc.from_("profiles")
            .select("hospital_id, deleted_at")
            .eq("id", user_id)
            .eq("hospital_id", hospital_id)
            .execute()
        )
    except Exception as exc:
        _raise_admin_dependency_unavailable("delete_user_scope_lookup", exc)
    if not check.data:
        raise HTTPException(status_code=404, detail="User not found")
    row = check.data[0]
    if row["hospital_id"] != hospital_id:
        raise HTTPException(status_code=404, detail="User not found")
    if row.get("deleted_at"):
        raise HTTPException(status_code=400, detail="User already deleted")

    try:
        svc.from_("profiles").update(
            {"deleted_at": datetime.now(timezone.utc).isoformat()}
        ).eq("id", user_id).execute()
    except Exception as exc:
        _raise_admin_dependency_unavailable("delete_user_write", exc)
    logger.info(f"User {user_id} soft-deleted by {current_user['email']}")
    return {"status": "deleted", "user_id": user_id}
