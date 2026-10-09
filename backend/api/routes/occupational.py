"""
SL Academy Platform — Micro-Learning Routes

Endpoints for micro-learning recertification tasks. The burnout/occupational
health flows were retired; the /api/occupational prefix is kept so existing
micro-learning clients keep working.
All endpoints enforce hospital_id isolation via session validation.
"""

from fastapi import APIRouter, Depends
from supabase import Client

from core.database import get_db
from middleware.auth import require_role
from services.micro_learning_service import micro_learning_service

router = APIRouter(prefix="/api/occupational", tags=["Micro-Learning"])


# ── Micro-Learning ─────────────────────────────────────────────────────────────


@router.get("/micro-learning")
async def list_micro_learning_tasks(
    task_status: str = "pending",
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    List micro-learning recertification tasks for the current hospital.
    Query params:
      - task_status=pending (default), passed, failed
    """
    hospital_id = current_user["hospital_id"]

    resp = (
        db.table("micro_learning_tasks")
        .select(
            "id, doctor_id, track_id, status, due_date, created_at, "
            "profiles(full_name), tracks(title)"
        )
        .eq("hospital_id", hospital_id)
        .eq("status", task_status)
        .order("due_date", desc=False)
        .limit(50)
        .execute()
    )

    return {
        "tasks": resp.data or [],
        "count": len(resp.data or []),
    }


@router.post("/scan/micro-learning")
async def run_micro_learning_scan(
    current_user: dict = Depends(require_role("manager")),
):
    """
    Trigger micro-learning task generation for expired certifications.
    Manager-only.
    """
    hospital_id = current_user["hospital_id"]

    result = await micro_learning_service.generate_tasks(hospital_id)

    return {"status": "completed", **result}


@router.get("/micro-learning/mine")
async def list_my_micro_learning_tasks(
    current_user: dict = Depends(require_role("doctor")),
):
    """
    The authenticated doctor's pending recertification tasks, with the track
    title. Tasks already satisfied by a newer passing post-test are resolved
    before listing, so the doctor only sees what is still due.
    """
    tasks = micro_learning_service.pending_tasks_for_doctor(
        hospital_id=current_user["hospital_id"],
        doctor_id=str(current_user["user_id"]),
    )
    return {"tasks": tasks, "count": len(tasks)}
