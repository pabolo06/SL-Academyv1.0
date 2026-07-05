"""
Pydantic models for managerial educational interventions.
"""

import re
from datetime import date, datetime
from enum import Enum
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _strip_html(value: str) -> str:
    return re.sub(r"<[^>]+>", "", value)


class InterventionStatus(str, Enum):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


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
