"""Manager routes for mandatory learning campaign reads and creation."""

import logging
from datetime import datetime
from typing import Any, Optional, Union
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status

from core.cache import invalidate_cache
from middleware.auth import require_role
from models.mandatory_campaigns import (
    CampaignStatus,
    MandatoryCampaignActivate,
    MandatoryCampaignCreate,
    MandatoryCampaignDueDateUpdate,
    MandatoryCampaignDetailResponse,
    MandatoryCampaignListResponse,
    MandatoryCampaignResponse,
    MandatoryCampaignScopeReplace,
    MandatoryCampaignStatusResponse,
    MandatoryNextLessonResponse,
    MandatoryNoNextLessonResponse,
)
from services.audit_logger import audit_logger
from services.mandatory_campaign_service import MandatoryCampaignService

from .manager import _validate_mutation_source

logger = logging.getLogger(__name__)
router = APIRouter()
doctor_router = APIRouter()


def _require_idempotency_key(value: Optional[str]) -> str:
    if not value or not value.strip():
        raise HTTPException(
            status_code=400, detail="Idempotency-Key header is required"
        )
    key = value.strip()
    if len(key) > 255:
        raise HTTPException(status_code=422, detail="Idempotency-Key is too long")
    return key


@doctor_router.get(
    "/my-next-lesson",
    response_model=Union[MandatoryNextLessonResponse, MandatoryNoNextLessonResponse],
)
async def get_my_next_mandatory_lesson(
    current_user: dict = Depends(require_role("doctor")),
):
    """Return the deterministic next lesson for the authenticated doctor."""
    result = MandatoryCampaignService().get_next_lesson(
        hospital_id=current_user["hospital_id"],
        doctor_id=current_user["user_id"],
    )
    return result if result is not None else {"lesson": None}


def _mutation_endpoint(
    operation: str,
    hospital_id: str,
    actor_id: str,
    campaign_id: Optional[UUID] = None,
) -> str:
    """Namespace idempotency records so replay cannot cross tenant or actor."""
    parts = ["manager", "mandatory-campaigns"]
    if campaign_id is not None:
        parts.append(str(campaign_id))
    parts.append(operation)
    parts.extend((hospital_id, actor_id))
    return ":".join(parts)


def _build_audit(
    request: Request,
    event_type: str,
    actor_id: str,
    hospital_id: str,
    resource_id: UUID,
    old_value: Optional[dict[str, Any]],
    new_value: Optional[dict[str, Any]],
) -> dict[str, Any]:
    created_at = datetime.utcnow().isoformat()
    ip_address = request.client.host if request.client else None
    return {
        "event_type": event_type,
        "resource_type": "mandatory_track_campaign",
        "resource_id": str(resource_id),
        "old_value": old_value,
        "new_value": new_value,
        "ip_address": ip_address,
        "user_agent": request.headers.get("user-agent"),
        "created_at": created_at,
        "signature": audit_logger.build_mutation_signature(
            event_type=event_type,
            actor_id=actor_id,
            hospital_id=hospital_id,
            resource_type="mandatory_track_campaign",
            resource_id=str(resource_id),
            old_value=old_value,
            new_value=new_value,
            ip_address=ip_address,
            created_at=created_at,
        ),
    }


async def _invalidate_campaign_caches(hospital_id: str) -> None:
    await invalidate_cache(f"mandatory_campaigns:{hospital_id}:*")
    await invalidate_cache(f"manager:cockpit:{hospital_id}:*")
    await invalidate_cache(f"mandatory_campaigns:next-lesson:{hospital_id}:*")


@router.get("", response_model=MandatoryCampaignListResponse)
async def list_mandatory_campaigns(
    campaign_status: Optional[CampaignStatus] = Query(default=None, alias="status"),
    track_id: Optional[UUID] = Query(default=None),
    cursor: Optional[str] = Query(default=None, max_length=512),
    limit: int = Query(default=20, ge=1, le=50),
    current_user: dict = Depends(require_role("manager")),
):
    """List current campaigns or explicitly requested archived history."""
    return MandatoryCampaignService().list_campaigns(
        hospital_id=current_user["hospital_id"],
        campaign_status=campaign_status,
        track_id=track_id,
        cursor=cursor,
        limit=limit,
    )


