"""Manager-only routes for PA context selection and insurance plans."""

from __future__ import annotations

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from supabase import Client

from core.database import get_db
from middleware.auth import require_role
from models.pa_results import (
    PAContextListQuery,
    PACampaignListResponse,
    PAEntryStatus,
    PAEntriesQuery,
    PAHistoryQuery,
    PAInsurancePlanCreate,
    PAInsurancePlanItem,
    PAInsurancePlanListResponse,
    PAInsurancePlanStatusResponse,
    PAInsurancePlanStatusUpdate,
    PAOperationalEntryCorrection,
    PAOperationalEntryCreate,
    PAOperationalEntryReopen,
    PAOperationalEntryListResponse,
    PAOperationalHistoryResponse,
    PAOperationalEntryVersionResponse,
    PAOperationalEntryVoid,
    AnalysisResponse,
    PAVersionType,
    PASectorListResponse,
)
from services.pa_results_service import PAAuditContext, PAResultsService, PACursorError
from utils.rate_limiter import rate_limit_by_user_and_hospital

from .manager import _validate_mutation_source

router = APIRouter()
_manager = require_role("manager")
check_pa_mutation_rate_limit = rate_limit_by_user_and_hospital(
    max_requests=30,
    window_seconds=5 * 60,
    prefix="pa_results_mutation",
    message="Limite de mutacoes do PA atingido. Tente novamente mais tarde.",
    user_dependency=_manager,
)
check_pa_analysis_rate_limit = rate_limit_by_user_and_hospital(
    max_requests=60,
    window_seconds=60,
    prefix="pa_results_analysis",
    message="Limite de consultas analiticas do PA atingido. Tente novamente mais tarde.",
    user_dependency=_manager,
)


def _context_query(
    cursor: str | None,
    limit: int,
    include_inactive: bool,
) -> PAContextListQuery:
    """Build the common context query contract and map cursor errors."""
    try:
        return PAContextListQuery(
            cursor=cursor,
            limit=limit,
            include_inactive=include_inactive,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail="Invalid PA context pagination"
        ) from exc


def _audit_context(request: Request, current_user: dict) -> PAAuditContext:
    """Create audit metadata from the authenticated session and request."""
    return PAAuditContext(
        actor_id=str(current_user["user_id"]),
        hospital_id=str(current_user["hospital_id"]),
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )


