"""
Manager routes for hospital teams and doctor team assignments.
"""

import logging
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

from middleware.auth import require_role
from models.educational_interventions import (
    EducationalInterventionCreate,
    EducationalInterventionFilters,
    EducationalInterventionResponse,
    EducationalInterventionUpdate,
    InterventionStatus,
)
from models.doubts import DoubtStatus
from models.manager import (
    DoctorDossier,
    ManagerCockpitFilters,
    ManagerCockpitResponse,
    ManagerRiskLevel,
    TeamDossier,
    TrackManagementIndicatorsResponse,
)
from models.teams import (
    DoctorTeamAssignmentResponse,
    HospitalTeamCreate,
    HospitalTeamListItem,
    HospitalTeamUpdate,
)
from services.audit_logger import audit_logger
from services.educational_intervention_service import EducationalInterventionService
from services.educational_risk_service import EducationalRiskService
from services.idempotency_service import idempotency_service
from services.team_service import TeamService

logger = logging.getLogger(__name__)
router = APIRouter()


@router.get("/cockpit", response_model=ManagerCockpitResponse)
async def get_manager_cockpit(
    risk_level: Optional[ManagerRiskLevel] = Query(default=None),
    team_id: Optional[UUID] = Query(default=None),
    track_id: Optional[UUID] = Query(default=None),
    doubt_status: Optional[DoubtStatus] = Query(default=None),
    has_schedule_exposure: Optional[bool] = Query(default=None),
    current_user: dict = Depends(require_role("manager")),
):
    """Return the hospital-scoped operational cockpit grouped by team."""
    service = EducationalRiskService()
    filters = ManagerCockpitFilters(
        risk_level=risk_level,
        team_id=team_id,
        track_id=track_id,
        doubt_status=doubt_status,
        has_schedule_exposure=has_schedule_exposure,
    )
    return service.get_cockpit(hospital_id=current_user["hospital_id"], filters=filters)


@router.get("/teams/{team_id}/dossier", response_model=TeamDossier)
async def get_team_dossier(
    team_id: UUID,
    current_user: dict = Depends(require_role("manager")),
):
    """Return the managerial educational dossier for one hospital team."""
    service = EducationalRiskService()
    return service.get_team_dossier(
        hospital_id=current_user["hospital_id"],
        team_id=str(team_id),
    )


@router.get("/doctors/{doctor_id}/dossier", response_model=DoctorDossier)
async def get_doctor_dossier(
    doctor_id: UUID,
    current_user: dict = Depends(require_role("manager")),
):
    """Return the managerial educational dossier for one hospital doctor."""
    service = EducationalRiskService()
    return service.get_doctor_dossier(
        hospital_id=current_user["hospital_id"],
        doctor_id=str(doctor_id),
    )


@router.get("/tracks/indicators", response_model=TrackManagementIndicatorsResponse)
async def get_track_indicators(
    track_id: Optional[UUID] = Query(default=None),
    team_id: Optional[UUID] = Query(default=None),
    current_user: dict = Depends(require_role("manager")),
):
    """Return hospital-scoped managerial indicators for training tracks."""
    service = EducationalRiskService()
    return service.get_track_indicators(
        hospital_id=current_user["hospital_id"],
        track_id=str(track_id) if track_id else None,
        team_id=str(team_id) if team_id else None,
    )


@router.get("/interventions", response_model=list[EducationalInterventionResponse])
async def list_interventions(
    team_id: Optional[UUID] = Query(default=None),
    doctor_id: Optional[UUID] = Query(default=None),
    track_id: Optional[UUID] = Query(default=None),
    doubt_id: Optional[UUID] = Query(default=None),
    intervention_status: Optional[InterventionStatus] = Query(default=None, alias="status"),
    is_overdue: Optional[bool] = Query(default=None),
    current_user: dict = Depends(require_role("manager")),
):
    """List educational interventions scoped to the manager's hospital."""
    service = EducationalInterventionService()
    filters = EducationalInterventionFilters(
        team_id=team_id,
        doctor_id=doctor_id,
        track_id=track_id,
        doubt_id=doubt_id,
        status=intervention_status,
        is_overdue=is_overdue,
    )
    return service.list_interventions(
        hospital_id=current_user["hospital_id"],
        filters=filters,
    )


