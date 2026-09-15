"""Pydantic models for the on-call (sobreaviso) roster."""

import re
from datetime import datetime
from typing import Any, List, Optional, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# Mirrors on_call_contacts_phone_e164 in supabase/migrations/065_on_call_roster.sql.
_E164_PATTERN = re.compile(r"^\+[1-9][0-9]{7,14}$")

# Brazil is the only tenant base today, so a number typed without the country
# code is assumed to be Brazilian rather than rejected — the manager transcribing
# a roster writes "(11) 99999-9999", not "+5511999999999".
_DEFAULT_COUNTRY_CODE = "55"


def normalize_phone(value: Any) -> Any:
    """Coerce a typed phone number into E.164.

    Stored normalized so the doctor's screen can build ``tel:`` and ``wa.me``
    links without guessing at 3am.
    """
    if not isinstance(value, str):
        return value

    trimmed = value.strip()
    if not trimmed:
        raise ValueError("Telefone é obrigatório")

    has_plus = trimmed.startswith("+")
    digits = re.sub(r"\D", "", trimmed)
    if not digits:
        raise ValueError("Telefone deve conter dígitos")

    if not has_plus:
        # 10 or 11 digits is a local Brazilian number (with area code); anything
        # longer already carries a country code.
        if len(digits) in (10, 11):
            digits = f"{_DEFAULT_COUNTRY_CODE}{digits}"

    candidate = f"+{digits}"
    if not _E164_PATTERN.match(candidate):
        raise ValueError("Telefone inválido. Use DDD + número, por exemplo (11) 99999-9999.")
    return candidate


def _trim_required(value: Any, field_label: str) -> Any:
    if not isinstance(value, str):
        return value
    normalized = value.strip()
    if not normalized:
        raise ValueError(f"{field_label} é obrigatório")
    return normalized


def _trim_optional(value: Any) -> Any:
    if value is None or not isinstance(value, str):
        return value
    return value.strip() or None


# ── Specialties ──────────────────────────────────────────────────────────────


class OnCallSpecialtyResponse(BaseModel):
    id: UUID
    name: str
    position: int = 0
    is_active: bool = True
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True, extra="ignore")


class OnCallSpecialtyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    position: Optional[int] = Field(default=None, ge=0, le=999)

    model_config = ConfigDict(extra="forbid")

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return _trim_required(value, "Nome da especialidade")


class OnCallSpecialtyUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=160)
    position: Optional[int] = Field(default=None, ge=0, le=999)
    is_active: Optional[bool] = None

    model_config = ConfigDict(extra="forbid")

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return _trim_required(value, "Nome da especialidade")


# ── Contacts ─────────────────────────────────────────────────────────────────


class OnCallContactResponse(BaseModel):
    id: UUID
    specialty_id: UUID
    full_name: str
    phone: str
    crm: Optional[str] = None
    notes: Optional[str] = None
    profile_id: Optional[UUID] = None
    is_active: bool = True
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True, extra="ignore")


class OnCallContactCreate(BaseModel):
    specialty_id: UUID
    full_name: str = Field(..., min_length=1, max_length=160)
    phone: str = Field(..., max_length=32)
    crm: Optional[str] = Field(default=None, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=1000)
    # Preenchido só quando o especialista também é usuário do tenant; o caso
    # normal é contato externo sem login.
    profile_id: Optional[UUID] = None

    model_config = ConfigDict(extra="forbid")

    @field_validator("full_name", mode="before")
    @classmethod
    def normalize_full_name(cls, value: str) -> str:
        return _trim_required(value, "Nome do contato")

    @field_validator("phone", mode="before")
    @classmethod
    def normalize_phone_field(cls, value: str) -> str:
        return normalize_phone(value)

    @field_validator("crm", "notes", mode="before")
    @classmethod
    def normalize_optional(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)


class OnCallContactUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=160)
    phone: Optional[str] = Field(default=None, max_length=32)
    crm: Optional[str] = Field(default=None, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=1000)
    profile_id: Optional[UUID] = None
    is_active: Optional[bool] = None

    model_config = ConfigDict(extra="forbid")

    @field_validator("full_name", mode="before")
    @classmethod
    def normalize_full_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return _trim_required(value, "Nome do contato")

    @field_validator("phone", mode="before")
    @classmethod
    def normalize_phone_field(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return normalize_phone(value)

    @field_validator("crm", "notes", mode="before")
    @classmethod
    def normalize_optional(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)


# ── Assignments ──────────────────────────────────────────────────────────────


class OnCallAssignmentCreate(BaseModel):
    contact_id: UUID
    starts_at: datetime
    ends_at: datetime
    notes: Optional[str] = Field(default=None, max_length=1000)

    model_config = ConfigDict(extra="forbid")

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)

    @model_validator(mode="after")
    def validate_period(self) -> Self:
        if self.ends_at <= self.starts_at:
            raise ValueError("O fim do sobreaviso deve ser depois do início")
        return self


class OnCallAssignmentUpdate(BaseModel):
    contact_id: Optional[UUID] = None
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    notes: Optional[str] = Field(default=None, max_length=1000)

    model_config = ConfigDict(extra="forbid")

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)

    @model_validator(mode="after")
    def validate_period(self) -> Self:
        if (
            self.starts_at is not None
            and self.ends_at is not None
            and self.ends_at <= self.starts_at
        ):
            raise ValueError("O fim do sobreaviso deve ser depois do início")
        return self


class OnCallAssignmentResponse(BaseModel):
    id: UUID
    specialty_id: UUID
    specialty_name: str
    contact_id: UUID
    contact_name: str
    phone: str
    crm: Optional[str] = None
    starts_at: datetime
    ends_at: datetime
    notes: Optional[str] = None

    model_config = ConfigDict(from_attributes=True, extra="ignore")


# ── Aggregated views ─────────────────────────────────────────────────────────


class OnCallNowEntry(BaseModel):
    """One specialty and who is covering it right now."""

    specialty_id: UUID
    specialty_name: str
    # Vazio quando ninguém está de sobreaviso: a tela precisa dizer "sem
    # cobertura" em vez de omitir a especialidade, senão o plantonista não
    # distingue "não tem" de "não cadastraram".
    on_call: List[OnCallAssignmentResponse] = Field(default_factory=list)


class OnCallNowResponse(BaseModel):
    as_of: datetime
    timezone: str
    specialties: List[OnCallNowEntry] = Field(default_factory=list)


class OnCallRosterResponse(BaseModel):
    start: datetime
    end: datetime
    timezone: str
    assignments: List[OnCallAssignmentResponse] = Field(default_factory=list)


class OnCallSpecialtiesListResponse(BaseModel):
    specialties: List[OnCallSpecialtyResponse] = Field(default_factory=list)


class OnCallContactsListResponse(BaseModel):
    contacts: List[OnCallContactResponse] = Field(default_factory=list)
