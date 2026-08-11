"""Pydantic v2 contracts for mandatory learning campaigns.

Campaign metadata is intentionally kept separate from ``Track`` and ``Lesson``.
Request models never accept ``hospital_id``: tenant scope comes from the
authenticated session and is applied by the service layer.
"""

from datetime import date, datetime
from enum import Enum
from typing import List, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class CampaignStatus(str, Enum):
    """Lifecycle states persisted by ``mandatory_track_campaigns``."""

    DRAFT = "draft"
    ACTIVE = "active"
    ARCHIVED = "archived"


class CampaignOverrideAction(str, Enum):
    """Whether a doctor is explicitly included in or excluded from a campaign."""

    INCLUDE = "include"
    EXCLUDE = "exclude"


class LessonCompletionMethod(str, Enum):
    """Ways a lesson can become complete in the campaign domain."""

    POST_TEST = "post_test"
    LESSON_MARKER = "lesson_marker"


class _RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _ResponseModel(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="ignore")


class MandatoryCampaignCreate(_RequestModel):
    """Create a draft campaign for an existing track."""

    track_id: UUID


class MandatoryCampaignUpdate(_RequestModel):
    """Fields that may be changed without changing campaign history."""

    status: Optional[CampaignStatus] = None
    current_due_date: Optional[date] = None


class MandatoryCampaignResponse(_ResponseModel):
    """Persisted campaign response, including its explicit lifecycle state."""

    id: UUID
    hospital_id: UUID
    track_id: UUID
    track_title: Optional[str] = None
    status: CampaignStatus
    original_due_date: Optional[date] = None
    current_due_date: Optional[date] = None
    activated_at: Optional[datetime] = None
    activated_by: Optional[UUID] = None
    archived_at: Optional[datetime] = None
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime


class MandatoryCampaignTeamScopeCreate(_RequestModel):
    """Add an active hospital team to a campaign scope."""

    team_id: UUID


class MandatoryCampaignTeamScopeResponse(_ResponseModel):
    campaign_id: UUID
    hospital_id: UUID
    team_id: UUID
    created_by: Optional[UUID] = None
    created_at: datetime


class MandatoryCampaignSectorScopeCreate(_RequestModel):
    """Add an active hospital sector to a campaign scope."""

    sector_id: UUID


class MandatoryCampaignSectorScopeResponse(_ResponseModel):
    campaign_id: UUID
    hospital_id: UUID
    sector_id: UUID
    created_by: Optional[UUID] = None
    created_at: datetime


class MandatoryCampaignDoctorOverrideCreate(_RequestModel):
    """Create an explicit include/exclude override for a doctor."""

    doctor_id: UUID
    action: CampaignOverrideAction


class MandatoryCampaignDoctorOverrideResponse(_ResponseModel):
    campaign_id: UUID
    hospital_id: UUID
    doctor_id: UUID
    action: CampaignOverrideAction
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime


class MandatoryCampaignScopeReplace(_RequestModel):
    """Complete replacement payload for the current campaign scope."""

    team_ids: List[UUID] = Field(default_factory=list, max_length=500)
    sector_ids: List[UUID] = Field(default_factory=list, max_length=500)
    doctor_overrides: List[MandatoryCampaignDoctorOverrideCreate] = Field(
        default_factory=list, max_length=2_000
    )

    @model_validator(mode="after")
    def validate_unique_scope_ids(self) -> "MandatoryCampaignScopeReplace":
        if len(self.team_ids) != len(set(self.team_ids)):
            raise ValueError("team_ids cannot contain duplicates")
        if len(self.sector_ids) != len(set(self.sector_ids)):
            raise ValueError("sector_ids cannot contain duplicates")
        doctor_ids = [override.doctor_id for override in self.doctor_overrides]
        if len(doctor_ids) != len(set(doctor_ids)):
            raise ValueError("doctor_overrides cannot contain duplicate doctors")
        return self


class MandatoryCampaignAssignmentResponse(_ResponseModel):
    """Append-only scope history for one doctor in a campaign."""

    id: UUID
    hospital_id: UUID
    campaign_id: UUID
    doctor_id: UUID
    entered_scope_at: datetime
    exited_scope_at: Optional[datetime] = None
    individual_due_date: Optional[date] = None
    applicable_due_date: date


