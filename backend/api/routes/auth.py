"""
SL Academy Platform - Authentication Routes
Handles user login, logout, and session management
"""

import logging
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
from utils.audit_logger import AuditLogger, audit_logger
from utils.rate_limiter import check_login_rate_limit
from utils.session import get_current_user, session_manager

logger = logging.getLogger(__name__)


def get_audit_logger():
    return audit_logger


router = APIRouter()


async def _domain_login(
    request: Request,
    response: Response,
    credentials: LoginRequest,
    db: Client,
    logger_service: AuditLogger,
    expected_role: str,
    redirect_url: str,
) -> LoginResponse:
    """
    Internal helper that performs domain-specific login with role validation.

    Authenticates the user via Supabase, fetches the profile, and checks that
    the profile role matches `expected_role`. Returns HTTP 403 without creating
    a session when the roles do not match.
    """
    # Check rate limit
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
            logger.error(
                "Supabase auth failed",
                extra={
                    "status_code": e.response.status_code,
                    "error_type": type(e).__name__,
                },
            )
            try:
                err = e.response.json()
            except Exception:
                err = {}
            msg = err.get("error_description") or err.get("msg") or "Invalid email or password"
            await logger_service.log_auth_failure(
                db=db,
                email=credentials.email,
                reason=msg,
                ip_address=request.client.host if request.client else "unknown",
                user_agent=request.headers.get("user-agent", "unknown"),
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password"
            )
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
            msg = "Invalid email or password"
            await logger_service.log_auth_failure(
                db=db,
                email=credentials.email,
                reason=msg,
                ip_address=request.client.host if request.client else "unknown",
                user_agent=request.headers.get("user-agent", "unknown"),
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication service unavailable",
            )

        user_id = auth_data.get("user", {}).get("id")
        user_email = auth_data.get("user", {}).get("email") or credentials.email
        access_token = auth_data.get("access_token", "")
        if not user_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password"
            )
        if access_token:
            db.postgrest.auth(access_token)

        # Fetch profile via Supabase REST API using the user's own access token.
        # This avoids supabase-py passing the legacy anon key (now disabled).
        profile_url = (
            f"{settings.supabase_url}/rest/v1/profiles"
            f"?select=id,hospital_id,role,full_name,is_focal_point,consent_timestamp,hospitals!profiles_hospital_id_fkey(name)"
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
            profile_response = await http_client.get(profile_url, headers=profile_headers)
            profile_response.raise_for_status()
            profiles = profile_response.json()
        except Exception as e:
            logger.error(
                "Profile fetch error",
                extra={"error_type": type(e).__name__},
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Error fetching user profile",
            )

        if not profiles:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="User profile not found"
            )

        profile = profiles[0]

        # Domain validation — reject if role does not match the expected domain role
        if profile["role"] != expected_role:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied for this login domain",
            )

        # Update consent timestamp if not already set via REST PATCH
        if not profile.get("consent_timestamp"):
            patch_url = f"{settings.supabase_url}/rest/v1/profiles?id=eq.{quote(user_id)}"
            try:
                await http_client.patch(
                    patch_url,
                    headers={
                        "apikey": settings.supabase_anon_key,
                        "Authorization": f"Bearer {access_token}",
                        "Content-Type": "application/json",
                        "Prefer": "return=minimal",
                    },
                    json={"consent_timestamp": datetime.utcnow().isoformat()},
                )
            except Exception:
                pass  # Non-critical — consent timestamp update failure doesn't block login
            logger.info(f"Consent recorded for user: {user_email}")

    # Create encrypted session cookie (all /me fields stored at login time)
    hospital_name = profile["hospitals"]["name"] if profile.get("hospitals") else None
    session_manager.create_session(
        response=response,
        user_id=user_id,
        email=user_email,
        hospital_id=str(profile["hospital_id"]),
        role=profile["role"],
        access_token=access_token,
        hospital_name=hospital_name,
        display_name=profile.get("full_name"),
        is_focal_point=profile.get("is_focal_point"),
    )

    # Log successful login
    await logger_service.log_auth_success(
        db=db,
        user_id=user_id,
        hospital_id=str(profile["hospital_id"]),
        email=user_email,
        role=profile["role"],
        ip_address=request.client.host if request.client else "unknown",
        user_agent=request.headers.get("user-agent", "unknown"),
    )
    logger.info(f"User logged in: {user_email} (role: {profile['role']}, domain: {expected_role})")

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
    except Exception as e:
        logger.error(f"Login medico error: {str(e)}")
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
    except Exception as e:
        logger.error(f"Login gestor error: {str(e)}")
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
    except Exception as e:
        logger.error(f"Login error: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during login",
        )


@router.post("/refresh")
async def refresh_session_endpoint(request: Request, response: Response):
    """
    Extend session lifetime (sliding window).
    Called periodically by the frontend to keep active sessions alive.
    Returns 401 if the session has already expired or does not exist.
    """
    ok = session_manager.refresh_session(request, response)
    if not ok:
        raise HTTPException(status_code=401, detail="Session expired or not found")
    return {"ok": True}


