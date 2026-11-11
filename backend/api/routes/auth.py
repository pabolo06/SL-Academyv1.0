"""
SL Academy Platform - Authentication Routes
Handles user login, logout, and session management
"""

import logging
import re
from datetime import datetime
from typing import Optional
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel
from supabase import Client

from core.config import settings
from core.database import get_admin_db, get_anon_db, get_db
from models.auth import LoginRequest, LoginResponse, LogoutResponse, UserDataExport
from services.account_deletion_service import (
    AccountDeletionDependencyUnavailable,
    AccountDeletionInProgress,
    claim_account_deletion,
    prepare_account_deletion_audit,
    complete_account_deletion_with_audit,
    record_account_deletion_cleanup,
    mark_account_deletion,
)
from utils.audit_logger import AuditLogger, audit_logger
from utils.csrf import (
    CSRFDependencyUnavailable,
    issue_csrf_token,
    validate_mutation_source,
)
from utils.rate_limiter import check_login_rate_limit
from utils.session import (
    SessionDependencyUnavailable,
    SessionStorageUnavailable,
    get_current_user,
    session_manager,
)

logger = logging.getLogger(__name__)


def get_audit_logger():
    return audit_logger


router = APIRouter()


def _clear_auth_cookies(response: Response) -> None:
    """Clear browser auth cookies after a session was not fully established."""
    is_prod = settings.environment == "production"
    cookie_options = {
        "path": "/",
        "secure": is_prod,
        "samesite": "none" if is_prod else "lax",
    }
    response.delete_cookie(key=session_manager.SESSION_COOKIE_NAME, **cookie_options)
    response.delete_cookie(key="sl_academy_csrf", **cookie_options)


_SUPABASE_AUTH_ERROR_CODE_RE = re.compile(r"[a-z0-9_]{1,64}")


def _supabase_auth_error_code(auth_response: httpx.Response) -> str:
    """
    Return the machine-readable error code of a failed Supabase Auth call.

    Only the code is kept (never the message), so no user data reaches logs
    or audit records. Returns "unknown" when the body has no usable code.
    """
    try:
        body = auth_response.json()
    except ValueError:
        return "unknown"
    if not isinstance(body, dict):
        return "unknown"
    for key in ("error_code", "error"):
        value = body.get(key)
        if isinstance(value, str) and _SUPABASE_AUTH_ERROR_CODE_RE.fullmatch(value):
            return value
    return "unknown"


