"""
SL Academy Platform - Admin Routes
Handles administrative operations like purging deleted records and user management
"""

import logging
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import parse_qs, urlencode, urlparse
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from supabase import Client

from core.cache import get_cache_stats
from core.config import settings
from core.database import get_admin_db, get_db
from middleware.auth import require_role
from services.admin_supabase import get_admin_supabase
from utils.purge_deleted import purge_service

logger = logging.getLogger(__name__)


class InviteUserRequest(BaseModel):
    email: str
    full_name: str
    role: str  # 'manager' | 'doctor'


class UpdateUserRequest(BaseModel):
    full_name: Optional[str] = None
    role: Optional[str] = None
    is_focal_point: Optional[bool] = None


router = APIRouter()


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
    """List active users in the same hospital, optionally filtered by primary team."""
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
        .select("id, full_name, role, is_focal_point, created_at, hospital_id")
        .eq("hospital_id", hospital_id)
        .is_("deleted_at", "null")
    )
    if team_id:
        query = query.eq("role", "doctor").in_("id", sorted(primary_teams_by_doctor.keys()))

    response = query.order("created_at", desc=False).execute()
    users = response.data or []

    return [
        {
            **user,
            "primary_team": primary_teams_by_doctor.get(user["id"])
            if user.get("role") == "doctor"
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


@router.post("/purge", status_code=status.HTTP_200_OK)
@router.post("/purge-deleted", status_code=status.HTTP_200_OK)
async def purge_deleted_records(
    dry_run: bool = Query(False, description="If true, only count records without deleting"),
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Permanently purge soft-deleted records older than 90 days (manager only)

    - **dry_run**: If true, only count records without actually deleting them

    This operation permanently removes records that have been soft-deleted
    for more than 90 days. Use dry_run=true to preview what would be deleted.

    Returns summary with count of purged records per table.
    """
    try:
        result = await purge_service.purge_all_tables(
            db=db, hospital_id=current_user["hospital_id"], dry_run=dry_run
        )

        logger.info(
            f"Purge operation {'(dry run) ' if dry_run else ''}completed by {current_user['email']}: "
            f"{result['total_purged']} records"
        )

        # Log purge operation
        from utils.audit_logger import audit_logger

        await audit_logger.log_event(
            db=db,
            event_type="purge_deleted_records",
            user_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            details={
                "dry_run": dry_run,
                "total_purged": result["total_purged"],
                "tables_processed": result["tables_processed"],
            },
        )

        return result

    except Exception as e:
        logger.error(f"Error during purge operation: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred during purge operation",
        )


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

        logger.info(f"Cache stats requested by {current_user['email']}")

        return stats

    except Exception as e:
        logger.error(f"Error getting cache stats: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while fetching cache statistics",
        )


# ─── User Management ──────────────────────────────────────────────────────────


@router.post("/users/invite", status_code=status.HTTP_201_CREATED)
async def invite_user(
    request: InviteUserRequest,
    current_user: dict = Depends(require_role("manager")),
):
    """Invite a new user to the hospital (manager only)"""
    hospital_id = current_user["hospital_id"]

    if request.role not in ("manager", "doctor"):
        raise HTTPException(status_code=400, detail="Invalid role. Must be 'manager' or 'doctor'")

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
                            if row.get("hospital_id") == hospital_id and not row.get("deleted_at"):
                                raise HTTPException(
                                    status_code=400,
                                    detail="Já existe um usuário ativo com este e-mail neste hospital",
                                )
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
                                    recovery_link = _sanitize_supabase_invite_link(raw_recovery)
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
                raise HTTPException(status_code=400, detail="Já existe um usuário com este e-mail")

            raise HTTPException(
                status_code=400, detail=detail.get("msg", "Falha ao convidar usuário")
            )

        body = resp.json()
        action_link_raw = body.get("action_link") or ""
        # generate_link nests the user object; older invite endpoints return id at root
        user_obj = body.get("user") or body
        user_id = user_obj.get("id")
        if not user_id:
            raise HTTPException(status_code=500, detail="Supabase não retornou ID do usuário")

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

        logger.info(f"User {request.email} invited by {current_user['email']}")
        return {
            "status": "invited",
            "user_id": user_id,
            "email": request.email,
            "invite_link": invite_link,
        }

    except HTTPException:
        raise
    except Exception as e:
        # Log only type to avoid exposing tokens or sensitive URLs in logs.
        logger.error(f"Unexpected error inviting user {request.email}: {type(e).__name__}")
        raise HTTPException(status_code=500, detail="Error inviting user")


@router.patch("/users/{user_id}", status_code=status.HTTP_200_OK)
async def update_user(
    user_id: str,
    request: UpdateUserRequest,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """Update a user profile (manager only, same hospital)"""
    hospital_id = current_user["hospital_id"]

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

    updates: dict = {}
    if request.full_name is not None:
        updates["full_name"] = request.full_name
    if request.role is not None:
        if request.role not in ("manager", "doctor"):
            raise HTTPException(status_code=400, detail="Invalid role")
        updates["role"] = request.role
    if request.is_focal_point is not None:
        updates["is_focal_point"] = request.is_focal_point

    if not updates:
        raise HTTPException(status_code=400, detail="No updates provided")

    get_admin_db().from_("profiles").update(updates).eq("id", user_id).execute()

    # Revoke existing sessions immediately when a role change is applied
    if "role" in updates:
        try:
            get_admin_db().table("session_revocations").insert(
                {
                    "user_id": user_id,
                    "reason": f"Role changed to {updates['role']}",
                }
            ).execute()
        except Exception as _e:
            logger.warning(f"Could not insert session revocation for {user_id}: {_e}")

    logger.info(f"User {user_id} updated by {current_user['email']}: {updates}")
    return {"status": "updated", "user_id": user_id}


@router.get("/stats/users", status_code=status.HTTP_200_OK)
async def get_hospital_user_stats(
    current_user: dict = Depends(require_role("manager")),
):
    """Return aggregate user counts for the manager's hospital."""
    svc = get_admin_db()
    rows = (
        svc.from_("profiles")
        .select("role, is_focal_point")
        .eq("hospital_id", current_user["hospital_id"])
        .is_("deleted_at", "null")
        .execute()
    )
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

    doubts_resp = db.table("doubts").select("id", count="exact").eq("profile_id", user_id).execute()
    attempts_resp = (
        db.table("test_attempts").select("id", count="exact").eq("profile_id", user_id).execute()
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
    svc = get_admin_db()
    check = svc.from_("profiles").select("hospital_id, deleted_at").eq("id", user_id).execute()
    if not check.data:
        raise HTTPException(status_code=404, detail="User not found")
    row = check.data[0]
    if row["hospital_id"] != hospital_id:
        raise HTTPException(status_code=404, detail="User not found")
    if row.get("deleted_at"):
        raise HTTPException(status_code=400, detail="User already deleted")

    svc.from_("profiles").update({"deleted_at": datetime.now(timezone.utc).isoformat()}).eq(
        "id", user_id
    ).execute()
    logger.info(f"User {user_id} soft-deleted by {current_user['email']}")
    return {"status": "deleted", "user_id": user_id}
