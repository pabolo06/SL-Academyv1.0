"""
SL Academy Platform - AI Models
Pydantic models for AI assistant requests and responses
"""

from datetime import date, datetime
from enum import Enum
from typing import List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from models.manager import RiskFactor


class ChatMessage(BaseModel):
    """Individual chat message"""

    role: Literal["user", "assistant"] = Field(
        ..., description="Message role: 'user' or 'assistant'"
    )
    content: str = Field(..., description="Message content")


class AssistantRequest(BaseModel):
    """Request for AI assistant endpoint"""

    messages: List[ChatMessage] = Field(
        ..., description="Chat history with at least one message"
    )
    context: Optional[str] = Field(
        default=None,
        max_length=500,
        description=(
            "Optional context about hospital or domain (max 500 characters). "
            "This field is sent as a separate user message and is NEVER injected "
            "into the system prompt."
        ),
    )

    class Config:
        json_schema_extra = {
            "example": {
                "messages": [
                    {
                        "role": "user",
                        "content": "What are the signs of acute myocardial infarction?",
                    }
                ],
                "context": "General hospital, cardiology track",
            }
        }


class AssistantResponse(BaseModel):
    """Response from AI assistant endpoint"""

    response: str = Field(..., description="Assistant's response")
    role: str = Field(..., description="User's role: doctor or manager")
    timestamp: datetime = Field(
        default_factory=datetime.utcnow, description="Response timestamp"
    )


class ManagerAISourceType(str, Enum):
    COCKPIT = "cockpit"
    DOUBT = "doubt"
    TRACK = "track"
    TEAM_DOSSIER = "team_dossier"
    DOCTOR_DOSSIER = "doctor_dossier"


class ManagerAIQueuedResponse(BaseModel):
    task_id: str
    status: Literal["queued"]


class ManagerAIInterventionSuggestionRequest(BaseModel):
    source_type: ManagerAISourceType
    team_id: Optional[UUID] = None
    doctor_id: Optional[UUID] = None
    track_id: Optional[UUID] = None
    doubt_id: Optional[UUID] = None
    factors: list[RiskFactor] = Field(default_factory=list, max_length=20)

    model_config = ConfigDict(extra="forbid")


class ManagerAIInterventionSuggestionResult(BaseModel):
    title: str
    description: str
    team_id: UUID
    doctor_id: Optional[UUID] = None
    due_date: Optional[date] = None
    origin_type: Literal["ai_suggestion"] = "ai_suggestion"
    factors_used: list[str] = Field(default_factory=list)


class ManagerAIPatternSummaryRequest(BaseModel):
    source_type: ManagerAISourceType = ManagerAISourceType.COCKPIT
    team_id: Optional[UUID] = None
    track_id: Optional[UUID] = None
    theme: Optional[str] = Field(default=None, min_length=1, max_length=120)
    period_start: Optional[date] = None
    period_end: Optional[date] = None
    factors: list[RiskFactor] = Field(default_factory=list, max_length=20)

    model_config = ConfigDict(extra="forbid")


class ManagerAIPatternSummaryResult(BaseModel):
    summary: str
    factors_used: list[str] = Field(default_factory=list)