@router.get("/{campaign_id}", response_model=MandatoryCampaignDetailResponse)
async def get_mandatory_campaign(
    campaign_id: UUID,
    current_user: dict = Depends(require_role("manager")),
):
    """Return campaign configuration and aggregate assignment counters."""
    return MandatoryCampaignService().get_campaign_detail(
        campaign_id=campaign_id,
        hospital_id=current_user["hospital_id"],
    )


@router.post(
    "",
    response_model=MandatoryCampaignDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_mandatory_campaign(
    payload: MandatoryCampaignCreate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """Create one current draft campaign for a hospital track."""
    _validate_mutation_source(request)
    idempotency_key = _require_idempotency_key(idempotency_key)

    service = MandatoryCampaignService()
    campaign_id = uuid4()
    hospital_id = current_user["hospital_id"]
    actor_id = current_user["user_id"]
    endpoint = _mutation_endpoint("create", hospital_id, actor_id)

    try:
        mutation = service.create_campaign_atomic(
            campaign_id=campaign_id,
            hospital_id=hospital_id,
            actor_id=actor_id,
            track_id=payload.track_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            audit=_build_audit(
                request,
                "mandatory_campaign.created",
                actor_id,
                hospital_id,
                campaign_id,
                None,
                {
                    "track_id": str(payload.track_id),
                    "status": CampaignStatus.DRAFT.value,
                },
            ),
        )
        resolved_campaign_id = UUID(str(mutation["response"]["campaign_id"]))
        if not mutation.get("replayed", False):
            await _invalidate_campaign_caches(hospital_id)
        result = service.get_campaign_detail(
            campaign_id=resolved_campaign_id,
            hospital_id=hospital_id,
        )
        return result
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to create mandatory campaign",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=500, detail="Failed to create campaign"
        ) from exc


@router.put("/{campaign_id}/scope", response_model=MandatoryCampaignDetailResponse)
async def replace_mandatory_campaign_scope(
    campaign_id: UUID,
    payload: MandatoryCampaignScopeReplace,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """Replace scope for a draft or active campaign and reconcile eligibility atomically."""
    _validate_mutation_source(request)
    key = _require_idempotency_key(idempotency_key)
    service = MandatoryCampaignService()
    hospital_id = current_user["hospital_id"]
    actor_id = current_user["user_id"]
    endpoint = _mutation_endpoint("scope", hospital_id, actor_id, campaign_id)

    try:
        before = service.get_campaign_detail(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        new_scope = {
            "team_ids": [str(team_id) for team_id in payload.team_ids],
            "sector_ids": [str(sector_id) for sector_id in payload.sector_ids],
            "doctor_overrides": [
                {"doctor_id": str(item.doctor_id), "action": item.action.value}
                for item in payload.doctor_overrides
            ],
        }
        mutation = service.replace_scope(
            campaign_id=campaign_id,
            hospital_id=hospital_id,
            actor_id=actor_id,
            team_ids=payload.team_ids,
            sector_ids=payload.sector_ids,
            doctor_overrides=new_scope["doctor_overrides"],
            idempotency_key=key,
            endpoint=endpoint,
            audit=_build_audit(
                request,
                "mandatory_campaign.scope_replaced",
                actor_id,
                hospital_id,
                campaign_id,
                {
                    "team_ids": [item["team_id"] for item in before["team_scopes"]],
                    "sector_ids": [
                        item["sector_id"] for item in before["sector_scopes"]
                    ],
                    "doctor_overrides": before["doctor_overrides"],
                },
                new_scope,
            ),
        )
        if not mutation.get("replayed", False):
            await _invalidate_campaign_caches(hospital_id)
        result = service.get_campaign_detail(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        return result
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to replace mandatory campaign scope",
            extra={"campaign_id": str(campaign_id), "error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=500, detail="Failed to replace campaign scope"
        ) from exc


@router.post("/{campaign_id}/activate", response_model=MandatoryCampaignDetailResponse)
async def activate_mandatory_campaign(
    campaign_id: UUID,
    payload: MandatoryCampaignActivate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """Activate a draft campaign and materialize its initial assignments."""
    _validate_mutation_source(request)
    key = _require_idempotency_key(idempotency_key)
    service = MandatoryCampaignService()
    hospital_id = current_user["hospital_id"]
    actor_id = current_user["user_id"]
    endpoint = _mutation_endpoint("activate", hospital_id, actor_id, campaign_id)

    try:
        before = service._get_campaign_or_404(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        mutation = service.activate_campaign(
            campaign_id=campaign_id,
            hospital_id=hospital_id,
            actor_id=actor_id,
            due_date=payload.current_due_date.isoformat(),
            idempotency_key=key,
            endpoint=endpoint,
            audit=_build_audit(
                request,
                "mandatory_campaign_activated",
                actor_id,
                hospital_id,
                campaign_id,
                {"status": before.get("status")},
                {
                    "status": CampaignStatus.ACTIVE.value,
                    "current_due_date": payload.current_due_date.isoformat(),
                },
            ),
        )
        if not mutation.get("replayed", False):
            await _invalidate_campaign_caches(hospital_id)
        response = mutation.get("response")
        if isinstance(response, dict) and response.get("id"):
            return response
        return service.get_campaign_detail(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to activate mandatory campaign",
            extra={"campaign_id": str(campaign_id), "error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=500, detail="Failed to activate campaign"
        ) from exc


@router.patch("/{campaign_id}/due-date", response_model=MandatoryCampaignResponse)
async def update_mandatory_campaign_due_date(
    campaign_id: UUID,
    payload: MandatoryCampaignDueDateUpdate,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """Update a draft or active campaign due date without changing its origin date."""
    _validate_mutation_source(request)
    key = _require_idempotency_key(idempotency_key)
    service = MandatoryCampaignService()
    hospital_id = current_user["hospital_id"]
    actor_id = current_user["user_id"]
    endpoint = _mutation_endpoint("due-date", hospital_id, actor_id, campaign_id)

    try:
        before = service._get_campaign_or_404(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        mutation = service.update_due_date(
            campaign_id=campaign_id,
            hospital_id=hospital_id,
            actor_id=actor_id,
            due_date=payload.current_due_date.isoformat(),
            idempotency_key=key,
            endpoint=endpoint,
            audit=_build_audit(
                request,
                "mandatory_campaign.due_date_updated",
                actor_id,
                hospital_id,
                campaign_id,
                {
                    "original_due_date": before.get("original_due_date"),
                    "current_due_date": before.get("current_due_date"),
                },
                {"current_due_date": payload.current_due_date.isoformat()},
            ),
        )
        if not mutation.get("replayed", False):
            await _invalidate_campaign_caches(hospital_id)
        result = service.get_campaign_detail(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        return result
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to update mandatory campaign due date",
            extra={"campaign_id": str(campaign_id), "error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=500, detail="Failed to update campaign due date"
        ) from exc


@router.post("/{campaign_id}/archive", response_model=MandatoryCampaignStatusResponse)
async def archive_mandatory_campaign(
    campaign_id: UUID,
    request: Request,
    current_user: dict = Depends(require_role("manager")),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    """Archive a draft or active campaign; archived is terminal."""
    _validate_mutation_source(request)
    key = _require_idempotency_key(idempotency_key)
    service = MandatoryCampaignService()
    hospital_id = current_user["hospital_id"]
    actor_id = current_user["user_id"]
    endpoint = _mutation_endpoint("archive", hospital_id, actor_id, campaign_id)

    try:
        before = service._get_campaign_or_404(
            campaign_id=campaign_id, hospital_id=hospital_id
        )
        mutation = service.archive_campaign(
            campaign_id=campaign_id,
            hospital_id=hospital_id,
            actor_id=actor_id,
            idempotency_key=key,
            endpoint=endpoint,
            audit=_build_audit(
                request,
                "mandatory_campaign.archived",
                actor_id,
                hospital_id,
                campaign_id,
                {"status": before.get("status")},
                {"status": CampaignStatus.ARCHIVED.value},
            ),
        )
        if not mutation.get("replayed", False):
            await _invalidate_campaign_caches(hospital_id)
        return mutation["response"]
    except HTTPException:
        raise
    except Exception as exc:
        logger.error(
            "Failed to archive mandatory campaign",
            extra={"campaign_id": str(campaign_id), "error_type": type(exc).__name__},
        )
        raise HTTPException(
            status_code=500, detail="Failed to archive campaign"
        ) from exc