class MandatoryCampaignAssignmentCreate(_RequestModel):
    """Request to materialize one doctor in an active campaign scope."""

    campaign_id: UUID
    doctor_id: UUID
    individual_due_date: Optional[date] = None


class LessonCompletionCreate(_RequestModel):
    """Record a completion after service-level tenant and eligibility checks."""

    lesson_id: UUID
    completion_method: LessonCompletionMethod
    test_attempt_id: Optional[UUID] = None
    completed_at: Optional[datetime] = None

    @model_validator(mode="after")
    def validate_completion_source(self) -> "LessonCompletionCreate":
        has_attempt = self.test_attempt_id is not None
        if (
            self.completion_method is LessonCompletionMethod.POST_TEST
            and not has_attempt
        ):
            raise ValueError("post_test completion requires test_attempt_id")
        if (
            self.completion_method is LessonCompletionMethod.LESSON_MARKER
            and has_attempt
        ):
            raise ValueError("lesson_marker completion cannot include test_attempt_id")
        return self


class LessonCompletionResponse(_ResponseModel):
    id: UUID
    hospital_id: UUID
    doctor_id: UUID
    lesson_id: UUID
    completion_method: LessonCompletionMethod
    test_attempt_id: Optional[UUID] = None
    completed_at: datetime
    created_at: datetime


class MandatoryCampaignScopeResponse(_ResponseModel):
    """All explicit scope records attached to a campaign."""

    teams: List[MandatoryCampaignTeamScopeResponse] = Field(default_factory=list)
    sectors: List[MandatoryCampaignSectorScopeResponse] = Field(default_factory=list)
    doctor_overrides: List[MandatoryCampaignDoctorOverrideResponse] = Field(
        default_factory=list
    )


class MandatoryCampaignTeamScopeItem(_ResponseModel):
    team_id: UUID
    team_name: str


class MandatoryCampaignSectorScopeItem(_ResponseModel):
    sector_id: UUID
    sector_name: str


class MandatoryCampaignAssignmentSummary(_ResponseModel):
    current_count: int = Field(ge=0)
    completed_count: int = Field(ge=0)
    pending_count: int = Field(ge=0)
    exited_count: int = Field(ge=0)


class MandatoryCampaignListItem(_ResponseModel):
    id: UUID
    track_id: UUID
    track_title: str
    status: CampaignStatus
    original_due_date: Optional[date] = None
    current_due_date: Optional[date] = None
    activated_at: Optional[datetime] = None
    activated_by: Optional[UUID] = None
    archived_at: Optional[datetime] = None
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime


class MandatoryCampaignDetailResponse(MandatoryCampaignListItem):
    team_scopes: List[MandatoryCampaignTeamScopeItem] = Field(
        default_factory=list, max_length=500
    )
    sector_scopes: List[MandatoryCampaignSectorScopeItem] = Field(
        default_factory=list, max_length=500
    )
    doctor_overrides: List[MandatoryCampaignDoctorOverrideCreate] = Field(
        default_factory=list, max_length=2_000
    )
    assignment_summary: MandatoryCampaignAssignmentSummary


class MandatoryCampaignListResponse(_ResponseModel):
    items: List[MandatoryCampaignListItem] = Field(default_factory=list, max_length=50)
    next_cursor: Optional[str] = None


class MandatoryCampaignDueDateUpdate(_RequestModel):
    current_due_date: date

    @model_validator(mode="after")
    def validate_due_date_not_in_past(self) -> "MandatoryCampaignDueDateUpdate":
        if self.current_due_date < date.today():
            raise ValueError("current_due_date must be today or later")
        return self


class MandatoryCampaignActivate(_RequestModel):
    """Request to explicitly activate a configured campaign."""

    current_due_date: date

    @model_validator(mode="after")
    def validate_due_date_not_in_past(self) -> "MandatoryCampaignActivate":
        if self.current_due_date < date.today():
            raise ValueError("current_due_date must be today or later")
        return self


