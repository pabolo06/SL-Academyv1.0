"""
Pydantic models for managerial educational interventions.
"""

import re
from datetime import date, datetime
from enum import Enum
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def _strip_html(value: str) -> str:
    return re.sub(r"<[^>]+>", "", value)


class InterventionStatus(str, Enum):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class RiskFactorType(str, Enum):
    DOUBT = "doubt"
    TRACK = "track"
    TEST = "test"
    ENGAGEMENT = "engagement"
    INACTIVITY = "inactivity"
    SCHEDULE = "schedule"
    INTERVENTION = "intervention"


class InterventionReference(BaseModel):
    id: UUID
    name: str


class EducationalInterventionCreate(BaseModel):
    team_id: UUID
    doctor_id: Optional[UUID] = None
    track_id: Optional[UUID] = None
    doubt_id: Optional[UUID] = None
    origin_type: Optional[str] = Field(default=None, max_length=80)
    origin_factor: Optional[str] = Field(default=None, max_length=160)
    risk_factor_type: Optional[RiskFactorType] = None
    title: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=4000)
    responsible_id: Optional[UUID] = None
    due_date: Optional[date] = None

    model_config = ConfigDict(extra="forbid")

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        normalized = _strip_html(value).strip()
        if not normalized:
            raise ValueError("Intervention title cannot be blank")
        return normalized

    @field_validator("description", "origin_type", "origin_factor")
    @classmethod
    def normalize_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        normalized = _strip_html(value).strip()
        return normalized or None

    @model_validator(mode="after")
    def normalize_traceable_origin(self) -> "EducationalInterventionCreate":
        if self.risk_factor_type is None:
            if self.origin_type == "cockpit" and self.origin_factor:
                try:
                    RiskFactorType(self.origin_factor)
                except ValueError as exc:
                    raise ValueError("Invalid cockpit risk factor") from exc
            return self

        factor = self.risk_factor_type.value
        if self.origin_factor and self.origin_factor != factor:
            raise ValueError("origin_factor must match risk_factor_type")
        if self.origin_type and self.origin_type != "cockpit":
            raise ValueError("risk_factor_type is only valid for cockpit interventions")
        if self.responsible_id is not None or self.due_date is not None:
            raise ValueError(
                "Traceable cockpit interventions do not accept responsible_id or due_date"
            )

        self.origin_type = "cockpit"
        self.origin_factor = factor
        return self


class EducationalInterventionUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=4000)
    status: Optional[InterventionStatus] = None
    responsible_id: Optional[UUID] = None
    due_date: Optional[date] = None
    result_note: Optional[str] = Field(default=None, max_length=4000)

    model_config = ConfigDict(extra="forbid")

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        normalized = _strip_html(value).strip()
        if not normalized:
            raise ValueError("Intervention title cannot be blank")
        return normalized

    @field_validator("description", "result_note")
    @classmethod
    def normalize_optional_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        normalized = _strip_html(value).strip()
        return normalized or None


class EducationalInterventionFilters(BaseModel):
    team_id: Optional[UUID] = None
    doctor_id: Optional[UUID] = None
    track_id: Optional[UUID] = None
    doubt_id: Optional[UUID] = None
    status: Optional[InterventionStatus] = None
    is_overdue: Optional[bool] = None


class EducationalInterventionResponse(BaseModel):
    id: UUID
    hospital_id: UUID
    team_id: UUID
    team_name: Optional[str] = None
    doctor_id: Optional[UUID] = None
    doctor_name: Optional[str] = None
    track_id: Optional[UUID] = None
    doubt_id: Optional[UUID] = None
    origin_type: Optional[str] = None
    origin_factor: Optional[str] = None
    risk_factor_type: Optional[RiskFactorType] = None
    title: str
    description: Optional[str] = None
    status: InterventionStatus
    responsible_id: Optional[UUID] = None
    due_date: Optional[date] = None
    result_note: Optional[str] = None
    is_overdue: bool
    created_by: Optional[UUID] = None
    updated_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
