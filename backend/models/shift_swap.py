"""
SL Academy Platform - Shift Swap Models
Pydantic models for shift swap request/response.
"""

from pydantic import BaseModel
from uuid import UUID
from datetime import datetime
from typing import Optional, List


class DoctorInfo(BaseModel):
    id: UUID
    full_name: str


class ShiftSwapRequestCreate(BaseModel):
    slot_id: UUID          # the schedule_slot the requester wants to give away
    target_id: UUID        # the doctor being asked to cover
    reason: Optional[str] = None


class ShiftSwapRequestResponse(BaseModel):
    id: UUID
    hospital_id: UUID
    requester_id: UUID
    target_id: UUID
    slot_id: UUID
    reason: Optional[str]
    status: str
    reviewed_by: Optional[UUID]
    reviewed_at: Optional[datetime]
    created_at: datetime


class ShiftSwapApprove(BaseModel):
    pass  # manager just approves — target_id already set at creation


class ShiftSwapReject(BaseModel):
    reason: str
