"""
Manager routes for hospital teams and doctor team assignments.
"""

import logging
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

from utils.csrf import validate_mutation_source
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
from models.shifts import (
    HospitalShiftCreate,
    HospitalShiftReorder,
    HospitalShiftResponse,
    HospitalShiftsListResponse,
    HospitalShiftUpdate,
)
from models.teams import (
    DoctorTeamAssignmentCreate,
    DoctorTeamAssignmentResponse,
    DoctorTeamAssignmentUpdate,
    HospitalSectorCreate,
    HospitalSectorResponse,
    HospitalTeamCreate,
    HospitalTeamListItem,
    HospitalTeamSummaryResponse,
    HospitalTeamUpdate,
)
from services.audit_logger import audit_logger
from services.educational_intervention_service import EducationalInterventionService
from services.educational_risk_service import EducationalRiskService
from services.idempotency_service import idempotency_service
from services.shift_service import ShiftService
from services.team_service import TeamService

logger = logging.getLogger(__name__)
router = APIRouter()


def _validate_mutation_source(request: Request) -> None:
    """Apply the shared origin and cookie-session CSRF contract."""
    validate_mutation_source(request, getattr(request.state, "session", None))


@router.get("/cockpit", response_model=ManagerCockpitResponse)
async def get_manager_cockpit(
    risk_level: Optional[ManagerRiskLevel] = Query(default=None),
    team_id: Optional[UUID] = Query(default=None),
    track_id: Optional[UUID] = Query(default=None),
    doubt_status: Optional[DoubtStatus] = Query(default=None),
    has_schedule_exposure: Optional[bool] = Query(default=None),
    cursor: Optional[str] = Query(default=None, min_length=1, max_length=512),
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
    return service.get_cockpit(
        hospital_id=current_user["hospital_id"],
        filters=filters,
        cursor=cursor,
    )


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
    intervention_status: Optional[InterventionStatus] = Query(
        default=None, alias="status"
    ),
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
        raise HTTPException(
            status_code=400, detail="Idempotency-Key header is required"
        )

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
                "risk_factor_type": payload.risk_factor_type.value
                if payload.risk_factor_type
                else None,
                "status": created["status"],
                "due_date": created.get("due_date"),
            },
            ip_address=request.client.host if request.client else None,
        )

        return created

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"manager/interventions:create:{current_user['hospital_id']}",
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
            endpoint=(
                f"manager/interventions/{intervention_id}:update:"
                f"{current_user['hospital_id']}"
            ),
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
    include_inactive: bool = Query(default=True),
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


@router.get("/sectors", response_model=list[HospitalSectorResponse])
async def list_sectors(current_user: dict = Depends(require_role("manager"))):
    """List active sectors for the manager's hospital."""
    return TeamService().list_sectors(hospital_id=current_user["hospital_id"])