@router.post("/logout", response_model=LogoutResponse)
async def logout(response: Response, current_user: dict = Depends(get_current_user)):
    """
    Logout user and destroy session

    Requires valid session cookie
    """
    try:
        # Destroy session cookie
        session_manager.destroy_session(response)

        logger.info(f"User logged out: {current_user['email']}")

        return LogoutResponse(success=True, message="Logout successful")

    except Exception as e:
        logger.error(f"Logout error: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during logout",
        )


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
    session_manager.refresh_session(request, response)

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
    body: UpdateProfileBody,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Update the authenticated user's own profile fields.
    Currently supports: display_name.
    """
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if not updates:
        return {"ok": True}
    db.table("profiles").update(updates).eq("id", current_user["user_id"]).execute()
    return {"ok": True}


@router.delete("/me")
async def delete_user_account(
    response: Response,
    current_user: dict = Depends(get_current_user),
    admin_db: Client = Depends(get_admin_db),
    logger_service: AuditLogger = Depends(get_audit_logger),
):
    """
    Permanently delete user account and all personal data (GDPR Right to be Forgotten)

    This endpoint:
    - Permanently deletes user profile
    - Deletes all test attempts
    - Deletes all doubts submitted by the user
    - Anonymizes doubts answered by the user (sets answered_by to NULL)
    - Deletes the auth user account
    - Destroys the session

    This action is IRREVERSIBLE.

    Requires valid session cookie
    """
    try:
        user_id = current_user["user_id"]
        email = current_user["email"]

        logger.info(f"Starting account deletion for user: {email} (ID: {user_id})")

        # 1. Delete auth user FIRST — if this fails, no data is lost and the user
        #    can retry. Reversing the order prevents the ghost-account state where
        #    data is gone but the user can still authenticate.
        try:
            admin_db.auth.admin.delete_user(user_id)
            logger.info(f"Deleted auth user {user_id}")
        except Exception as auth_error:
            logger.error(f"Failed to delete auth user {user_id}: {str(auth_error)}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Could not delete authentication account. Please contact support.",
            )

        # 2. Delete all test attempts
        test_attempts_response = (
            admin_db.table("test_attempts").delete().eq("profile_id", user_id).execute()
        )
        test_attempts_count = len(test_attempts_response.data) if test_attempts_response.data else 0
        logger.info(f"Deleted {test_attempts_count} test attempts for user {user_id}")

        # 3. Delete all doubts submitted by the user (hard delete)
        doubts_response = admin_db.table("doubts").delete().eq("profile_id", user_id).execute()
        doubts_count = len(doubts_response.data) if doubts_response.data else 0
        logger.info(f"Deleted {doubts_count} doubts for user {user_id}")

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
        logger.info(f"Anonymized {answered_doubts_count} doubts answered by user {user_id}")

        # 5. Delete user profile (cascades FK children)
        profile_response = admin_db.table("profiles").delete().eq("id", user_id).execute()
        if not profile_response.data:
            logger.warning(f"Profile not found for user {user_id}, may have been already deleted")

        # 6. Destroy session
        session_manager.destroy_session(response)

        # 7. Log the deletion for audit purposes
        await logger_service.log_account_deletion(
            db=admin_db,
            user_id=None,
            email=email,
            hospital_id=current_user["hospital_id"],
            test_attempts_deleted=test_attempts_count,
            doubts_deleted=doubts_count,
            doubts_anonymized=answered_doubts_count,
        )

        logger.info(f"Account deletion completed for user: {email} (ID: {user_id})")

        return {
            "success": True,
            "message": "Account and all personal data have been permanently deleted",
            "deleted": {
                "test_attempts": test_attempts_count,
                "doubts": doubts_count,
                "doubts_anonymized": answered_doubts_count,
            },
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Account deletion error: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during account deletion",
        )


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
                    "lesson_title": attempt["lessons"]["title"] if attempt.get("lessons") else None,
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
                    "lesson_title": doubt["lessons"]["title"] if doubt.get("lessons") else None,
                    "text": doubt["text"],
                    "image_url": doubt.get("image_url"),
                    "status": doubt["status"],
                    "answer": doubt.get("answer"),
                    "answered_by": str(doubt["answered_by"]) if doubt.get("answered_by") else None,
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
                    "lesson_title": attempt["lessons"]["title"] if attempt.get("lessons") else None,
                    "track_title": attempt["lessons"]["tracks"]["title"]
                    if attempt.get("lessons") and attempt["lessons"].get("tracks")
                    else None,
                    "pre_test_completed": None,
                    "post_test_completed": None,
                    "video_watched": False,
                }

            if attempt["type"] == "pre":
                lessons_watched[lesson_id]["pre_test_completed"] = attempt["completed_at"]
            elif attempt["type"] == "post":
                lessons_watched[lesson_id]["post_test_completed"] = attempt["completed_at"]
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
            f"User data exported: {current_user['email']} ({len(test_attempts)} test attempts, {len(doubts)} doubts, {len(video_history)} videos watched)"
        )

        return export_data

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Data export error: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during data export",
        )