class MandatoryCampaignStatusResponse(_ResponseModel):
    id: UUID
    status: CampaignStatus
    activated_at: Optional[datetime] = None
    archived_at: Optional[datetime] = None
    original_due_date: Optional[date] = None
    current_due_date: Optional[date] = None
    assignment_summary: Optional[MandatoryCampaignAssignmentSummary] = None


class MandatoryNextLessonLesson(_ResponseModel):
    """The next lesson payload kept small for the doctor-facing launcher."""

    id: UUID
    track_id: UUID
    title: str
    description: Optional[str] = None
    video_url: str
    duration_seconds: int
    position: int


class MandatoryNextLessonTrack(_ResponseModel):
    """Track context for the next mandatory lesson."""

    id: UUID
    title: str


class MandatoryNextLessonResponse(_ResponseModel):
    """Deterministic next lesson or the explicit empty result."""

    lesson: MandatoryNextLessonLesson
    track: MandatoryNextLessonTrack
    campaign_id: UUID
    applicable_due_date: date
    activated_at: datetime
    is_overdue: bool
    completion_method: LessonCompletionMethod = LessonCompletionMethod.LESSON_MARKER
    start_url: str


class MandatoryNoNextLessonResponse(_ResponseModel):
    """Stable empty contract for doctors without pending mandatory lessons."""

    lesson: None = None


class MandatoryCampaignAggregateResponse(_ResponseModel):
    """Campaign plus scope and progress counters for managerial views."""

    campaign: MandatoryCampaignResponse
    scope: MandatoryCampaignScopeResponse = Field(
        default_factory=MandatoryCampaignScopeResponse
    )
    assigned_doctors: int = Field(ge=0)
    completed_doctors: int = Field(ge=0)
    pending_doctors: int = Field(ge=0)
    overdue_doctors: int = Field(ge=0)
    completion_rate: float = Field(ge=0, le=100)

    @model_validator(mode="after")
    def validate_progress_counters(self) -> "MandatoryCampaignAggregateResponse":
        if self.completed_doctors + self.pending_doctors > self.assigned_doctors:
            raise ValueError(
                "completed_doctors plus pending_doctors cannot exceed assigned_doctors"
            )
        if self.overdue_doctors > self.pending_doctors:
            raise ValueError("overdue_doctors cannot exceed pending_doctors")
        return self


# Domain-friendly aliases keep the public contract discoverable without making
# callers depend on table names.
CampaignCreate = MandatoryCampaignCreate
CampaignUpdate = MandatoryCampaignUpdate
CampaignResponse = MandatoryCampaignResponse
CampaignTeamScopeCreate = MandatoryCampaignTeamScopeCreate
CampaignTeamScopeResponse = MandatoryCampaignTeamScopeResponse
CampaignSectorScopeCreate = MandatoryCampaignSectorScopeCreate
CampaignSectorScopeResponse = MandatoryCampaignSectorScopeResponse
CampaignDoctorOverrideCreate = MandatoryCampaignDoctorOverrideCreate
CampaignDoctorOverrideResponse = MandatoryCampaignDoctorOverrideResponse
CampaignAssignmentCreate = MandatoryCampaignAssignmentCreate
CampaignAssignmentResponse = MandatoryCampaignAssignmentResponse
CampaignAggregateResponse = MandatoryCampaignAggregateResponse
CampaignScopeReplace = MandatoryCampaignScopeReplace
CampaignDueDateUpdate = MandatoryCampaignDueDateUpdate
CampaignActivate = MandatoryCampaignActivate
MandatoryCampaignActivation = MandatoryCampaignActivate
CampaignListResponse = MandatoryCampaignListResponse

# Explicit aliases for callers that use the persisted table/domain name.
MandatoryTrackCampaignCreate = MandatoryCampaignCreate
MandatoryTrackCampaignUpdate = MandatoryCampaignUpdate
MandatoryTrackCampaignResponse = MandatoryCampaignResponse
MandatoryCampaignStatus = CampaignStatus
MandatoryCampaignOverrideAction = CampaignOverrideAction
MandatoryLessonCompletionMethod = LessonCompletionMethod
MandatoryCampaign = MandatoryCampaignDetailResponse