def _entries_query(
    cursor: str | None,
    limit: int,
    sector_id: UUID | None,
    insurance_plan_id: UUID | None,
    competence_from: date | None,
    competence_to: date | None,
    include_void: bool,
) -> PAEntriesQuery:
    """Build and validate the operational entry read contract."""
    try:
        return PAEntriesQuery(
            cursor=cursor,
            limit=limit,
            sector_id=sector_id,
            insurance_plan_id=insurance_plan_id,
            competence_from=competence_from,
            competence_to=competence_to,
            include_void=include_void,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Invalid PA entry filters") from exc


def _history_query(
    sector_id: UUID,
    insurance_plan_id: UUID,
    competence_month: date | None,
    version_type: PAVersionType | None,
    version_status: PAEntryStatus | None,
    entry_id: UUID | None,
    version_id: UUID | None,
    cursor: str | None,
    limit: int,
) -> PAHistoryQuery:
    """Build and validate the append-only history read contract."""
    try:
        return PAHistoryQuery(
            sector_id=sector_id,
            insurance_plan_id=insurance_plan_id,
            competence_month=competence_month,
            version_type=version_type,
            status=version_status,
            entry_id=entry_id,
            version_id=version_id,
            cursor=cursor,
            limit=limit,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail="Invalid PA history filters"
        ) from exc


@router.get("/campaigns", response_model=PACampaignListResponse)
async def list_pa_campaigns(
    cursor: str | None = Query(default=None, max_length=512),
    limit: int = Query(default=50, ge=1, le=100),
    include_inactive: bool = Query(default=False),
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
) -> PACampaignListResponse:
    """List campaign contexts for the manager's hospital."""
    try:
        result = PAResultsService(db).list_campaigns(
            str(current_user["hospital_id"]),
            _context_query(cursor, limit, include_inactive),
        )
    except PACursorError as exc:
        raise HTTPException(
            status_code=422, detail="Invalid PA context cursor"
        ) from exc
    return PACampaignListResponse.model_validate(result)


@router.get("/sectors", response_model=PASectorListResponse)
async def list_pa_sectors(
    campaign_id: UUID = Query(...),
    cursor: str | None = Query(default=None, max_length=512),
    limit: int = Query(default=50, ge=1, le=100),
    include_inactive: bool = Query(default=False),
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
) -> PASectorListResponse:
    """List sectors available for one hospital-scoped campaign."""
    try:
        result = PAResultsService(db).list_sectors(
            str(current_user["hospital_id"]),
            campaign_id,
            _context_query(cursor, limit, include_inactive),
        )
    except PACursorError as exc:
        raise HTTPException(
            status_code=422, detail="Invalid PA context cursor"
        ) from exc
    return PASectorListResponse.model_validate(result)


@router.get("/insurance-plans", response_model=PAInsurancePlanListResponse)
async def list_pa_insurance_plans(
    include_inactive: bool = Query(default=False),
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
) -> PAInsurancePlanListResponse:
    """List plans for the authenticated manager's hospital."""
    result = PAResultsService(db).list_insurance_plans(
        str(current_user["hospital_id"]),
        include_inactive=include_inactive,
    )
    return PAInsurancePlanListResponse.model_validate(result)


@router.get("/entries", response_model=PAOperationalEntryListResponse)
async def list_pa_operational_entries(
    cursor: str | None = Query(default=None, max_length=512),
    limit: int = Query(default=50, ge=1, le=100),
    sector_id: UUID | None = Query(default=None),
    insurance_plan_id: UUID | None = Query(default=None),
    competence_from: date | None = Query(default=None),
    competence_to: date | None = Query(default=None),
    include_void: bool = Query(default=False),
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
) -> PAOperationalEntryListResponse:
    """List current PA versions, optionally including latest void contexts."""
    query_params = _entries_query(
        cursor,
        limit,
        sector_id,
        insurance_plan_id,
        competence_from,
        competence_to,
        include_void,
    )
    try:
        result = PAResultsService(db).list_entries(
            str(current_user["hospital_id"]),
            query_params,
        )
    except PACursorError as exc:
        raise HTTPException(status_code=422, detail="Invalid PA entry cursor") from exc
    return PAOperationalEntryListResponse.model_validate(result)


@router.get("/history", response_model=PAOperationalHistoryResponse)
async def list_pa_operational_history(
    sector_id: UUID = Query(...),
    insurance_plan_id: UUID = Query(...),
    competence_month: date | None = Query(default=None),
    version_type: PAVersionType | None = Query(default=None),
    version_status: PAEntryStatus | None = Query(default=None, alias="status"),
    entry_id: UUID | None = Query(default=None),
    version_id: UUID | None = Query(default=None),
    cursor: str | None = Query(default=None, max_length=512),
    limit: int = Query(default=50, ge=1, le=100),
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
) -> PAOperationalHistoryResponse:
    """List complete version history for a sector and insurance plan."""
    query_params = _history_query(
        sector_id,
        insurance_plan_id,
        competence_month,
        version_type,
        version_status,
        entry_id,
        version_id,
        cursor,
        limit,
    )
    try:
        result = PAResultsService(db).list_history(
            str(current_user["hospital_id"]),
            query_params,
        )
    except PACursorError as exc:
        raise HTTPException(
            status_code=422, detail="Invalid PA history cursor"
        ) from exc
    return PAOperationalHistoryResponse.model_validate(result)


@router.get(
    "/analysis",
    response_model=AnalysisResponse,
    dependencies=[Depends(check_pa_analysis_rate_limit)],
)
async def get_pa_analysis(
    campaign_id: UUID = Query(...),
    sector_id: UUID = Query(...),
    insurance_plan_id: UUID = Query(...),
    window_days: int = Query(default=90),
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
) -> AnalysisResponse:
    """Return the authoritative manager-only PA analysis for one context."""
    result = PAResultsService(db).analyze(
        str(current_user["hospital_id"]),
        campaign_id,
        sector_id,
        insurance_plan_id,
        window_days,
    )
    return AnalysisResponse.model_validate(result)


@router.post(
    "/insurance-plans",
    response_model=PAInsurancePlanItem,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(check_pa_mutation_rate_limit)],
)
async def create_pa_insurance_plan(
    payload: PAInsurancePlanCreate,
    request: Request,
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
    content_type: str | None = Header(default=None, alias="Content-Type"),
) -> PAInsurancePlanItem:
    """Create an active plan through a tenant-aware RPC."""
    _validate_mutation_source(request)
    _require_json(content_type)
    result = PAResultsService(db).create_insurance_plan(
        payload,
        _audit_context(request, current_user),
    )
    return PAInsurancePlanItem.model_validate(result)