@router.post(
    "/interventions",
    response_model=EducationalInterventionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_intervention(
    payload: EducationalInterventionCreate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """Create a managerial educational intervention idempotently."""
    if not idempotency_key:
        raise HTTPException(status_code=400, detail="Idempotency-Key header is required")

    service = EducationalInterventionService()

    def _create() -> dict:
        created = service.create_intervention(
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
            payload=payload,
        )

        audit_logger.log(
            event_type="educational_intervention.created",
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="educational_intervention",
            resource_id=created["id"],
            new_value={
                "team_id": str(payload.team_id),
                "doctor_id": str(payload.doctor_id) if payload.doctor_id else None,
                "track_id": str(payload.track_id) if payload.track_id else None,
                "doubt_id": str(payload.doubt_id) if payload.doubt_id else None,
                "status": created["status"],
                "due_date": created.get("due_date"),
            },
            ip_address=request.client.host if request.client else None,
        )

        return created

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint="manager/interventions:create",
            handler=_create,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to create educational intervention",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(status_code=500, detail="Failed to create intervention")


@router.patch(
    "/interventions/{intervention_id}",
    response_model=EducationalInterventionResponse,
)
async def update_intervention(
    intervention_id: UUID,
    payload: EducationalInterventionUpdate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """Update allowed fields and status for a hospital-scoped intervention."""
    service = EducationalInterventionService()

    def _update() -> dict:
        result = service.update_intervention(
            intervention_id=intervention_id,
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
            payload=payload,
        )
        before = result["before"]
        updated = result["after"]

        audit_logger.log(
            event_type="educational_intervention.updated",
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="educational_intervention",
            resource_id=str(intervention_id),
            old_value={
                "title": before["title"],
                "description": before.get("description"),
                "status": before["status"],
                "responsible_id": before.get("responsible_id"),
                "due_date": before.get("due_date"),
                "result_note": before.get("result_note"),
            },
            new_value={
                "title": updated["title"],
                "description": updated.get("description"),
                "status": updated["status"],
                "responsible_id": updated.get("responsible_id"),
                "due_date": updated.get("due_date"),
                "result_note": updated.get("result_note"),
            },
            ip_address=request.client.host if request.client else None,
        )

        return updated

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"manager/interventions/{intervention_id}:update",
            handler=_update,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to update educational intervention",
            extra={
                "intervention_id": str(intervention_id),
                "error_type": type(exc).__name__,
            },
        )
        raise HTTPException(status_code=500, detail="Failed to update intervention")


@router.get("/teams", response_model=list[HospitalTeamListItem])
async def list_teams(
    is_active: Optional[bool] = Query(default=None),
    include_inactive: bool = Query(default=False),
    search: Optional[str] = Query(default=None, max_length=160),
    current_user: dict = Depends(require_role("manager")),
):
    """List teams for the manager's hospital."""
    service = TeamService()
    return service.list_teams(
        hospital_id=current_user["hospital_id"],
        is_active=is_active,
        include_inactive=include_inactive,
        search=search,
    )


@router.post("/teams", response_model=HospitalTeamListItem, status_code=status.HTTP_201_CREATED)
async def create_team(
    payload: HospitalTeamCreate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Create a team scoped to the manager's hospital."""
    service = TeamService()
    created = service.create_team(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )

    audit_logger.log(
        event_type="hospital_team.created",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_team",
        resource_id=created["id"],
        new_value={
            "name": created["name"],
            "description": created.get("description"),
            "is_active": created["is_active"],
        },
        ip_address=request.client.host if request.client else None,
    )

    return created


@router.patch("/teams/{team_id}", response_model=HospitalTeamListItem)
async def update_team(
    team_id: UUID,
    payload: HospitalTeamUpdate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Update team metadata or active state for the manager's hospital."""
    service = TeamService()
    before = service.get_team_or_404(team_id=team_id, hospital_id=current_user["hospital_id"])
    updated = service.update_team(
        team_id=team_id,
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )

    audit_logger.log(
        event_type="hospital_team.updated",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_team",
        resource_id=str(team_id),
        old_value={
            "name": before["name"],
            "description": before.get("description"),
            "is_active": before["is_active"],
        },
        new_value={
            "name": updated["name"],
            "description": updated.get("description"),
            "is_active": updated["is_active"],
        },
        ip_address=request.client.host if request.client else None,
    )

    return updated


@router.post("/teams/{team_id}/doctors/{doctor_id}", response_model=DoctorTeamAssignmentResponse)
async def assign_doctor_to_team(
    team_id: UUID,
    doctor_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """Assign or move a doctor's primary team while preserving assignment history."""
    service = TeamService()

    def _assign() -> dict:
        result = service.assign_doctor(
            team_id=team_id,
            doctor_id=doctor_id,
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
        )
        assignment = result["assignment"]
        previous = result.get("previous_assignment")
        created = result.get("created", True)

        audit_logger.log(
            event_type=(
                "doctor_team_assignment.created"
                if created
                else "doctor_team_assignment.unchanged"
            ),
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="doctor_team_assignment",
            resource_id=assignment["id"],
            old_value={
                "previous_assignment_id": previous.get("id") if previous else None,
                "previous_team_id": previous.get("team_id") if previous else None,
            },
            new_value={
                "doctor_id": str(doctor_id),
                "team_id": str(team_id),
                "is_primary": True,
            },
            ip_address=request.client.host if request.client else None,
        )

        return assignment

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"manager/teams/{team_id}/doctors/{doctor_id}/assign",
            handler=_assign,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to assign doctor to team",
            extra={"team_id": str(team_id), "error_type": type(exc).__name__},
        )
        raise HTTPException(status_code=500, detail="Failed to assign doctor to team")


@router.delete("/teams/{team_id}/doctors/{doctor_id}", response_model=DoctorTeamAssignmentResponse)
async def remove_doctor_from_team(
    team_id: UUID,
    doctor_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """End the active primary assignment between a doctor and a team."""
    service = TeamService()

    def _remove() -> dict:
        assignment = service.remove_doctor(
            team_id=team_id,
            doctor_id=doctor_id,
            hospital_id=current_user["hospital_id"],
        )

        audit_logger.log(
            event_type="doctor_team_assignment.ended",
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="doctor_team_assignment",
            resource_id=assignment["id"],
            old_value={
                "doctor_id": str(doctor_id),
                "team_id": str(team_id),
                "ended_at": None,
            },
            new_value={
                "doctor_id": str(doctor_id),
                "team_id": str(team_id),
                "ended_at": assignment.get("ended_at"),
            },
            ip_address=request.client.host if request.client else None,
        )

        return assignment

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"manager/teams/{team_id}/doctors/{doctor_id}/remove",
            handler=_remove,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to remove doctor from team",
            extra={"team_id": str(team_id), "error_type": type(exc).__name__},
        )
        raise HTTPException(status_code=500, detail="Failed to remove doctor from team")
