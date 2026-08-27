"""Pydantic models for hospital-configurable shifts."""

import re
import unicodedata
from datetime import datetime, time
from typing import Any, List, Literal, Optional, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ShiftColor = Literal["amber", "blue", "violet", "emerald", "rose", "cyan"]

# Mirrors hospital_shifts_key_slug in supabase/migrations/059_hospital_shifts.sql.
_SLUG_PATTERN = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")

MAX_SHIFTS_PER_HOSPITAL = 24


def slugify_shift_key(value: str) -> str:
    """Derive a stable ASCII slug, since the key is written to schedule_slots.shift."""
    decomposed = unicodedata.normalize("NFKD", value)
    ascii_only = decomposed.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", ascii_only)).strip("-")


class HospitalShiftResponse(BaseModel):
    """A configured shift as exposed to the manager grid and the doctor agenda."""

    id: UUID
    key: str
    label: str
    start_time: time
    end_time: time
    color: ShiftColor
    position: int
    is_active: bool = True
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class HospitalShiftsListResponse(BaseModel):
    shifts: List[HospitalShiftResponse] = Field(default_factory=list)


class HospitalShiftCreate(BaseModel):
    label: str = Field(..., min_length=1, max_length=80)
    start_time: time
    end_time: time
    color: ShiftColor = "amber"
    # Optional: when omitted the key is derived from the label. Explicit keys let
    # a hospital keep a legacy value that already exists in schedule_slots.shift.
    key: Optional[str] = Field(default=None, max_length=60)
    position: Optional[int] = Field(default=None, ge=0, le=999)

    model_config = ConfigDict(extra="forbid")

    @field_validator("label", mode="before")
    @classmethod
    def normalize_label(cls, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("Shift label cannot be blank")
        return normalized

    @field_validator("key", mode="before")
    @classmethod
    def normalize_key(cls, value: Any) -> Any:
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        normalized = slugify_shift_key(value)
        if not normalized or not _SLUG_PATTERN.match(normalized):
            raise ValueError("Shift key must be a slug such as 'plantao-12h'")
        return normalized

    @model_validator(mode="after")
    def validate_bounds(self) -> Self:
        # end_time < start_time is legitimate — it means the shift crosses
        # midnight. Only a zero-length shift is meaningless.
        if self.start_time == self.end_time:
            raise ValueError("Shift start and end times must differ")
        if self.key is None:
            derived = slugify_shift_key(self.label)
            if not derived:
                raise ValueError("Shift label must contain letters or digits")
            self.key = derived
        return self


class HospitalShiftUpdate(BaseModel):
    """Partial update. `key` is intentionally absent — see below."""

    label: Optional[str] = Field(default=None, min_length=1, max_length=80)
    start_time: Optional[time] = None
    end_time: Optional[time] = None
    color: Optional[ShiftColor] = None
    position: Optional[int] = Field(default=None, ge=0, le=999)
    is_active: Optional[bool] = None

    # The key is immutable: schedule_slots.shift stores it as plain text with no
    # foreign key, so renaming it would orphan every existing slot.
    model_config = ConfigDict(extra="forbid")

    @field_validator("label", mode="before")
    @classmethod
    def normalize_label(cls, value: Any) -> Any:
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("Shift label cannot be blank")
        return normalized


class HospitalShiftReorderItem(BaseModel):
    id: UUID
    position: int = Field(..., ge=0, le=999)

    model_config = ConfigDict(extra="forbid")


class HospitalShiftReorder(BaseModel):
    shifts: List[HospitalShiftReorderItem] = Field(..., min_length=1)

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_unique_ids(self) -> Self:
        ids = [item.id for item in self.shifts]
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate shift id in reorder payload")
        return self
