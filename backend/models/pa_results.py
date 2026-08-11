"""Pydantic contracts for the managerial PA results context API."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SelectionSource = Literal["effective_scope", "explicit_inclusion", "history", "t0"]
CampaignStatusValue = Literal["draft", "active", "archived"]
PA_INTEGER_MAX = 2_147_483_647
PAVersionType = Literal["initial", "correction", "void", "reopen"]
PAEntryStatus = Literal["active", "void"]
PAEntriesVersionType = Literal["initial", "correction", "void", "reopen"]
PAAnalysisWindowDays = Literal[30, 60, 90]
PAAnalysisAvailability = Literal["available", "missing", "void", "excluded"]
PAAnalysisRateState = Literal["available", "not_applicable"]
PAAnalysisComparisonState = Literal[
    "available", "t0_pending", "window_incomplete", "inactive_context"
]
PAT0Status = Literal["fixed", "pending"]
PAT0PendingReason = Literal["no_eligible_doctors", "completion_below_threshold"]

PA_COUNTER_FIELDS = (
    "pa_visits",
    "pa_originated_admissions",
    "ward_originated_requests",
    "ward_denials",
    "icu_originated_requests",
    "icu_as_ward_cases",
)


class _RequestModel(BaseModel):
    """Base request contract that rejects client-controlled scope fields."""

    model_config = ConfigDict(extra="forbid")


class _ResponseModel(BaseModel):
    """Base response contract configured for Supabase row mapping."""

    model_config = ConfigDict(from_attributes=True, extra="ignore")


class PAContextListQuery(BaseModel):
    """Validated pagination values shared by context list endpoints."""

    cursor: str | None = Field(default=None, min_length=1, max_length=512)
    limit: int = Field(default=50, ge=1, le=100)
    include_inactive: bool = False


class PAEntriesQuery(BaseModel):
    """Validated filters for the current operational entry list."""

    cursor: str | None = Field(default=None, min_length=1, max_length=512)
    limit: int = Field(default=50, ge=1, le=100)
    sector_id: UUID | None = None
    insurance_plan_id: UUID | None = None
    competence_from: date | None = None
    competence_to: date | None = None
    include_void: bool = False

    @model_validator(mode="after")
    def validate_competence_range(self) -> "PAEntriesQuery":
        """Require month boundaries and a non-inverted competence range."""
        for field_name in ("competence_from", "competence_to"):
            value = getattr(self, field_name)
            if value is not None and value.day != 1:
                raise ValueError(f"{field_name} must be the first day of a month")
        if self.competence_from and self.competence_to:
            if self.competence_from > self.competence_to:
                raise ValueError("competence_from must not be after competence_to")
        return self


class PAHistoryQuery(BaseModel):
    """Validated filters for the append-only version history."""

    sector_id: UUID
    insurance_plan_id: UUID
    competence_month: date | None = None
    version_type: PAEntriesVersionType | None = None
    status: PAEntryStatus | None = None
    entry_id: UUID | None = None
    version_id: UUID | None = None
    cursor: str | None = Field(default=None, min_length=1, max_length=512)
    limit: int = Field(default=50, ge=1, le=100)

    @field_validator("competence_month")
    @classmethod
    def require_first_day_of_month(cls, value: date | None) -> date | None:
        """Reject a partial-month history filter."""
        if value is not None and value.day != 1:
            raise ValueError("competence_month must be the first day of a month")
        return value


class PACampaignItem(_ResponseModel):
    """Campaign available for selecting an analytical context."""

    id: UUID
    track_title: str
    status: CampaignStatusValue
    is_active: bool
    has_history: bool
    has_t0: bool


class PACampaignListResponse(_ResponseModel):
    """Cursor-paginated campaign context response."""

    items: list[PACampaignItem] = Field(default_factory=list, max_length=100)
    next_cursor: str | None = None


class PASectorItem(_ResponseModel):
    """Sector available for a selected campaign."""

    id: UUID
    name: str
    is_active: bool
    selection_sources: list[SelectionSource] = Field(default_factory=list, max_length=4)
    has_history: bool
    has_t0: bool


class PASectorListResponse(_ResponseModel):
    """Cursor-paginated sector context response."""

    items: list[PASectorItem] = Field(default_factory=list, max_length=100)
    next_cursor: str | None = None


class PAInsurancePlanCreate(_RequestModel):
    """Create an active hospital insurance plan."""

    display_name: str = Field(min_length=1, max_length=120)

    @field_validator("display_name", mode="before")
    @classmethod
    def normalize_display_name(cls, value: object) -> object:
        """Trim boundaries before applying the field length constraints."""
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("display_name must not be blank")
        if len(normalized) > 120:
            raise ValueError("display_name must contain at most 120 characters")
        return normalized


class PAInsurancePlanStatusUpdate(_RequestModel):
    """Activate or deactivate a plan with an auditable reason."""

    is_active: bool
    campaign_id: UUID | None = None
    sector_id: UUID | None = None
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def validate_reason(cls, value: object) -> object:
        """Trim boundaries before applying the field length constraints."""
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if len(normalized) < 3:
            raise ValueError("reason must contain at least 3 characters")
        if len(normalized) > 500:
            raise ValueError("reason must contain at most 500 characters")
        return normalized

    @model_validator(mode="after")
    def validate_reactivation_context(self) -> "PAInsurancePlanStatusUpdate":
        """Require active campaign and sector context when reactivating."""
        if self.is_active and (self.campaign_id is None or self.sector_id is None):
            raise ValueError("campaign_id and sector_id are required for reactivation")
        return self


class PAInsurancePlanItem(_ResponseModel):
    """Publicly usable insurance plan fields for managerial UI."""

    id: UUID
    display_name: str
    is_active: bool
    created_at: datetime
    updated_at: datetime


class PAInsurancePlanListResponse(_ResponseModel):
    """Insurance plan list response."""

    items: list[PAInsurancePlanItem] = Field(default_factory=list, max_length=100)


class PAInsurancePlanStatusResponse(_ResponseModel):
    """Result of an insurance plan status mutation."""

    id: UUID
    is_active: bool
    updated_at: datetime


class PAOperationalCounters(_RequestModel):
    """The six required, aggregate counters of an operational PA entry."""

    pa_visits: int = Field(strict=True, ge=0, le=PA_INTEGER_MAX)
    pa_originated_admissions: int = Field(strict=True, ge=0, le=PA_INTEGER_MAX)
    ward_originated_requests: int = Field(strict=True, ge=0, le=PA_INTEGER_MAX)
    ward_denials: int = Field(strict=True, ge=0, le=PA_INTEGER_MAX)
    icu_originated_requests: int = Field(strict=True, ge=0, le=PA_INTEGER_MAX)
    icu_as_ward_cases: int = Field(strict=True, ge=0, le=PA_INTEGER_MAX)

    @model_validator(mode="after")
    def validate_relationships(self) -> "PAOperationalCounters":
        """Reject internally inconsistent numerators before a database call."""
        if self.pa_originated_admissions > self.pa_visits:
            raise ValueError("pa_originated_admissions cannot exceed pa_visits")
        if self.ward_denials > self.ward_originated_requests:
            raise ValueError("ward_denials cannot exceed ward_originated_requests")
        if self.icu_as_ward_cases > self.icu_originated_requests:
            raise ValueError("icu_as_ward_cases cannot exceed icu_originated_requests")
        return self


class PAOperationalEntryCreate(PAOperationalCounters):
    """Create a unique monthly, sector and insurance-plan context."""

    sector_id: UUID
    competence_month: date
    insurance_plan_id: UUID

    @field_validator("competence_month")
    @classmethod
    def require_first_day_of_month(cls, value: date) -> date:
        """Reject partial-month values before reaching the persistence layer."""
        if value.day != 1:
            raise ValueError("competence_month must be the first day of a month")
        return value


class PAOperationalEntryCorrection(PAOperationalCounters):
    """Create a correction from the currently active expected version."""

    expected_version_id: UUID
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def normalize_reason(cls, value: object) -> object:
        """Trim the reason before validating its length and content."""
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("reason must not be blank")
        return normalized


class PAOperationalEntryVoid(_RequestModel):
    """Void the currently active expected version without changing counters."""

    expected_version_id: UUID
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def normalize_reason(cls, value: object) -> object:
        """Trim the reason before validating its length and content."""
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("reason must not be blank")
        return normalized


class PAOperationalEntryReopen(PAOperationalCounters):
    """Reopen a void entry with an explicit fresh set of counters."""

    expected_version_id: UUID
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason", mode="before")
    @classmethod
    def normalize_reason(cls, value: object) -> object:
        """Trim the reason before validating its length and content."""
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("reason must not be blank")
        return normalized


class PAOperationalEntryVersionResponse(_ResponseModel):
    """Sanitized response for an entry mutation and its active status."""

    entry_id: UUID
    version_id: UUID
    version_type: PAVersionType
    status: PAEntryStatus
    sector_id: UUID
    insurance_plan_id: UUID
    competence_month: date
    previous_version_id: UUID | None = None
    pa_visits: int = Field(ge=0, le=PA_INTEGER_MAX)
    pa_originated_admissions: int = Field(ge=0, le=PA_INTEGER_MAX)
    ward_originated_requests: int = Field(ge=0, le=PA_INTEGER_MAX)
    ward_denials: int = Field(ge=0, le=PA_INTEGER_MAX)
    icu_originated_requests: int = Field(ge=0, le=PA_INTEGER_MAX)
    icu_as_ward_cases: int = Field(ge=0, le=PA_INTEGER_MAX)
    reason: str | None = None
    created_by: UUID
    created_by_name: str
    created_at: datetime


class PAOperationalEntryListItem(_ResponseModel):
    """Current or latest void version exposed by the operational list."""

    entry_id: UUID
    sector_id: UUID
    insurance_plan_id: UUID
    competence_month: date
    current_version_id: UUID | None = None
    status: PAEntryStatus
    version_type: PAVersionType
    pa_visits: int = Field(ge=0, le=PA_INTEGER_MAX)
    pa_originated_admissions: int = Field(ge=0, le=PA_INTEGER_MAX)
    ward_originated_requests: int = Field(ge=0, le=PA_INTEGER_MAX)
    ward_denials: int = Field(ge=0, le=PA_INTEGER_MAX)
    icu_originated_requests: int = Field(ge=0, le=PA_INTEGER_MAX)
    icu_as_ward_cases: int = Field(ge=0, le=PA_INTEGER_MAX)
    reason: str | None = None
    created_by: UUID
    created_by_name: str
    created_at: datetime


class PAOperationalEntryListResponse(_ResponseModel):
    """Cursor-paginated operational entry response."""

    items: list[PAOperationalEntryListItem] = Field(
        default_factory=list, max_length=100
    )
    next_cursor: str | None = None


class PAChangedField(_ResponseModel):
    """One sanitized difference between adjacent immutable versions."""

    field: str
    previous_value: Any
    new_value: Any


class PAOperationalHistoryItem(_ResponseModel):
    """One append-only version with its immediate predecessor differences."""

    entry_id: UUID
    version_id: UUID
    previous_version_id: UUID | None = None
    competence_month: date
    sector_id: UUID
    insurance_plan_id: UUID
    version_type: PAVersionType
    status: PAEntryStatus
    pa_visits: int = Field(ge=0, le=PA_INTEGER_MAX)
    pa_originated_admissions: int = Field(ge=0, le=PA_INTEGER_MAX)
    ward_originated_requests: int = Field(ge=0, le=PA_INTEGER_MAX)
    ward_denials: int = Field(ge=0, le=PA_INTEGER_MAX)
    icu_originated_requests: int = Field(ge=0, le=PA_INTEGER_MAX)
    icu_as_ward_cases: int = Field(ge=0, le=PA_INTEGER_MAX)
    reason: str | None = None
    created_by: UUID
    created_by_name: str
    created_at: datetime
    changed_fields: list[PAChangedField] = Field(default_factory=list)


class PAOperationalHistoryResponse(_ResponseModel):
    """Cursor-paginated append-only history response."""

    items: list[PAOperationalHistoryItem] = Field(default_factory=list, max_length=100)
    next_cursor: str | None = None


class PAAnalysisContext(_ResponseModel):
    """Validated context and activity flags used by the analytical response."""

    campaign_id: UUID
    sector_id: UUID
    insurance_plan_id: UUID
    window_days: PAAnalysisWindowDays
    campaign_active: bool
    sector_active: bool
    insurance_plan_active: bool


class PAAnalysisRate(_ResponseModel):
    """One backend-calculated rate with its aggregate operands."""

    numerator: int | None
    denominator: int | None
    percentage: float | None
    state: PAAnalysisRateState


class PAAnalysisRates(_ResponseModel):
    """The three rates derived from the six PA counters."""

    pa_conversion: PAAnalysisRate
    ward_denial: PAAnalysisRate
    icu_reclassification: PAAnalysisRate


class PAAnalysisT0(_ResponseModel):
    """Fixed or still-pending temporal adherence baseline."""

    status: PAT0Status
    pending_reason: PAT0PendingReason | None
    effective_at: datetime | None
    fixed_at: datetime | None
    eligible_count: int
    completed_count: int
    adherence_state: PAAnalysisRateState
    adherence_percentage: float | None


class PAAnalysisMonthly(_ResponseModel):
    """One monthly operational observation, including explicit gaps."""

    competence_month: date
    availability: PAAnalysisAvailability
    pa_visits: int | None
    pa_originated_admissions: int | None
    ward_originated_requests: int | None
    ward_denials: int | None
    icu_originated_requests: int | None
    icu_as_ward_cases: int | None
    rates: PAAnalysisRates


class ConsolidatedPeriod(_ResponseModel):
    """Counters and weighted rates for one complete comparison period."""

    pa_visits: int
    pa_originated_admissions: int
    ward_originated_requests: int
    ward_denials: int
    icu_originated_requests: int
    icu_as_ward_cases: int
    rates: PAAnalysisRates


class PAAnalysisPeriod(_ResponseModel):
    """Months selected for a before or after period."""

    months: list[date] = Field(default_factory=list)
    consolidated: ConsolidatedPeriod | None


class AbsoluteDifferences(_ResponseModel):
    """After-minus-before differences for the six absolute counters."""

    pa_visits: int
    pa_originated_admissions: int
    ward_originated_requests: int
    ward_denials: int
    icu_originated_requests: int
    icu_as_ward_cases: int


class PercentagePointDifferences(_ResponseModel):
    """After-minus-before differences in percentage points."""

    pa_conversion: float | None
    ward_denial: float | None
    icu_reclassification: float | None


class PAAnalysisComparison(_ResponseModel):
    """Comparison state and optional consolidated before/after values."""

    state: PAAnalysisComparisonState
    before: PAAnalysisPeriod
    after: PAAnalysisPeriod
    absolute_differences: AbsoluteDifferences | None
    percentage_point_differences: PercentagePointDifferences | None
    label: str = "variação observada"


class AnalysisResponse(_ResponseModel):
    """Authoritative PA analysis response for one complete context."""

    context: PAAnalysisContext
    t0: PAAnalysisT0
    monthly: list[PAAnalysisMonthly] = Field(default_factory=list)
    comparison: PAAnalysisComparison
    pending_competences: list[date] = Field(default_factory=list)
    void_competences: list[date] = Field(default_factory=list)
