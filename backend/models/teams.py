"""Pydantic models for hospital teams, sectors and doctor assignments."""

from datetime import date, datetime
from typing import Any, Literal, Optional, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def _trim_required(value: Any, field_label: str) -> Any:
    if not isinstance(value, str):
        return value
    normalized = value.strip()
    if not normalized:
        raise ValueError(f"{field_label} cannot be blank")
    return normalized


def _trim_optional(value: Any) -> Any:
    if value is None:
        return None
    if not isinstance(value, str):
        return value
    normalized = value.strip()
    return normalized or None


class HospitalSectorResponse(BaseModel):
    id: UUID
    name: str
    description: Optional[str] = None
    is_active: bool = True

    model_config = ConfigDict(from_attributes=True)


class HospitalSectorCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    description: Optional[str] = Field(default=None, max_length=1000)

    model_config = ConfigDict(extra="forbid")

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return _trim_required(value, "Sector name")

    @field_validator("description", mode="before")
    @classmethod
    def normalize_description(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)


class HospitalTeamCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    sector_id: Optional[UUID] = None
    new_sector_name: Optional[str] = Field(default=None, max_length=160)
    description: Optional[str] = Field(default=None, max_length=1000)

    model_config = ConfigDict(extra="forbid")

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return _trim_required(value, "Team name")

    @field_validator("new_sector_name", mode="before")
    @classmethod
    def normalize_new_sector_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return _trim_required(value, "Sector name")

    @field_validator("description", mode="before")
    @classmethod
    def normalize_description(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)

    @model_validator(mode="after")
    def validate_sector_choice(self) -> Self:
        has_existing_sector = self.sector_id is not None
        has_new_sector = self.new_sector_name is not None
        if has_existing_sector == has_new_sector:
            raise ValueError("Provide exactly one of sector_id or new_sector_name")
        return self


class HospitalTeamUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=160)
    sector_id: Optional[UUID] = None
    new_sector_name: Optional[str] = Field(default=None, max_length=160)
    description: Optional[str] = Field(default=None, max_length=1000)
    is_active: Optional[bool] = None

    model_config = ConfigDict(extra="forbid")

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return _trim_required(value, "Team name")

    @field_validator("new_sector_name", mode="before")
    @classmethod
    def normalize_new_sector_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return _trim_required(value, "Sector name")

    @field_validator("description", mode="before")
    @classmethod
    def normalize_description(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)

    @model_validator(mode="after")
    def validate_sector_change(self) -> Self:
        provided = self.model_fields_set
        sector_fields_were_sent = (
            "sector_id" in provided or "new_sector_name" in provided
        )
        if not sector_fields_were_sent:
            return self

        has_existing_sector = self.sector_id is not None
        has_new_sector = self.new_sector_name is not None
        if has_existing_sector == has_new_sector:
            raise ValueError(
                "Provide exactly one of sector_id or new_sector_name when changing sector"
            )
        return self


class HospitalTeamMember(BaseModel):
    assignment_id: UUID
    doctor_id: UUID
    doctor_name: str
    role: str
    is_primary: bool
    started_at: datetime

    model_config = ConfigDict(from_attributes=True)


class HospitalTeamResponse(BaseModel):
    id: UUID
    sector_id: Optional[UUID] = None
    sector_name: Optional[str] = None
    name: str
    description: Optional[str] = None
    is_active: bool
    active_doctors_count: int = 0
    members: list[HospitalTeamMember] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class HospitalTeamSummaryResponse(BaseModel):
    id: UUID
    sector_id: Optional[UUID] = None
    sector_name: Optional[str] = None
    name: str
    description: Optional[str] = None
    is_active: bool
    active_doctors_count: int = 0

    model_config = ConfigDict(from_attributes=True)


class HospitalTeamListItem(HospitalTeamResponse):
    pass


class HospitalTeamsListResponse(BaseModel):
    teams: list[HospitalTeamResponse]


class DoctorTeamAssignmentResponse(BaseModel):
    id: UUID
    hospital_id: UUID
    doctor_id: UUID
    team_id: UUID
    role: str
    is_primary: bool
    assigned_by: Optional[UUID] = None
    started_at: datetime
    ended_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


TeamAssignmentRole = Literal["member", "lead", "supervisor", "support"]


class DoctorTeamAssignmentCreate(BaseModel):
    doctor_id: UUID
    role: TeamAssignmentRole = "member"
    is_primary: bool = False

    model_config = ConfigDict(extra="forbid")


class DoctorTeamAssignmentUpdate(BaseModel):
    role: Optional[TeamAssignmentRole] = None
    is_primary: Optional[bool] = None

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_has_update(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("At least one assignment field must be provided")
        return self


class MyTeamMember(BaseModel):
    doctor_id: UUID
    doctor_name: str
    role: TeamAssignmentRole
    is_primary: bool
    today_status: Literal["on_shift", "off_shift"]


class MyTeamSlot(BaseModel):
    id: UUID
    doctor_id: UUID
    doctor_name: str
    slot_date: date
    shift: str


class MyTeamItem(BaseModel):
    id: UUID
    name: str
    sector_id: Optional[UUID] = None
    sector_name: Optional[str] = None
    description: Optional[str] = None
    my_role: TeamAssignmentRole
    is_primary: bool
    members: list[MyTeamMember] = Field(default_factory=list)
    today_slots: list[MyTeamSlot] = Field(default_factory=list)


class MyTeamResponse(BaseModel):
    date: date
    teams: list[MyTeamItem] = Field(default_factory=list)


class MyTeamSummaryItem(BaseModel):
    """Private team association without member or schedule data."""

    id: UUID
    name: str
    sector_id: Optional[UUID] = None
    sector_name: Optional[str] = None
    my_role: TeamAssignmentRole
    is_primary: bool


class MyTeamSummaryResponse(BaseModel):
    """Minimal team associations for the doctor's home."""

    teams: list[MyTeamSummaryItem] = Field(default_factory=list)