@router.post(
    "/sectors",
    response_model=HospitalSectorResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_sector(
    payload: HospitalSectorCreate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Create a sector scoped to the manager's hospital."""
    _validate_mutation_source(request)
    created = TeamService().create_sector(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )
    audit_logger.log(
        event_type="hospital_sector.created",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_sector",
        resource_id=created["id"],
        new_value={
            "name": created["name"],
            "description": created.get("description"),
            "is_active": created["is_active"],
        },
        ip_address=request.client.host if request.client else None,
    )
    return created


@router.delete("/sectors/{sector_id}", response_model=HospitalSectorResponse)
async def delete_sector(
    sector_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Soft-delete an empty sector from the manager's hospital."""
    _validate_mutation_source(request)
    deleted = TeamService().delete_sector(
        sector_id=sector_id,
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
    )
    audit_logger.log(
        event_type="hospital_sector.deleted",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_sector",
        resource_id=str(sector_id),
        old_value={
            "name": deleted["name"],
            "description": deleted.get("description"),
            "is_active": True,
        },
        new_value={"is_active": False},
        ip_address=request.client.host if request.client else None,
    )
    return deleted


@router.post(
    "/teams",
    response_model=HospitalTeamSummaryResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_team(
    payload: HospitalTeamCreate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Create a team scoped to the manager's hospital."""
    _validate_mutation_source(request)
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
            "sector_id": created.get("sector_id"),
            "description": created.get("description"),
            "is_active": created["is_active"],
        },
        ip_address=request.client.host if request.client else None,
    )

    return created


@router.put("/teams/{team_id}", response_model=HospitalTeamSummaryResponse)
async def replace_team(
    team_id: UUID,
    payload: HospitalTeamUpdate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Alias for updating team metadata or active state."""
    return await update_team(
        team_id=team_id,
        payload=payload,
        request=request,
        current_user=current_user,
    )


@router.patch("/teams/{team_id}", response_model=HospitalTeamSummaryResponse)
async def update_team(
    team_id: UUID,
    payload: HospitalTeamUpdate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Update team metadata or active state for the manager's hospital."""
    _validate_mutation_source(request)
    service = TeamService()
    before = service.get_team_or_404(
        team_id=team_id, hospital_id=current_user["hospital_id"]
    )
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
            "sector_id": before.get("sector_id"),
            "description": before.get("description"),
            "is_active": before["is_active"],
        },
        new_value={
            "name": updated["name"],
            "sector_id": updated.get("sector_id"),
            "description": updated.get("description"),
            "is_active": updated["is_active"],
        },
        ip_address=request.client.host if request.client else None,
    )

    return updated


@router.delete("/teams/{team_id}", response_model=HospitalTeamSummaryResponse)
async def delete_team(
    team_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Soft-delete a team without active doctor assignments."""
    _validate_mutation_source(request)
    deleted = TeamService().delete_team(
        team_id=team_id,
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
    )
    audit_logger.log(
        event_type="hospital_team.deleted",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_team",
        resource_id=str(team_id),
        old_value={
            "name": deleted["name"],
            "sector_id": deleted.get("sector_id"),
            "description": deleted.get("description"),
            "is_active": True,
        },
        new_value={"is_active": False},
        ip_address=request.client.host if request.client else None,
    )
    return deleted


@router.get("/shifts", response_model=HospitalShiftsListResponse)
async def list_shifts(current_user: dict = Depends(require_role("manager"))):
    """List configured shifts, including inactive ones, for the settings panel."""
    service = ShiftService()
    return {"shifts": service.list_shifts(hospital_id=current_user["hospital_id"])}


@router.post(
    "/shifts",
    response_model=HospitalShiftResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_shift(
    payload: HospitalShiftCreate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Create a shift scoped to the manager's hospital."""
    _validate_mutation_source(request)
    service = ShiftService()
    created = service.create_shift(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )

    audit_logger.log(
        event_type="hospital_shift.created",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_shift",
        resource_id=created["id"],
        new_value={
            "key": created["key"],
            "label": created["label"],
            "start_time": str(created["start_time"]),
            "end_time": str(created["end_time"]),
            "position": created["position"],
            "is_active": created["is_active"],
        },
        ip_address=request.client.host if request.client else None,
    )

    return created


@router.patch("/shifts/{shift_id}", response_model=HospitalShiftResponse)
async def update_shift(
    shift_id: UUID,
    payload: HospitalShiftUpdate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Update a shift's label, hours, colour, order or active state."""
    _validate_mutation_source(request)
    service = ShiftService()
    before = service.get_shift_or_404(
        shift_id=shift_id, hospital_id=current_user["hospital_id"]
    )
    updated = service.update_shift(
        shift_id=shift_id,
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )

    audit_logger.log(
        event_type="hospital_shift.updated",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_shift",
        resource_id=str(shift_id),
        old_value={
            "label": before["label"],
            "start_time": str(before["start_time"]),
            "end_time": str(before["end_time"]),
            "position": before["position"],
            "is_active": before["is_active"],
        },
        new_value={
            "label": updated["label"],
            "start_time": str(updated["start_time"]),
            "end_time": str(updated["end_time"]),
            "position": updated["position"],
            "is_active": updated["is_active"],
        },
        ip_address=request.client.host if request.client else None,
    )

    return updated


@router.patch("/shifts", response_model=HospitalShiftsListResponse)
async def reorder_shifts(
    payload: HospitalShiftReorder,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Persist the display order of the shift rows in the schedule grid."""
    _validate_mutation_source(request)
    service = ShiftService()
    shifts = service.reorder_shifts(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )

    audit_logger.log(
        event_type="hospital_shift.reordered",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_shift",
        resource_id=current_user["hospital_id"],
        new_value={
            "order": [
                {"id": str(item.id), "position": item.position}
                for item in payload.shifts
            ]
        },
        ip_address=request.client.host if request.client else None,
    )

    return {"shifts": shifts}


@router.delete("/shifts/{shift_id}", response_model=HospitalShiftResponse)
async def deactivate_shift(
    shift_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
):
    """Soft-delete a shift, refusing while future slots still reference it."""
    _validate_mutation_source(request)
    service = ShiftService()
    deleted = service.deactivate_shift(
        shift_id=shift_id,
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
    )

    audit_logger.log(
        event_type="hospital_shift.deactivated",
        actor_id=current_user["user_id"],
        hospital_id=current_user["hospital_id"],
        resource_type="hospital_shift",
        resource_id=str(shift_id),
        old_value={"key": deleted["key"], "is_active": True},
        new_value={"is_active": False},
        ip_address=request.client.host if request.client else None,
    )

    return deleted


@router.post(
    "/teams/{team_id}/assignments", response_model=DoctorTeamAssignmentResponse
)
async def create_team_assignment(
    team_id: UUID,
    payload: DoctorTeamAssignmentCreate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """Create an active doctor-team assignment in the manager's hospital."""
    _validate_mutation_source(request)
    service = TeamService()

    def _assign() -> dict:
        assignment = service.create_assignment(
            team_id=team_id,
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
            payload=payload,
        )

        audit_logger.log(
            event_type="doctor_team_assignment.created",
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="doctor_team_assignment",
            resource_id=assignment["id"],
            new_value={
                "doctor_id": str(payload.doctor_id),
                "team_id": str(team_id),
                "role": payload.role,
                "is_primary": payload.is_primary,
            },
            ip_address=request.client.host if request.client else None,
        )
        return assignment

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"manager/teams/{team_id}/assignments",
            handler=_assign,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to create doctor team assignment",
            extra={"team_id": str(team_id), "error_type": type(exc).__name__},
        )
        raise HTTPException(status_code=500, detail="Failed to create team assignment")


@router.patch(
    "/teams/{team_id}/assignments/{assignment_id}",
    response_model=DoctorTeamAssignmentResponse,
)
async def update_team_assignment(
    team_id: UUID,
    assignment_id: UUID,
    payload: DoctorTeamAssignmentUpdate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """Update assignment role or primary flag."""
    _validate_mutation_source(request)
    service = TeamService()

    def _update() -> dict:
        before = service._get_assignment_or_404(
            team_id=team_id,
            assignment_id=assignment_id,
            hospital_id=current_user["hospital_id"],
            active_only=True,
        )
        assignment = service.update_assignment(
            team_id=team_id,
            assignment_id=assignment_id,
            hospital_id=current_user["hospital_id"],
            payload=payload,
            actor_id=current_user["user_id"],
        )

        audit_logger.log(
            event_type="doctor_team_assignment.updated",
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="doctor_team_assignment",
            resource_id=assignment["id"],
            old_value={
                "role": before.get("role"),
                "is_primary": before.get("is_primary"),
            },
            new_value={
                "role": assignment.get("role"),
                "is_primary": assignment.get("is_primary"),
            },
            ip_address=request.client.host if request.client else None,
        )
        return assignment

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"manager/teams/{team_id}/assignments/{assignment_id}:update",
            handler=_update,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to update doctor team assignment",
            extra={
                "assignment_id": str(assignment_id),
                "error_type": type(exc).__name__,
            },
        )
        raise HTTPException(status_code=500, detail="Failed to update team assignment")


@router.delete(
    "/teams/{team_id}/assignments/{assignment_id}",
    response_model=DoctorTeamAssignmentResponse,
)
async def remove_team_assignment(
    team_id: UUID,
    assignment_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """End an active assignment while preserving history."""
    _validate_mutation_source(request)
    service = TeamService()

    def _remove() -> dict:
        assignment = service.remove_assignment(
            team_id=team_id,
            assignment_id=assignment_id,
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
        )

        audit_logger.log(
            event_type="doctor_team_assignment.ended",
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="doctor_team_assignment",
            resource_id=assignment["id"],
            old_value={"ended_at": None},
            new_value={"ended_at": assignment.get("ended_at")},
            ip_address=request.client.host if request.client else None,
        )
        return assignment

    try:
        return idempotency_service.check_and_execute(
            idempotency_key=idempotency_key,
            endpoint=f"manager/teams/{team_id}/assignments/{assignment_id}:remove",
            handler=_remove,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to remove doctor team assignment",
            extra={
                "assignment_id": str(assignment_id),
                "error_type": type(exc).__name__,
            },
        )
        raise HTTPException(status_code=500, detail="Failed to remove team assignment")


@router.post(
    "/teams/{team_id}/doctors/{doctor_id}", response_model=DoctorTeamAssignmentResponse
)
async def assign_doctor_to_team(
    team_id: UUID,
    doctor_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """Legacy alias that creates a primary doctor-team assignment."""
    _validate_mutation_source(request)
    service = TeamService()

    def _assign() -> dict:
        assignment = service.assign_doctor(
            team_id=team_id,
            doctor_id=doctor_id,
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
        )

        audit_logger.log(
            event_type="doctor_team_assignment.created",
            actor_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            resource_type="doctor_team_assignment",
            resource_id=assignment["id"],
            new_value={
                "doctor_id": str(doctor_id),
                "team_id": str(team_id),
                "role": assignment.get("role"),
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


@router.delete(
    "/teams/{team_id}/doctors/{doctor_id}", response_model=DoctorTeamAssignmentResponse
)
async def remove_doctor_from_team(
    team_id: UUID,
    doctor_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """End the active primary assignment between a doctor and a team."""
    _validate_mutation_source(request)
    service = TeamService()

    def _remove() -> dict:
        assignment = service.remove_doctor(
            team_id=team_id,
            doctor_id=doctor_id,
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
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
