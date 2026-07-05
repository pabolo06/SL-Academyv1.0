"""
SL Academy Platform - Doubt Management Models
Pydantic models for doubts and answers
"""

import re
from datetime import datetime
from enum import Enum
from typing import List, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _strip_html(text: str) -> str:
    """Remove all HTML/script tags from text (replaces bleach.clean with tags=[])"""
    return re.sub(r"<[^>]+>", "", text)


class DoubtStatus(str, Enum):
    """Doubt status enum"""

    PENDING = "pending"
    ANSWERED = "answered"


class Criticality(str, Enum):
    """Managerial doubt criticality."""

    CRITICA = "Critica"
    ALTA = "Alta"
    MEDIA = "Media"
    BAIXA = "Baixa"


class OperationalStatus(str, Enum):
    """Derived operational status for managerial triage."""

    PENDING = "Pendente"
    ANSWERED = "Respondida"
    SLA_BREACHED = "SLA estourado"
    RECURRING = "Recorrente"


class DoubtBase(BaseModel):
    """Base doubt model"""

    lesson_id: UUID
    text: str = Field(..., min_length=10, max_length=5000, description="Doubt text")
    image_url: Optional[str] = Field(None, description="Optional image URL")

    @field_validator("text")
    @classmethod
    def sanitize_text(cls, v):
        """Remove HTML/script tags from text"""
        return _strip_html(v)


class DoubtCreate(DoubtBase):
    """Doubt creation request"""

    pass


class DoubtUpdate(BaseModel):
    """Doubt update request (for answering)"""

    answer: str = Field(..., min_length=10, max_length=5000, description="Answer text")

    @field_validator("answer")
    @classmethod
    def sanitize_answer(cls, v):
        """Remove HTML/script tags from answer"""
        return _strip_html(v)


class Doubt(DoubtBase):
    """Doubt response model"""

    id: UUID
    profile_id: UUID
    status: DoubtStatus
    answer: Optional[str] = None
    answered_by: Optional[UUID] = None
    answered_by_name: Optional[str] = None
    answered_at: Optional[datetime] = None
    ai_summary: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True, extra="ignore")


class ManagerialReference(BaseModel):
    """Small reference object used by managerial doubt responses."""

    id: UUID
    name: str


class ManagerialDoubtItem(Doubt):
    """Doubt item enriched with managerial metadata and derived fields."""

    doctor: ManagerialReference
    primary_team: Optional[ManagerialReference] = None
    lesson: ManagerialReference
    track: ManagerialReference
    criticality: Optional[Criticality] = None
    criticality_source: Optional[str] = None
    criticality_reviewed_by: Optional[UUID] = None
    criticality_reviewed_at: Optional[datetime] = None
    theme: Optional[str] = None
    theme_reviewed_by: Optional[UUID] = None
    theme_reviewed_at: Optional[datetime] = None
    sla_due_at: datetime
    is_sla_breached: bool
    is_recurring: bool
    operational_status: OperationalStatus


class ManagerialDoubtGroup(BaseModel):
    """Aggregated counters for a managerial grouping."""

    id: Optional[UUID] = None
    name: str
    count: int
    critical_count: int
    sla_breached_count: int


class ManagerialDoubtGroups(BaseModel):
    """Doubt counters grouped by manager dimensions."""

    team: List[ManagerialDoubtGroup]
    track: List[ManagerialDoubtGroup]
    theme: List[ManagerialDoubtGroup]


class ManagerialDoubtsResponse(BaseModel):
    """Managerial doubts list response."""

    items: List[ManagerialDoubtItem]
    groups: ManagerialDoubtGroups
    count: int
    critical_count: int
    sla_breached_count: int


class DoubtCriticalityUpdate(BaseModel):
    """Manager review request for criticality and theme."""

    criticality: Criticality
    theme: Optional[str] = Field(None, min_length=1, max_length=160)

    @field_validator("theme")
    @classmethod
    def sanitize_theme(cls, v):
        """Normalize optional managerial theme."""
        if v is None:
            return None
        sanitized = _strip_html(v).strip()
        return sanitized or None
