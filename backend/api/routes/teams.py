"""Public hospital team routes scoped to the authenticated user."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from models.teams import (
    HospitalTeamResponse,
    HospitalTeamsListResponse,
    MyTeamResponse,
    MyTeamSummaryResponse,
)
from services.team_service import TeamService
from utils.session import get_current_user

router = APIRouter()


@router.get("", response_model=HospitalTeamsListResponse)
async def list_teams(current_user: dict = Depends(get_current_user)):
    """Return hospital teams visible to the authenticated user."""
    service = TeamService()
    teams = service.list_teams(
        hospital_id=current_user["hospital_id"],
        include_inactive=current_user.get("role") == "manager",
    )
    return {"teams": teams}


@router.get("/my-team", response_model=MyTeamResponse)
async def get_my_team(current_user: dict = Depends(get_current_user)):
    """Return the active team context for the current doctor."""
    if current_user.get("role") != "doctor":
        raise HTTPException(status_code=403, detail="Only doctors can view their team")

    service = TeamService()
    return service.get_my_team(
        hospital_id=current_user["hospital_id"],
        doctor_id=current_user["user_id"],
    )


@router.get("/my-team/summary", response_model=MyTeamSummaryResponse)
async def get_my_team_summary(current_user: dict = Depends(get_current_user)):
    """Return private team, sector, role, and primary-association data."""
    if current_user.get("role") != "doctor":
        raise HTTPException(
            status_code=403, detail="Only doctors can view their team summary"
        )

    service = TeamService()
    return service.get_my_team_summary(
        hospital_id=current_user["hospital_id"],
        doctor_id=current_user["user_id"],
    )


@router.get("/{team_id}", response_model=HospitalTeamResponse)
async def get_team(team_id: UUID, current_user: dict = Depends(get_current_user)):
    """Return one team, requiring active membership for doctors."""
    service = TeamService()
    return service.get_team_detail_for_user(team_id=team_id, current_user=current_user)
