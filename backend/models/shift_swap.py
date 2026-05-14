"""
SL Academy Platform - Shift Swap Models
Pydantic models for shift swap request/response.
"""

from datetime import datetime
from enum import Enum
from typing import Any, Dict, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class ShiftSwapStatus(str, Enum):
    PENDING_PEER = "PENDING_PEER"
    PENDING_MANAGER = "PENDING_MANAGER"
    APPROVED_MANUAL = "APPROVED_MANUAL"
    APPROVED_AUTO = "APPROVED_AUTO"
    REJECTED = "REJECTED"
    CANCELLED = "CANCELLED"


class DoctorInfo(BaseModel):
    id: UUID
    full_name: str


class ShiftSwapRequestCreate(BaseModel):
    slot_id: UUID
    target_id: UUID
    reason: Optional[str] = None


class SwapConstraintWarning(BaseModel):
    code: str
    message: str
    severity: str  # "error" | "warning"


class SwapValidationResult(BaseModel):
    is_valid: bool
    warnings: list[SwapConstraintWarning]


class ShiftSwapRequestResponse(BaseModel):
    id: UUID
    hospital_id: UUID
    requester_id: UUID
    target_id: UUID
    slot_id: UUID
    reason: Optional[str]
    status: ShiftSwapStatus
    reviewed_by: Optional[UUID]
    reviewed_at: Optional[datetime]
    auto_approved_reason: Optional[Dict[str, Any]]
    created_at: datetime
    requester_name: Optional[str] = None
    target_name: Optional[str] = None
    slot_date: Optional[str] = None
    slot_shift: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class ShiftSwapApprove(BaseModel):
    pass


class ShiftSwapReject(BaseModel):
    reason: str
