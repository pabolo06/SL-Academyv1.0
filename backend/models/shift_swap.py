"""
SL Academy Platform - Shift Swap Models
Pydantic models for shift swap request/response.
"""

from datetime import datetime
from enum import Enum
from typing import Any, Dict, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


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
    reason: Optional[str] = Field(default=None, max_length=500)

    model_config = ConfigDict(extra="forbid")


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
    status: Literal["pending", "approved", "rejected", "cancelled"]
    reviewed_by: Optional[UUID] = None
    reviewed_at: Optional[datetime] = None
    auto_approved_reason: Optional[Dict[str, Any]] = None
    created_at: datetime
    requester_name: Optional[str] = None
    target_name: Optional[str] = None
    slot_date: Optional[str] = None
    slot_shift: Optional[str] = None
    shift_type: Optional[str] = None
    team_id: Optional[UUID] = None
    team_name: Optional[str] = None
    sector_id: Optional[UUID] = None
    sector_name: Optional[str] = None
    is_unclassified: bool = False
    new_doctor_id: Optional[UUID] = None

    model_config = ConfigDict(from_attributes=True)


class ShiftSwapReject(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)
    decision_reason: Optional[str] = Field(default=None, max_length=500)

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def require_decision_reason(self) -> "ShiftSwapReject":
        if not self.reason and not self.decision_reason:
            raise ValueError("Rejection reason is required")
        if not self.reason:
            self.reason = self.decision_reason
        return self


class ShiftSwapApprove(BaseModel):
    decision_reason: Optional[str] = Field(default=None, max_length=500)

    model_config = ConfigDict(extra="forbid")


class SwapCandidate(BaseModel):
    doctor_id: UUID
    doctor_name: str
    eligible: bool
    is_available: bool
    blocked_reason: Optional[str] = None