@router.patch(
    "/insurance-plans/{plan_id}/status",
    response_model=PAInsurancePlanStatusResponse,
    dependencies=[Depends(check_pa_mutation_rate_limit)],
)
async def update_pa_insurance_plan_status(
    plan_id: UUID,
    payload: PAInsurancePlanStatusUpdate,
    request: Request,
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
    content_type: str | None = Header(default=None, alias="Content-Type"),
) -> PAInsurancePlanStatusResponse:
    """Activate or deactivate a plan with a contextual reason."""
    _validate_mutation_source(request)
    _require_json(content_type)
    result = PAResultsService(db).update_insurance_plan_status(
        plan_id,
        payload,
        _audit_context(request, current_user),
    )
    return PAInsurancePlanStatusResponse.model_validate(result)


@router.post(
    "/entries",
    response_model=PAOperationalEntryVersionResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(check_pa_mutation_rate_limit)],
)
async def create_pa_operational_entry(
    payload: PAOperationalEntryCreate,
    request: Request,
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
    content_type: str | None = Header(default=None, alias="Content-Type"),
) -> PAOperationalEntryVersionResponse:
    """Create the initial active version of a monthly aggregate entry."""
    _validate_mutation_source(request)
    _require_json(content_type)
    result = PAResultsService(db).create_operational_entry(
        payload,
        _audit_context(request, current_user),
    )
    return PAOperationalEntryVersionResponse.model_validate(result)


@router.post(
    "/entries/{entry_id}/correction",
    response_model=PAOperationalEntryVersionResponse,
    dependencies=[Depends(check_pa_mutation_rate_limit)],
)
@router.post(
    "/entries/{entry_id}/correct",
    response_model=PAOperationalEntryVersionResponse,
    include_in_schema=False,
    dependencies=[Depends(check_pa_mutation_rate_limit)],
)
async def correct_pa_operational_entry(
    entry_id: UUID,
    payload: PAOperationalEntryCorrection,
    request: Request,
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
    content_type: str | None = Header(default=None, alias="Content-Type"),
) -> PAOperationalEntryVersionResponse:
    """Append a correction from the expected current active version."""
    _validate_mutation_source(request)
    _require_json(content_type)
    result = PAResultsService(db).correct_operational_entry(
        entry_id,
        payload,
        _audit_context(request, current_user),
    )
    return PAOperationalEntryVersionResponse.model_validate(result)


@router.post(
    "/entries/{entry_id}/void",
    response_model=PAOperationalEntryVersionResponse,
    dependencies=[Depends(check_pa_mutation_rate_limit)],
)
async def void_pa_operational_entry(
    entry_id: UUID,
    payload: PAOperationalEntryVoid,
    request: Request,
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
    content_type: str | None = Header(default=None, alias="Content-Type"),
) -> PAOperationalEntryVersionResponse:
    """Append a void version and make the entry non-current."""
    _validate_mutation_source(request)
    _require_json(content_type)
    result = PAResultsService(db).void_operational_entry(
        entry_id,
        payload,
        _audit_context(request, current_user),
    )
    return PAOperationalEntryVersionResponse.model_validate(result)


@router.post(
    "/entries/{entry_id}/reopen",
    response_model=PAOperationalEntryVersionResponse,
    dependencies=[Depends(check_pa_mutation_rate_limit)],
)
async def reopen_pa_operational_entry(
    entry_id: UUID,
    payload: PAOperationalEntryReopen,
    request: Request,
    current_user: dict = Depends(_manager),
    db: Client = Depends(get_db),
    content_type: str | None = Header(default=None, alias="Content-Type"),
) -> PAOperationalEntryVersionResponse:
    """Append a new active version after the latest void version."""
    _validate_mutation_source(request)
    _require_json(content_type)
    result = PAResultsService(db).reopen_operational_entry(
        entry_id,
        payload,
        _audit_context(request, current_user),
    )
    return PAOperationalEntryVersionResponse.model_validate(result)


def _require_json(content_type: str | None) -> None:
    """Reject mutating requests without an application/json content type."""
    if not content_type or not content_type.lower().startswith("application/json"):
        raise HTTPException(
            status_code=415, detail="Content-Type must be application/json"
        )