async def _domain_login(
    request: Request,
    response: Response,
    credentials: LoginRequest,
    db: Client,
    logger_service: AuditLogger,
    expected_role: str,
    redirect_url: str,
    apply_rate_limit: bool = True,
) -> LoginResponse:
    """
    Internal helper that performs domain-specific login with role validation.

    Authenticates the user via Supabase, fetches the profile, and checks that
    the profile role matches `expected_role`. Returns HTTP 403 without creating
    a session when the roles do not match.
    """
    # Check rate limit
    if apply_rate_limit:
        await check_login_rate_limit(request)

    # Validate consent
    if not credentials.accept_terms:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You must accept the terms of service and privacy policy",
        )

    # Authenticate via Supabase Auth REST API directly (avoids supabase-py
    # key-format issues — works with both legacy JWT and sb_publishable_ keys).
    auth_url = f"{settings.supabase_url}/auth/v1/token?grant_type=password"
    auth_headers = {
        "Content-Type": "application/json",
        "apikey": settings.supabase_anon_key,
    }
    async with httpx.AsyncClient(timeout=10.0) as http_client:
        try:
            auth_response = await http_client.post(
                auth_url,
                headers=auth_headers,
                json={"email": credentials.email, "password": credentials.password},
            )
            auth_response.raise_for_status()
            auth_data = auth_response.json()
        except httpx.HTTPStatusError as e:
            upstream_status = e.response.status_code
            upstream_error_code = _supabase_auth_error_code(e.response)
            log_level = logging.ERROR if upstream_status >= 500 else logging.WARNING
            logger.log(
                log_level,
                "Supabase auth failed",
                extra={
                    "status_code": upstream_status,
                    "upstream_error_code": upstream_error_code,
                    "error_type": type(e).__name__,
                },
            )
            if upstream_status == status.HTTP_429_TOO_MANY_REQUESTS:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many login attempts. Please try again later.",
                    headers={
                        "Retry-After": e.response.headers.get(
                            "Retry-After",
                            str(settings.rate_limit_unavailable_retry_after_seconds),
                        )
                    },
                ) from e
            if upstream_status >= 500:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Authentication service unavailable",
                ) from e
            await logger_service.log_auth_failure(
                reason="invalid_credentials",
                ip_address=request.client.host if request.client else "unknown",
                user_agent=request.headers.get("user-agent", "unknown"),
                upstream_error_code=upstream_error_code,
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password",
            ) from e
        except httpx.TimeoutException:
            logger.error(
                "Supabase auth timed out",
                extra={"error_type": "TimeoutException"},
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            )
        except httpx.HTTPError as e:
            logger.error(
                "Supabase auth transport error",
                extra={"error_type": type(e).__name__},
            )
            await logger_service.log_auth_failure(
                reason="authentication_service_unavailable",
                ip_address=request.client.host if request.client else "unknown",
                user_agent=request.headers.get("user-agent", "unknown"),
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            )
        except (TypeError, ValueError) as e:
            logger.error(
                "Supabase auth returned an invalid response.",
                extra={"error_type": type(e).__name__},
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            ) from e

        if not isinstance(auth_data, dict) or not isinstance(
            auth_data.get("user"), dict
        ):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            )

        auth_user = auth_data["user"]
        user_id = auth_user.get("id")
        user_email = auth_user.get("email") or str(credentials.email)
        access_token = auth_data.get("access_token", "")
        refresh_token = auth_data.get("refresh_token", "")
        if not isinstance(access_token, str) or not isinstance(refresh_token, str):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            )
        if not isinstance(user_id, str) or not user_id:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            )
        if access_token:
            try:
                db.postgrest.auth(access_token)
            except Exception as exc:
                logger.error(
                    "Authentication database client unavailable.",
                    extra={"error_type": type(exc).__name__},
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Authentication service unavailable",
                ) from exc

        # Fetch profile via Supabase REST API using the user's own access token.
        # This avoids supabase-py passing the legacy anon key (now disabled).
        profile_url = (
            f"{settings.supabase_url}/rest/v1/profiles"
            f"?select=id,hospital_id,role,full_name,is_focal_point,consent_timestamp,activated_at,hospitals!profiles_hospital_id_fkey(name)"
            f"&id=eq.{quote(user_id)}"
            f"&deleted_at=is.null"
        )
        profile_headers = {
            "apikey": settings.supabase_anon_key,
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/json",
            "Prefer": "return=representation",
        }
        try:
            profile_response = await http_client.get(
                profile_url, headers=profile_headers
            )
            profile_response.raise_for_status()
            profiles = profile_response.json()
        except Exception as e:
            logger.error(
                "Profile fetch error",
                extra={"error_type": type(e).__name__},
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            ) from e

        if not isinstance(profiles, list) or not profiles:
            logger.warning(
                "Login rejected: profile not found",
                extra={"reason": "profile_not_found"},
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User profile not found",
            )

        profile = profiles[0]

        if (
            not isinstance(profile, dict)
            or not profile.get("id")
            or not profile.get("hospital_id")
            or profile.get("role") not in {"doctor", "manager"}
        ):
            logger.warning(
                "Login rejected: invalid profile",
                extra={"reason": "profile_invalid"},
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User profile is invalid",
            )

        # Domain validation — reject if role does not match the expected domain role
        if profile["role"] != expected_role:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied for this login domain",
            )

        # Update consent timestamp if not already set via REST PATCH
        profile_updates = {}
        if not profile.get("consent_timestamp"):
            profile_updates["consent_timestamp"] = datetime.utcnow().isoformat()
        if not profile.get("activated_at"):
            profile_updates["activated_at"] = datetime.utcnow().isoformat()

        if profile_updates:
            patch_url = (
                f"{settings.supabase_url}/rest/v1/profiles?id=eq.{quote(user_id)}"
            )
            try:
                await http_client.patch(
                    patch_url,
                    headers={
                        "apikey": settings.supabase_anon_key,
                        "Authorization": f"Bearer {access_token}",
                        "Content-Type": "application/json",
                        "Prefer": "return=minimal",
                    },
                    json=profile_updates,
                )
            except Exception as exc:
                logger.warning(
                    "Consent timestamp update unavailable.",
                    extra={"error_type": type(exc).__name__},
                )
            logger.info("Consent timestamp processed.")

    if not access_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication response",
        )

    # Create encrypted session cookie (tokens remain server-side).
    hospital_name = profile["hospitals"]["name"] if profile.get("hospitals") else None
    try:
        session_data = session_manager.create_session(
            response=response,
            user_id=user_id,
            email=user_email,
            hospital_id=str(profile["hospital_id"]),
            role=profile["role"],
            access_token=access_token,
            refresh_token=refresh_token,
            hospital_name=hospital_name,
            display_name=profile.get("full_name"),
            is_focal_point=profile.get("is_focal_point"),
        )
        try:
            issue_csrf_token(session_data, response)
        except CSRFDependencyUnavailable as exc:
            session_manager._delete_session_tokens(session_data, tolerate_missing=True)
            _clear_auth_cookies(response)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="CSRF_STORAGE_UNAVAILABLE",
                headers={
                    "Retry-After": str(
                        settings.rate_limit_unavailable_retry_after_seconds
                    )
                },
            ) from exc
    except (SessionStorageUnavailable, SessionDependencyUnavailable) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AUTH_SESSION_REVOCATION_UNAVAILABLE",
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc

    # Log successful login
    await logger_service.log_auth_success(
        user_id=user_id,
        hospital_id=str(profile["hospital_id"]),
        role=profile["role"],
        ip_address=request.client.host if request.client else "unknown",
        user_agent=request.headers.get("user-agent", "unknown"),
    )
    logger.info(
        "User login succeeded.",
        extra={"role": profile["role"], "domain": expected_role},
    )

    return LoginResponse(
        success=True,
        message="Login successful",
        user={
            "id": user_id,
            "email": user_email,
            "role": profile["role"],
            "hospital_id": str(profile["hospital_id"]),
            "hospital_name": hospital_name,
        },
        redirect_url=redirect_url,
    )


