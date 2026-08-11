"""
SL Academy Platform - Schedule Models
Pydantic models for on-call doctor schedules
"""

from datetime import date, datetime
from typing import List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


ShiftType = Literal["morning", "afternoon", "night"]


class ScheduleSlotCreate(BaseModel):
    """Create schedule slot"""

    doctor_id: UUID = Field(..., description="Doctor UUID")
    team_id: UUID = Field(..., description="Operational team UUID")
    slot_date: date = Field(..., description="Date of the shift")
    shift_type: ShiftType = Field(
        ..., description="Shift: 'morning' | 'afternoon' | 'night'"
    )
    notes: Optional[str] = Field(
        None, max_length=1000, description="Optional notes for the shift"
    )

    model_config = ConfigDict(extra="forbid")


class ScheduleSlotUpdate(BaseModel):
    """Update schedule slot"""

    doctor_id: UUID = Field(..., description="Doctor UUID")
    team_id: UUID = Field(..., description="Operational team UUID")
    slot_date: date = Field(..., description="Date of the shift")
    shift_type: ShiftType = Field(
        ..., description="Shift: 'morning' | 'afternoon' | 'night'"
    )
    notes: Optional[str] = Field(
        None, max_length=1000, description="Optional notes for the shift"
    )

    model_config = ConfigDict(extra="forbid")


class ScheduleSlotTeamUpdate(BaseModel):
    """Classify or correct a slot team."""

    team_id: UUID = Field(..., description="Operational team UUID")

    model_config = ConfigDict(extra="forbid")


class ScheduleSlotResponse(BaseModel):
    """Schedule slot response"""

    id: UUID
    schedule_id: UUID
    doctor_id: UUID = Field(..., description="Doctor UUID")
    team_id: Optional[UUID] = Field(None, description="Operational team UUID")
    team_name: Optional[str] = None
    sector_id: Optional[UUID] = None
    sector_name: Optional[str] = None
    is_unclassified: bool = False
    slot_date: date = Field(..., description="Date of the shift")
    shift_type: ShiftType = Field(
        ..., description="Shift: 'morning' | 'afternoon' | 'night'"
    )
    notes: Optional[str] = Field(
        None, max_length=1000, description="Optional notes for the shift"
    )
    doctor_email: str = Field(..., description="Doctor email from join")
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NextShiftTeamSummary(BaseModel):
    """Minimal team context returned with the next shift."""

    id: Optional[UUID] = None
    name: Optional[str] = None


class NextShiftSectorSummary(BaseModel):
    """Minimal sector context returned with the next shift."""

    id: Optional[UUID] = None
    name: Optional[str] = None


class NextShiftSlotResponse(BaseModel):
    """Private, normalized representation of the doctor's next published shift."""

    id: UUID
    slot_date: date
    shift: str
    team: NextShiftTeamSummary
    sector: NextShiftSectorSummary


class NextShiftResponse(BaseModel):
    """Next published shift, or null when no eligible shift exists."""

    slot: Optional[NextShiftSlotResponse] = None


class ScheduleBase(BaseModel):
    """Base schedule"""

    week_start: date = Field(..., description="Start of week (Monday)")


class ScheduleCreate(ScheduleBase):
    """Create schedule"""

    pass


class ScheduleResponse(ScheduleBase):
    """Schedule with slots"""

    id: UUID
    hospital_id: UUID
    status: str = Field(default="draft", description="'draft' | 'published'")
    required_track_id: Optional[UUID] = Field(
        None,
        description="Track UUID whose certification is required for all slots in this schedule.",
    )
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime
    schedule_slots: List[ScheduleSlotResponse] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class SchedulePublish(BaseModel):
    """Request to publish schedule"""

    status: str = Field(..., description="Should be 'published'")
