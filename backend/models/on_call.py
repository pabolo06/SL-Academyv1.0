"""Pydantic models for the on-call (sobreaviso) roster."""

import re
from datetime import date, datetime
from typing import Any, List, Literal, Optional, Self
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


class OnCallAssignmentsBulkCreate(BaseModel):
    """Input contract for creating on-call assignments from hospital shifts.

    The route that consumes this model resolves every shift and contact under the
    authenticated hospital.  In particular, it deliberately carries no
    ``hospital_id`` or specialty supplied by the client.
    """

    contact_id: UUID
    dates: List[date] = Field(..., min_length=1)
    shift_ids: List[UUID] = Field(..., min_length=1)

    model_config = ConfigDict(extra="forbid")

    @field_validator("dates", mode="before")
    @classmethod
    def validate_dates_are_iso_calendar_strings(cls, value: Any) -> Any:
        """Reject Pydantic's permissive date coercion at this API boundary."""
        if not isinstance(value, list):
            raise ValueError("Dates must be a list of YYYY-MM-DD strings")

        for item in value:
            if not isinstance(item, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", item):
                raise ValueError("Each date must use the YYYY-MM-DD format")
            try:
                date.fromisoformat(item)
            except ValueError as exc:
                raise ValueError("Each date must be a valid calendar date") from exc
        return value

    @model_validator(mode="after")
    def validate_unique_dates_and_shift_ids(self) -> Self:
        if len(set(self.dates)) != len(self.dates):
            raise ValueError("Duplicate dates are not allowed")
        if len(set(self.shift_ids)) != len(self.shift_ids):
            raise ValueError("Duplicate shift IDs are not allowed")
        return self


class OnCallAssignmentsBulkResponse(BaseModel):
    """Result contract for a successful bulk on-call assignment creation."""

    created_count: int = Field(..., ge=1)

    model_config = ConfigDict(extra="forbid")


# ── Spreadsheet import ──────────────────────────────────────────────────────


OnCallImportFileType = Literal["csv", "xlsx"]
OnCallImportEncoding = Literal["utf-8", "utf-8-sig", "cp1252", "latin-1"]
OnCallImportDelimiter = Literal[",", ";"]


class OnCallImportTemplateContract(BaseModel):
    """Static contract represented by the binary XLSX template endpoint."""

    headers: List[str] = Field(
        default_factory=lambda: [
            "especialidade",
            "contato",
            "telefone",
            "data",
            "turno",
            "inicio",
            "fim",
            "observacoes",
        ],
        min_length=8,
        max_length=8,
    )

    model_config = ConfigDict(extra="forbid")


class OnCallImportPreviewRequest(BaseModel):
    """Multipart fields accepted alongside the preview file."""

    sheet_name: Optional[str] = Field(default=None, min_length=1, max_length=255)

    model_config = ConfigDict(extra="forbid")

    @field_validator("sheet_name", mode="before")
    @classmethod
    def normalize_sheet_name(cls, value: Optional[str]) -> Optional[str]:
        return _trim_optional(value)


class OnCallImportInterpretation(BaseModel):
    """Server-selected parser settings bound into the signed preview receipt."""

    sheet_name: Optional[str] = Field(default=None, max_length=255)
    encoding: Optional[OnCallImportEncoding] = None
    delimiter: Optional[OnCallImportDelimiter] = None

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_file_interpretation(self) -> Self:
        is_xlsx = self.sheet_name is not None
        has_csv_interpretation = self.encoding is not None or self.delimiter is not None
        if is_xlsx and has_csv_interpretation:
            raise ValueError("XLSX interpretation cannot include CSV encoding or delimiter")
        if not is_xlsx and (self.encoding is None) != (self.delimiter is None):
            raise ValueError("CSV interpretation requires both encoding and delimiter")
        return self


class OnCallImportSheetSelectionResponse(BaseModel):
    """Response returned when an XLSX requires an explicit sheet selection."""

    status: Literal["sheet_selection_required"] = "sheet_selection_required"
    sheet_names: List[str] = Field(..., min_length=2, max_length=100)
    file_type: Literal["xlsx"] = "xlsx"

    model_config = ConfigDict(extra="forbid")

    @field_validator("sheet_names")
    @classmethod
    def validate_sheet_names(cls, value: List[str]) -> List[str]:
        normalized = [_trim_required(name, "Nome da aba") for name in value]
        if len(set(normalized)) != len(normalized):
            raise ValueError("Sheet names must be unique")
        return normalized


class OnCallImportValidLine(BaseModel):
    """One fully resolved and materialized assignment shown in a preview."""

    source_line: int = Field(..., ge=2)
    specialty: str = Field(..., min_length=1, max_length=160)
    contact: str = Field(..., min_length=1, max_length=160)
    phone: Optional[str] = Field(default=None, max_length=32)
    date_short: str = Field(..., min_length=10, max_length=10)
    date_long: str = Field(..., min_length=1, max_length=100)
    shift: Optional[str] = Field(default=None, max_length=160)
    starts_at: datetime
    ends_at: datetime
    notes: Optional[str] = Field(default=None, max_length=1000)

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_materialized_period(self) -> Self:
        if self.ends_at <= self.starts_at:
            raise ValueError("Import line end must be after start")
        return self


class OnCallImportLineError(BaseModel):
    """Actionable validation error tied to a physical source line."""

    source_line: int = Field(..., ge=2)
    field: str = Field(..., min_length=1, max_length=64)
    code: str = Field(..., min_length=1, max_length=100)
    message: str = Field(..., min_length=1, max_length=500)
    received_value: Optional[str] = Field(default=None, max_length=1000)

    model_config = ConfigDict(extra="forbid")


class OnCallImportErrorGroup(BaseModel):
    """Same error grouped across source lines for a compact preview."""

    code: str = Field(..., min_length=1, max_length=100)
    message: str = Field(..., min_length=1, max_length=500)
    source_lines: List[int] = Field(..., min_length=1)
    received_values: List[str] = Field(default_factory=list, max_length=1000)

    model_config = ConfigDict(extra="forbid")

    @field_validator("source_lines")
    @classmethod
    def validate_source_lines(cls, value: List[int]) -> List[int]:
        if any(line < 2 for line in value) or len(set(value)) != len(value):
            raise ValueError("Source lines must be unique data-row numbers")
        return value


class OnCallImportMissingContact(BaseModel):
    specialty: str = Field(..., min_length=1, max_length=160)
    contact: str = Field(..., min_length=1, max_length=160)

    model_config = ConfigDict(extra="forbid")


class OnCallImportPreviewResponse(BaseModel):
    """Complete, stateless result of a validated import preview."""

    status: Literal["preview_ready"] = "preview_ready"
    file_type: OnCallImportFileType
    interpretation: OnCallImportInterpretation
    total_rows: int = Field(..., ge=1)
    valid_rows: int = Field(..., ge=0)
    error_rows: int = Field(..., ge=0)
    valid_lines: List[OnCallImportValidLine] = Field(default_factory=list)
    line_errors: List[OnCallImportLineError] = Field(default_factory=list)
    error_groups: List[OnCallImportErrorGroup] = Field(default_factory=list)
    missing_specialties: List[str] = Field(default_factory=list)
    missing_contacts: List[OnCallImportMissingContact] = Field(default_factory=list)
    preview_receipt: str = Field(..., min_length=1, max_length=8192)

    model_config = ConfigDict(extra="forbid")

    @model_validator(mode="after")
    def validate_preview_totals(self) -> Self:
        if self.total_rows != self.valid_rows + self.error_rows:
            raise ValueError("Preview totals must equal valid rows plus error rows")
        if len(self.valid_lines) != self.valid_rows:
            raise ValueError("Valid line count must equal valid_rows")
        error_source_lines = {error.source_line for error in self.line_errors}
        if len(error_source_lines) != self.error_rows:
            raise ValueError("Distinct line errors must equal error_rows")
        return self


class OnCallImportConfirmRequest(BaseModel):
    """Multipart fields accepted alongside the original file on confirmation."""

    preview_receipt: str = Field(..., min_length=1, max_length=8192)

    model_config = ConfigDict(extra="forbid")


class OnCallImportConfirmationResponse(BaseModel):
    created_count: int = Field(..., ge=1)

    model_config = ConfigDict(extra="forbid")


class OnCallImportRetryPreviewRequest(OnCallImportConfirmRequest):
    """Retry receives the original receipt and file, never client-derived state."""


class OnCallImportRecoveryCompletedResponse(OnCallImportConfirmationResponse):
    status: Literal["completed"] = "completed"
    code: Literal["IMPORT_OPERATION_COMPLETED"] = "IMPORT_OPERATION_COMPLETED"


class OnCallImportRecoveryNotFoundResponse(BaseModel):
    status: Literal["not_found"] = "not_found"
    code: Literal["IMPORT_OPERATION_NOT_FOUND"] = "IMPORT_OPERATION_NOT_FOUND"
    message: str = Field(..., min_length=1, max_length=500)

    model_config = ConfigDict(extra="forbid")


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
    specialty_is_active: bool
    contact_id: UUID
    contact_name: str
    contact_is_active: bool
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
    specialty_is_active: bool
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