@router.post("/login/medico", response_model=LoginResponse)
async def login_medico(
    request: Request,
    response: Response,
    credentials: LoginRequest,
    db: Client = Depends(get_anon_db),
    logger_service: AuditLogger = Depends(get_audit_logger),
):
    """
    Authenticate a doctor user via the doctor domain.

    - **email**: User email address
    - **password**: User password
    - **accept_terms**: User consent to terms and privacy policy

    Only users with role `doctor` are allowed. Returns HTTP 403 for any other role.
    On success, returns an encrypted session cookie and a `redirect_url` pointing
    to the doctor frontend.
    """
    try:
        return await _domain_login(
            request=request,
            response=response,
            credentials=credentials,
            db=db,
            logger_service=logger_service,
            expected_role="doctor",
            redirect_url=settings.doctor_frontend_url,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Login medico failed.", extra={"error_type": type(exc).__name__})
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during login",
        )


@router.post("/login/gestor", response_model=LoginResponse)
async def login_gestor(
    request: Request,
    response: Response,
    credentials: LoginRequest,
    db: Client = Depends(get_anon_db),
    logger_service: AuditLogger = Depends(get_audit_logger),
):
    """
    Authenticate a manager user via the gestor domain.

    - **email**: User email address
    - **password**: User password
    - **accept_terms**: User consent to terms and privacy policy

    Only users with role `manager` are allowed. Returns HTTP 403 for any other role.
    On success, returns an encrypted session cookie and a `redirect_url` pointing
    to the manager frontend.
    """
    try:
        return await _domain_login(
            request=request,
            response=response,
            credentials=credentials,
            db=db,
            logger_service=logger_service,
            expected_role="manager",
            redirect_url=settings.manager_frontend_url,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Login gestor failed.", extra={"error_type": type(exc).__name__})
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during login",
        )


