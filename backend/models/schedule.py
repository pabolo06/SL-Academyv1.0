"""
SL Academy Platform - Schedule Models
Pydantic models for on-call doctor schedules
"""

from datetime import date, datetime
from typing import Annotated, List, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

# Shifts are configured per hospital in `hospital_shifts`, so the accepted values
# can no longer be enumerated here. This type only enforces the slug shape; that
# the key exists and is active for the caller's hospital is verified in the route
# against the tenant's own shifts (ShiftService.get_active_shift_or_400).
ShiftType = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=60,
        pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$",
    ),
]
_SHIFT_DESCRIPTION = "Configured shift key for the hospital (e.g. 'morning')"


class ScheduleSlotCreate(BaseModel):
    """Create schedule slot"""

    doctor_id: UUID = Field(..., description="Doctor UUID")
    team_id: UUID = Field(..., description="Operational team UUID")
    slot_date: date = Field(..., description="Date of the shift")
    shift_type: ShiftType = Field(..., description=_SHIFT_DESCRIPTION)
    notes: Optional[str] = Field(None, max_length=1000, description="Optional notes for the shift")

    model_config = ConfigDict(extra="forbid")


class ScheduleSlotBulkCreate(BaseModel):
    """Create several slots while preserving their weekly schedules."""

    slots: List[ScheduleSlotCreate] = Field(..., min_length=1, max_length=400)

    model_config = ConfigDict(extra="forbid")


class ScheduleCopyRequest(BaseModel):
    """Copy a date range to another week-aligned period."""

    source_start: date
    source_end: date
    target_start: date

    model_config = ConfigDict(extra="forbid")


class ScheduleBulkResult(BaseModel):
    """Result of an idempotent bulk schedule operation."""

    created: List["ScheduleSlotResponse"] = Field(default_factory=list)
    skipped: int = 0
    skipped_published_weeks: List[date] = Field(default_factory=list)


class ScheduleSlotUpdate(BaseModel):
    """Update schedule slot"""

    doctor_id: UUID = Field(..., description="Doctor UUID")
    team_id: UUID = Field(..., description="Operational team UUID")
    slot_date: date = Field(..., description="Date of the shift")
    shift_type: ShiftType = Field(..., description=_SHIFT_DESCRIPTION)
    notes: Optional[str] = Field(None, max_length=1000, description="Optional notes for the shift")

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
    # Deliberately a bare str, not ShiftType: slots written by the AI rostering
    # flow carry free-text shifts ("manhã", "plantão") that predate
    # hospital_shifts, and the slug pattern would make reading them raise.
    shift_type: str = Field(..., description=_SHIFT_DESCRIPTION)
    notes: Optional[str] = Field(None, max_length=1000, description="Optional notes for the shift")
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
