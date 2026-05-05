"""
SL Academy Platform - Admin Routes
Handles administrative operations like purging deleted records and user management
"""

import logging
from datetime import datetime, timezone
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from supabase import Client

from core.cache import get_cache_stats
from core.config import settings
from core.database import get_db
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


@router.get("/users", status_code=status.HTTP_200_OK)
async def list_users(
    current_user: dict = Depends(require_role("manager")),
):
    """List all users in the same hospital (manager only)"""
    from core.database import Database

    # Use service client to bypass RLS for admin listing
    svc = Database.get_client()
    response = (
        svc.from_("profiles")
        .select("id, full_name, role, is_focal_point, created_at, hospital_id")
        .eq("hospital_id", current_user["hospital_id"])
        .is_("deleted_at", "null")
        .order("created_at", desc=False)
        .execute()
    )
    return response.data or []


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
        result = await purge_service.purge_all_tables(db=db, dry_run=dry_run)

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
        # Use Supabase Admin HTTP API to invite user by email
        _admin_svc = get_admin_supabase()
        _svc_key = _admin_svc.supabase_key
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{settings.supabase_url}/auth/v1/admin/users",
                headers={
                    "apikey": _svc_key,
                    "Authorization": f"Bearer {_svc_key}",
                    "Content-Type": "application/json",
                },
                json={"email": request.email, "invite": True},
            )

        if resp.status_code not in (200, 201):
            detail = resp.json()
            raise HTTPException(status_code=400, detail=detail.get("msg", "Failed to invite user"))

        auth_user = resp.json()
        user_id = auth_user["id"]

        # Create profile using service client (bypasses RLS — manager cannot
        # insert a profile row for another user's id via anon/user JWT)
        from core.database import Database as _Db

        _svc = _Db.get_client()
        _svc.from_("profiles").upsert(
            {
                "id": user_id,
                "hospital_id": hospital_id,
                "full_name": request.full_name,
                "role": request.role,
                "is_focal_point": False,
            },
            on_conflict="id",
        ).execute()

        logger.info(f"User {request.email} invited by {current_user['email']}")
        return {"status": "invited", "user_id": user_id, "email": request.email}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error inviting user: {e}")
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

    db.from_("profiles").update(updates).eq("id", user_id).execute()

    # Revoke existing sessions immediately when a role change is applied
    if "role" in updates:
        try:
            from core.database import Database as _Db

            _Db.get_client().table("session_revocations").insert(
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
    from core.database import Database

    svc = Database.get_client()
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
    db: Client = Depends(get_db),
):
    """Soft-delete a user (manager only, same hospital, cannot delete self)"""
    hospital_id = current_user["hospital_id"]

    if user_id == current_user["user_id"]:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")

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

    db.from_("profiles").update({"deleted_at": datetime.now(timezone.utc).isoformat()}).eq(
        "id", user_id
    ).execute()
    logger.info(f"User {user_id} soft-deleted by {current_user['email']}")
    return {"status": "deleted", "user_id": user_id}