@router.post("/login", response_model=LoginResponse)
async def login(
    request: Request,
    response: Response,
    credentials: LoginRequest,
    db: Client = Depends(get_anon_db),
    logger_service: AuditLogger = Depends(get_audit_logger),
):
    """
    Authenticate user and create session.

    .. deprecated::
        Use ``POST /login/medico`` or ``POST /login/gestor`` instead.
        This endpoint pre-authenticates to discover the role and delegates
        to the correct handler. Kept for backward compatibility.
    """
    # Apply the shared login limit once before role discovery. The delegated
    # attempts must not increment the same bucket a second time.
    await check_login_rate_limit(request)

    # Login without role restriction to discover the user's role
    role_redirect_map = {
        "doctor": settings.doctor_frontend_url,
        "manager": settings.manager_frontend_url,
    }

    try:
        for role, redirect_url in role_redirect_map.items():
            try:
                return await _domain_login(
                    request=request,
                    response=response,
                    credentials=credentials,
                    db=db,
                    logger_service=logger_service,
                    expected_role=role,
                    redirect_url=redirect_url,
                    apply_rate_limit=False,
                )
            except HTTPException as e:
                if e.status_code == status.HTTP_403_FORBIDDEN:
                    continue  # Try the next role
                raise
        # If no role matched, credentials are invalid or role is unknown
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password"
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Login failed.", extra={"error_type": type(exc).__name__})
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during login",
        )


@router.post("/refresh")
async def refresh_session_endpoint(
    request: Request,
    response: Response,
    current_user: dict = Depends(get_current_user),
):
    """
    Extend session lifetime (sliding window).
    Called periodically by the frontend to keep active sessions alive.
    Returns 401 if the session has already expired or does not exist.
    """
    if request.cookies.get(session_manager.SESSION_COOKIE_NAME):
        validate_mutation_source(request, current_user)
    try:
        ok = session_manager.refresh_session(request, response)
    except (SessionDependencyUnavailable, SessionStorageUnavailable) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AUTH_SESSION_REVOCATION_UNAVAILABLE",
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    if not ok:
        raise HTTPException(status_code=401, detail="AUTH_SESSION_INVALID")
    try:
        issue_csrf_token(current_user, response)
    except CSRFDependencyUnavailable as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="CSRF_STORAGE_UNAVAILABLE",
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    return {"ok": True}


@router.post("/logout", response_model=LogoutResponse)
async def logout(
    request: Request,
    response: Response,
    current_user: dict = Depends(get_current_user),
):
    """
    Logout user and destroy session

    Requires valid session cookie
    """
    try:
        session = getattr(request.state, "session", None) or current_user
        validate_mutation_source(request, session)
        if getattr(request.state, "logout_idempotent", False):
            session_manager.destroy_session(response, session, already_revoked=True)
        else:
            session_manager.destroy_session(response, session)
        logger.info("User logout completed.")

        return LogoutResponse(success=True, message="Logout successful")

    except (SessionDependencyUnavailable, SessionStorageUnavailable) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AUTH_SESSION_REVOCATION_UNAVAILABLE",
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Logout operation failed.", extra={"error_type": type(exc).__name__}
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"code": "INTERNAL_ERROR", "message": "An internal error occurred"},
        ) from exc


@router.get("/me")
# @cached(ttl=900, prefix="profiles")  # 15 minutes cache
async def get_current_user_info(
    request: Request,
    response: Response,
    current_user: dict = Depends(get_current_user),
):
    """
    Get current authenticated user information

    Requires valid session cookie
    Automatically refreshes session on activity
    Cached for 15 minutes
    """
    # Refresh session activity timestamp
    if request.cookies.get(session_manager.SESSION_COOKIE_NAME):
        try:
            if not session_manager.refresh_session(request, response):
                raise HTTPException(status_code=401, detail="AUTH_SESSION_INVALID")
            issue_csrf_token(current_user, response)
        except (
            SessionDependencyUnavailable,
            SessionStorageUnavailable,
            CSRFDependencyUnavailable,
        ) as exc:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="AUTH_SESSION_REVOCATION_UNAVAILABLE"
                if not isinstance(exc, CSRFDependencyUnavailable)
                else "CSRF_STORAGE_UNAVAILABLE",
                headers={
                    "Retry-After": str(
                        settings.rate_limit_unavailable_retry_after_seconds
                    )
                },
            ) from exc

    # All essential user data is already in the encrypted session cookie.
    # Return it directly — no Supabase query needed for /me.
    # display_name and is_focal_point are non-critical; return None if absent.
    user_id = current_user["user_id"]

    return {
        "user": {
            "id": user_id,
            "email": current_user["email"],
            "role": current_user["role"],
            "hospital_id": current_user["hospital_id"],
            "hospital_name": current_user.get("hospital_name"),
            "display_name": current_user.get("display_name"),
            "is_focal_point": current_user.get("is_focal_point"),
        }
    }


