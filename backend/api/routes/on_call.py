"""
On-call (sobreaviso) roster routes.

Reads are open to any authenticated user of the hospital — the whole point is the
doctor on duty reaching the specialist at 3am. Writes are manager-only.

Prefixo próprio /api/on-call, fora de /api/schedule: sobreaviso não é plantão e
não deve herdar nada do fluxo de escala.
"""

import logging
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from supabase import Client

from core.database import get_admin_db, get_db
from middleware.auth import require_role
from models.on_call import (
    OnCallAssignmentCreate,
    OnCallAssignmentResponse,
    OnCallAssignmentUpdate,
    OnCallContactCreate,
    OnCallContactResponse,
    OnCallContactsListResponse,
    OnCallContactUpdate,
    OnCallNowResponse,
    OnCallRosterResponse,
    OnCallSpecialtiesListResponse,
    OnCallSpecialtyCreate,
    OnCallSpecialtyResponse,
    OnCallSpecialtyUpdate,
)
from services.on_call_service import OnCallService
from utils.session import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/on-call", tags=["On Call"])

DEFAULT_ROSTER_DAYS = 14


def _service(db: Client, admin_db: Client) -> OnCallService:
    return OnCallService(db=db, admin_db=admin_db)


def _parse_boundary(value: Optional[str], field: str) -> Optional[datetime]:
    if value is None:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(
            status_code=422,
            detail=f"Parâmetro '{field}' inválido. Use ISO 8601 (YYYY-MM-DD ou completo).",
        )
    return parsed


# ── Doctor-facing reads ──────────────────────────────────────────────────────


@router.get("/now", response_model=OnCallNowResponse)
async def get_on_call_now(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """Who is on call right now, grouped by specialty, in the hospital timezone."""
    service = _service(db, admin_db)
    return service.get_now(hospital_id=current_user["hospital_id"])


@router.get("/roster", response_model=OnCallRosterResponse)
async def get_on_call_roster(
    start: Optional[str] = Query(None, description="ISO 8601; default: agora"),
    end: Optional[str] = Query(None, description="ISO 8601; default: start + 14 dias"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """On-call assignments overlapping the requested window."""
    service = _service(db, admin_db)
    hospital_id = current_user["hospital_id"]
    tz = service.get_timezone(hospital_id)

    start_at = _parse_boundary(start, "start") or datetime.now(timezone.utc)
    if start_at.tzinfo is None:
        start_at = start_at.replace(tzinfo=tz)
    end_at = _parse_boundary(end, "end") or (start_at + timedelta(days=DEFAULT_ROSTER_DAYS))
    if end_at.tzinfo is None:
        end_at = end_at.replace(tzinfo=tz)

    assignments = service.list_assignments(hospital_id=hospital_id, start=start_at, end=end_at)
    return {
        "start": start_at,
        "end": end_at,
        "timezone": str(tz),
        "assignments": assignments,
    }


@router.get("/specialties", response_model=OnCallSpecialtiesListResponse)
async def list_specialties(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """List specialties; doctors only see the active ones."""
    service = _service(db, admin_db)
    specialties = service.list_specialties(
        hospital_id=current_user["hospital_id"],
        include_inactive=current_user.get("role") == "manager",
    )
    return {"specialties": specialties}


@router.get("/contacts", response_model=OnCallContactsListResponse)
async def list_contacts(
    specialty_id: Optional[UUID] = Query(None),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """List on-call contacts; doctors only see the active ones."""
    service = _service(db, admin_db)
    contacts = service.list_contacts(
        hospital_id=current_user["hospital_id"],
        specialty_id=specialty_id,
        include_inactive=current_user.get("role") == "manager",
    )
    return {"contacts": contacts}


# ── Manager writes: specialties ──────────────────────────────────────────────


@router.post(
    "/specialties",
    response_model=OnCallSpecialtyResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_specialty(
    payload: OnCallSpecialtyCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    created = service.create_specialty(hospital_id=current_user["hospital_id"], payload=payload)
    logger.info("On-call specialty created by %s", current_user["email"])
    return created


@router.patch("/specialties/{specialty_id}", response_model=OnCallSpecialtyResponse)
async def update_specialty(
    specialty_id: UUID,
    payload: OnCallSpecialtyUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.update_specialty(
        specialty_id=specialty_id,
        hospital_id=current_user["hospital_id"],
        payload=payload,
    )


@router.delete("/specialties/{specialty_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_specialty(
    specialty_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """Soft delete a specialty, cascading to its contacts and assignments."""
    service = _service(db, admin_db)
    service.delete_specialty(specialty_id=specialty_id, hospital_id=current_user["hospital_id"])
    logger.info("On-call specialty deleted by %s", current_user["email"])
    return None


# ── Manager writes: contacts ─────────────────────────────────────────────────


@router.post(
    "/contacts",
    response_model=OnCallContactResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_contact(
    payload: OnCallContactCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    created = service.create_contact(hospital_id=current_user["hospital_id"], payload=payload)
    logger.info("On-call contact created by %s", current_user["email"])
    return created


@router.patch("/contacts/{contact_id}", response_model=OnCallContactResponse)
async def update_contact(
    contact_id: UUID,
    payload: OnCallContactUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.update_contact(
        contact_id=contact_id,
        hospital_id=current_user["hospital_id"],
        payload=payload,
    )


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(
    contact_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """Soft delete a contact and the assignments pointing at it."""
    service = _service(db, admin_db)
    service.delete_contact(contact_id=contact_id, hospital_id=current_user["hospital_id"])
    logger.info("On-call contact deleted by %s", current_user["email"])
    return None


# ── Manager writes: assignments ──────────────────────────────────────────────


@router.post(
    "/assignments",
    response_model=OnCallAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_assignment(
    payload: OnCallAssignmentCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.create_assignment(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )


@router.patch("/assignments/{assignment_id}", response_model=OnCallAssignmentResponse)
async def update_assignment(
    assignment_id: UUID,
    payload: OnCallAssignmentUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.update_assignment(
        assignment_id=assignment_id,
        hospital_id=current_user["hospital_id"],
        payload=payload,
    )


@router.delete("/assignments/{assignment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_assignment(
    assignment_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    service.delete_assignment(assignment_id=assignment_id, hospital_id=current_user["hospital_id"])
    return None
