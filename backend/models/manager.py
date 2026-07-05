"""
Managerial risk, cockpit, dossier, and track indicator contracts.
"""

from datetime import datetime
from enum import Enum
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from models.doubts import Criticality, DoubtStatus
from models.educational_interventions import InterventionStatus


class ManagerRiskLevel(str, Enum):
    HIGH = "Alto"
    MEDIUM = "Medio"
    LOW = "Baixo"


class RiskFactorType(str, Enum):
    DOUBT = "doubt"
    TRACK = "track"
    TEST = "test"
    ENGAGEMENT = "engagement"
    INACTIVITY = "inactivity"
    SCHEDULE = "schedule"
    INTERVENTION = "intervention"


class ManagerReference(BaseModel):
    id: str
    name: str


class ManagerCockpitFilters(BaseModel):
    risk_level: Optional[ManagerRiskLevel] = None
    team_id: Optional[UUID] = None
    track_id: Optional[UUID] = None
    doubt_status: Optional[DoubtStatus] = None
    has_schedule_exposure: Optional[bool] = None


class ManagerAvailableFilters(BaseModel):
    teams: list[ManagerReference]


class RiskEvidence(BaseModel):
    source: str
    label: str
    value: Optional[str] = None
    reference_id: Optional[str] = None
    occurred_at: Optional[datetime] = None


class RiskFactor(BaseModel):
    type: RiskFactorType
    label: str
    score: int = Field(..., ge=0)
    evidences: list[RiskEvidence] = Field(default_factory=list)


class ManagerRiskCounters(BaseModel):
    doctors_count: int = 0
    pending_doubts_count: int = 0
    critical_doubts_count: int = 0
    delayed_tracks_count: int = 0
    low_test_score_count: int = 0
    inactive_doctors_count: int = 0
    open_interventions_count: int = 0
    overdue_interventions_count: int = 0
    schedule_exposures_count: int = 0


class ManagerCockpitAction(BaseModel):
    type: str
    label: str
    href: str


class ManagerCockpitItem(BaseModel):
    team: ManagerReference
    risk_level: ManagerRiskLevel
    risk_factors: list[RiskFactor]
    counters: ManagerRiskCounters
    actions: list[ManagerCockpitAction]
    partial_data: list[str] = Field(default_factory=list)


class ManagerCockpitResponse(BaseModel):
    filters: ManagerCockpitFilters
    available_filters: ManagerAvailableFilters
    items: list[ManagerCockpitItem]
    generated_at: datetime


class DoctorRiskSummary(BaseModel):
    doctor: ManagerReference
    risk_level: ManagerRiskLevel
    risk_factors: list[RiskFactor]
    counters: ManagerRiskCounters


class TrackDossierSummary(BaseModel):
    track: ManagerReference
    completion_rate: float
    delayed_count: int
    average_score: Optional[float] = None


class DoubtDossierSummary(BaseModel):
    id: UUID
    doctor: ManagerReference
    track: ManagerReference
    status: DoubtStatus
    criticality: Optional[Criticality] = None
    theme: Optional[str] = None
    created_at: datetime


class InterventionDossierSummary(BaseModel):
    id: UUID
    title: str
    status: InterventionStatus
    team: Optional[ManagerReference] = None
    doctor: Optional[ManagerReference] = None
    track: Optional[ManagerReference] = None
    due_date: Optional[str] = None
    is_overdue: bool = False


class ScheduleSignal(BaseModel):
    required_track: Optional[ManagerReference] = None
    slots_count: int = 0
    exposed_doctors_count: int = 0
    uncertified_doctors_count: int = 0


class TeamDossier(BaseModel):
    team: ManagerReference
    risk_level: ManagerRiskLevel
    risk_factors: list[RiskFactor]
    doctors: list[DoctorRiskSummary]
    critical_tracks: list[TrackDossierSummary]
    critical_doubts: list[DoubtDossierSummary]
    interventions: list[InterventionDossierSummary]
    schedule_signals: list[ScheduleSignal]
    partial_data: list[str] = Field(default_factory=list)


class DoctorTrackDossierSummary(BaseModel):
    track: ManagerReference
    completion_rate: float
    pre_test_avg: Optional[float] = None
    post_test_avg: Optional[float] = None
    delayed_lessons_count: int = 0


class DoctorEngagementSummary(BaseModel):
    last_activity_at: Optional[datetime] = None
    completed_lessons_count: int = 0
    pending_doubts_count: int = 0
    open_interventions_count: int = 0


class DoctorDossier(BaseModel):
    doctor: ManagerReference
    primary_team: Optional[ManagerReference] = None
    risk_level: ManagerRiskLevel
    risk_factors: list[RiskFactor]
    tracks: list[DoctorTrackDossierSummary]
    doubts: list[DoubtDossierSummary]
    engagement: DoctorEngagementSummary
    interventions: list[InterventionDossierSummary]
    schedule_signals: list[ScheduleSignal]
    partial_data: list[str] = Field(default_factory=list)


class WrongQuestionSummary(BaseModel):
    question_id: UUID
    lesson_id: UUID
    question_text: str
    wrong_count: int


class TrackManagementIndicator(BaseModel):
    track: ManagerReference
    completion_rate: float
    delayed_count: int
    pre_test_avg: Optional[float] = None
    post_test_avg: Optional[float] = None
    top_wrong_questions: list[WrongQuestionSummary]
    risk_teams: list[ManagerReference]
    risk_doctors: list[ManagerReference]
    partial_data: list[str] = Field(default_factory=list)


class TrackManagementIndicatorsResponse(BaseModel):
    filters: dict[str, Optional[UUID]]
    items: list[TrackManagementIndicator]
    generated_at: datetime

    model_config = ConfigDict(from_attributes=True)