class UpdateProfileBody(BaseModel):
    display_name: Optional[str] = None


@router.patch("/profile")
async def update_profile(
    request: Request,
    body: UpdateProfileBody,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    validate_mutation_source(request, current_user)
    Update the authenticated user's own profile fields.
    Currently supports: display_name.
    """
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if not updates:
        return {"ok": True}
    try:
        db.table("profiles").update(updates).eq("id", current_user["user_id"]).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AUTH_SESSION_REVOCATION_UNAVAILABLE",
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    return {"ok": True}


@router.delete("/me")
async def delete_user_account(
    request: Request,
    response: Response,
    current_user: dict = Depends(get_current_user),
    admin_db: Client = Depends(get_admin_db),
):
    """
    Permanently delete user account and all personal data (GDPR Right to be Forgotten).

    A durable global session revocation is persisted before data cleanup. The
    operation is recoverable and is marked completed only after cleanup, Auth
    deletion and durable audit enqueue succeed. Audit delivery is retried separately.

    This action is IRREVERSIBLE.

    Requires valid session cookie
    """
    user_id = current_user["user_id"]
    validate_mutation_source(request, current_user)

    # Durable global revocation is the first persisted saga step. No operation
    # record or user data may be changed when this dependency is unavailable.
    try:
        session_manager.revoke_user_sessions(user_id, reason="account_deleted")
    except (SessionDependencyUnavailable, SessionStorageUnavailable) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ACCOUNT_DELETION_REVOCATION_FAILED",
                "message": "Account deletion is recoverable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    except Exception as exc:
        logger.error(
            "Account deletion global revocation failed.",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ACCOUNT_DELETION_REVOCATION_FAILED",
                "message": "Account deletion is recoverable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc

    try:
        operation = claim_account_deletion(admin_db, user_id)
    except AccountDeletionInProgress as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ACCOUNT_DELETION_IN_PROGRESS",
                "message": "Account deletion is already in progress",
            },
        ) from exc
    except AccountDeletionDependencyUnavailable as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ACCOUNT_DELETION_OPERATION_UNAVAILABLE",
                "message": "Account deletion is temporarily unavailable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc

    if operation.get("status") == "completed":
        # DELETE is idempotent. The terminal state was already confirmed by
        # the claim RPC, so this retry can succeed without a second cleanup.
        # Cookie removal is still performed only on this successful response.
        session_manager.destroy_session(response)
        return {
            "success": True,
            "message": "Account and all personal data have been permanently deleted",
            "deleted": {
                "test_attempts": 0,
                "doubts": 0,
                "doubts_anonymized": 0,
            },
        }

    if operation.get("claimed") is False:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "ACCOUNT_DELETION_IN_PROGRESS",
                "message": "Account deletion is already in progress",
            },
        )

    operation_id = str(operation.get("id") or "")
    if not operation_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "ACCOUNT_DELETION_OPERATION_UNAVAILABLE",
                "message": "Account deletion is temporarily unavailable",
            },
        )

    step_error_code = "ACCOUNT_DELETION_AUDIT_UNAVAILABLE"
    try:
        prepare_account_deletion_audit(
            admin_db, operation_id, current_user["hospital_id"]
        )
        step_error_code = "ACCOUNT_DELETION_CLEANUP_FAILED"
        # 2. Delete all test attempts
        test_attempts_response = (
            admin_db.table("test_attempts").delete().eq("profile_id", user_id).execute()
        )
        test_attempts_count = (
            len(test_attempts_response.data) if test_attempts_response.data else 0
        )
        logger.info(
            "Deleted test attempts for account.",
            extra={"count": test_attempts_count, "user_ref": user_id[:8]},
        )

        # 3. Delete all doubts submitted by the user (hard delete)
        doubts_response = (
            admin_db.table("doubts").delete().eq("profile_id", user_id).execute()
        )
        doubts_count = len(doubts_response.data) if doubts_response.data else 0
        logger.info(
            "Deleted doubts for account.",
            extra={"count": doubts_count, "user_ref": user_id[:8]},
        )

        # 4. Anonymize doubts answered by the user (set answered_by to NULL)
        answered_doubts_response = (
            admin_db.table("doubts")
            .update({"answered_by": None})
            .eq("answered_by", user_id)
            .execute()
        )
        answered_doubts_count = (
            len(answered_doubts_response.data) if answered_doubts_response.data else 0
        )
        logger.info(
            "Anonymized doubts answered by account.",
            extra={"count": answered_doubts_count, "user_ref": user_id[:8]},
        )

        # Delete the profile before Auth so retries can continue from this step.
        profile_response = (
            admin_db.table("profiles").delete().eq("id", user_id).execute()
        )
        if not profile_response.data:
            logger.info("Account profile was already absent during deletion.")

        step_error_code = "ACCOUNT_DELETION_AUDIT_UNAVAILABLE"
        record_account_deletion_cleanup(
            admin_db,
            operation_id,
            test_attempts_count,
            doubts_count,
            answered_doubts_count,
        )
        step_error_code = "ACCOUNT_DELETION_AUTH_FAILED"
        try:
            admin_db.auth.admin.delete_user(user_id)
        except Exception as exc:
            # A retry may reach this step after Auth deletion already succeeded.
            # Treat only an explicit not-found response as idempotent.
            status_code = getattr(exc, "status_code", None)
            if status_code != status.HTTP_404_NOT_FOUND:
                raise
            logger.info("Auth account was already absent during deletion.")

        step_error_code = "ACCOUNT_DELETION_AUDIT_UNAVAILABLE"
        complete_account_deletion_with_audit(
            admin_db,
            operation_id,
            test_attempts_count,
            doubts_count,
            answered_doubts_count,
        )
        session_manager.destroy_session(response)

        return {
            "success": True,
            "message": "Account and all personal data have been permanently deleted",
            "deleted": {
                "test_attempts": test_attempts_count,
                "doubts": doubts_count,
                "doubts_anonymized": answered_doubts_count,
            },
        }

    except (SessionDependencyUnavailable, AccountDeletionDependencyUnavailable) as exc:
        try:
            mark_account_deletion(admin_db, operation_id, "failed", step_error_code)
        except AccountDeletionDependencyUnavailable:
            pass
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": step_error_code,
                "message": "Account deletion is recoverable",
            },
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    except Exception as exc:
        logger.error(
            "Account deletion failed.",
            extra={"error_type": type(exc).__name__, "step": step_error_code},
        )
        try:
            mark_account_deletion(admin_db, operation_id, "failed", step_error_code)
        except AccountDeletionDependencyUnavailable:
            pass
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "code": step_error_code,
                "message": "Account deletion is recoverable",
            },
        ) from exc


@router.get("/csrf-token")
async def get_csrf_token(
    response: Response,
    current_user: dict = Depends(get_current_user),
):
    """Return a fresh CSRF token while keeping its hash server-side."""
    try:
        token = issue_csrf_token(current_user, response)
    except CSRFDependencyUnavailable as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="CSRF_STORAGE_UNAVAILABLE",
            headers={
                "Retry-After": str(settings.rate_limit_unavailable_retry_after_seconds)
            },
        ) from exc
    return {"csrf_token": token}


@router.get("/me/export", response_model=UserDataExport)
async def export_user_data(
    current_user: dict = Depends(get_current_user), db: Client = Depends(get_db)
):
    """
    Export all user's personal data for GDPR compliance

    Returns comprehensive JSON with:
    - User profile data
    - All test attempts with scores
    - All doubts submitted
    - Video watch history (inferred from test attempts)

    Requires valid session cookie
    """
    try:
        user_id = current_user["user_id"]

        # 1. Get user profile data
        profile_response = (
            db.table("profiles")
            .select(
                "id, hospital_id, full_name, role, is_focal_point, consent_timestamp, created_at, hospitals!profiles_hospital_id_fkey(name)"
            )
            .eq("id", user_id)
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not profile_response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="User profile not found"
            )

        profile_data = profile_response.data

        # 2. Get all test attempts with lesson details
        test_attempts_response = (
            db.table("test_attempts")
            .select(
                """
            id, lesson_id, type, score, answers, started_at, completed_at,
            lessons(id, title, track_id, tracks(id, title))
            """
            )
            .eq("profile_id", user_id)
            .order("completed_at", desc=True)
            .execute()
        )

        test_attempts = []
        for attempt in test_attempts_response.data:
            test_attempts.append(
                {
                    "id": str(attempt["id"]),
                    "lesson_id": str(attempt["lesson_id"]),
                    "lesson_title": attempt["lessons"]["title"]
                    if attempt.get("lessons")
                    else None,
                    "track_title": attempt["lessons"]["tracks"]["title"]
                    if attempt.get("lessons") and attempt["lessons"].get("tracks")
                    else None,
                    "type": attempt["type"],
                    "score": float(attempt["score"]),
                    "answers": attempt["answers"],
                    "started_at": attempt["started_at"],
                    "completed_at": attempt["completed_at"],
                }
            )

        # 3. Get all doubts submitted by the user
        doubts_response = (
            db.table("doubts")
            .select(
                """
            id, lesson_id, text, image_url, status, answer, answered_by,
            ai_summary, created_at,
            lessons(id, title)
            """
            )
            .eq("profile_id", user_id)
            .is_("deleted_at", "null")
            .order("created_at", desc=True)
            .execute()
        )

        doubts = []
        for doubt in doubts_response.data:
            doubts.append(
                {
                    "id": str(doubt["id"]),
                    "lesson_id": str(doubt["lesson_id"]),
                    "lesson_title": doubt["lessons"]["title"]
                    if doubt.get("lessons")
                    else None,
                    "text": doubt["text"],
                    "image_url": doubt.get("image_url"),
                    "status": doubt["status"],
                    "answer": doubt.get("answer"),
                    "answered_by": str(doubt["answered_by"])
                    if doubt.get("answered_by")
                    else None,
                    "ai_summary": doubt.get("ai_summary"),
                    "created_at": doubt["created_at"],
                }
            )

        # 4. Build video watch history from test attempts
        # Users watch videos between pre-test and post-test
        video_history = []
        lessons_watched = {}

        for attempt in test_attempts_response.data:
            lesson_id = str(attempt["lesson_id"])
            if lesson_id not in lessons_watched:
                lessons_watched[lesson_id] = {
                    "lesson_id": lesson_id,
                    "lesson_title": attempt["lessons"]["title"]
                    if attempt.get("lessons")
                    else None,
                    "track_title": attempt["lessons"]["tracks"]["title"]
                    if attempt.get("lessons") and attempt["lessons"].get("tracks")
                    else None,
                    "pre_test_completed": None,
                    "post_test_completed": None,
                    "video_watched": False,
                }

            if attempt["type"] == "pre":
                lessons_watched[lesson_id]["pre_test_completed"] = attempt[
                    "completed_at"
                ]
            elif attempt["type"] == "post":
                lessons_watched[lesson_id]["post_test_completed"] = attempt[
                    "completed_at"
                ]
                # If post-test is completed, video was watched
                lessons_watched[lesson_id]["video_watched"] = True

        # Convert to list
        for lesson_data in lessons_watched.values():
            if lesson_data["video_watched"]:
                video_history.append(
                    {
                        "lesson_id": lesson_data["lesson_id"],
                        "lesson_title": lesson_data["lesson_title"],
                        "track_title": lesson_data["track_title"],
                        "pre_test_completed_at": lesson_data["pre_test_completed"],
                        "post_test_completed_at": lesson_data["post_test_completed"],
                        "inferred_watch_date": lesson_data["post_test_completed"],
                    }
                )

        # Sort video history by watch date
        video_history.sort(key=lambda x: x["inferred_watch_date"] or "", reverse=True)

        # 5. Build export response
        export_data = UserDataExport(
            profile={
                "id": str(profile_data["id"]),
                "hospital_id": str(profile_data["hospital_id"]),
                "hospital_name": profile_data["hospitals"]["name"]
                if profile_data.get("hospitals")
                else None,
                "full_name": profile_data["full_name"],
                "role": profile_data["role"],
                "is_focal_point": profile_data["is_focal_point"],
                "consent_timestamp": profile_data.get("consent_timestamp"),
                "created_at": profile_data["created_at"],
            },
            test_attempts=test_attempts,
            doubts=doubts,
            video_history=video_history,
            export_date=datetime.utcnow(),
        )

        logger.info(
            "User data export completed.",
            extra={
                "test_attempts": len(test_attempts),
                "doubts": len(doubts),
                "videos_watched": len(video_history),
            },
        )

        return export_data

    except HTTPException:
        raise
    except Exception as exc:
        logger.error("Data export failed.", extra={"error_type": type(exc).__name__})
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during data export",
        )
