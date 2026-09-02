"""Read-only XLSX composition for monthly published schedule billing exports."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from io import BytesIO
from typing import Any, Final

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from supabase import Client


EXPORT_ROW_LIMIT: Final = 50_000
EXPORT_PAGE_SIZE: Final = 1_000
UNKNOWN_EXPORT_VALUE: Final = "Não informado"
PUBLISHED_EXPORT_STATUS: Final = "Publicada"
EXPORT_HEADERS: Final[tuple[str, str, str, str, str, str]] = (
    "Nome completo do profissional",
    "Data",
    "Turno",
    "Equipe",
    "Setor",
    "Status",
)


class ScheduleBillingExportError(RuntimeError):
    """Base exception for schedule billing export domain failures."""


class ExportRowLimitExceededError(ScheduleBillingExportError):
    """Raised before creating a workbook when a competence exceeds the row cap."""

    code: Final = "EXPORT_ROW_LIMIT_EXCEEDED"
    message: Final = (
        "Esta competência possui mais de 50.000 plantões publicados e não pode ser "
        "exportada em um único arquivo."
    )

    def __init__(self) -> None:
        super().__init__(self.message)


@dataclass(frozen=True, slots=True)
class ScheduleBillingExportRow:
    """The six persisted values permitted in a billing export row."""

    professional_name: str
    slot_date: date
    shift: str
    team_name: str
    sector_name: str
    status: str = PUBLISHED_EXPORT_STATUS


@dataclass(frozen=True, slots=True)
class ScheduleBillingExportResult:
    """In-memory billing export result; content is absent when no slot is eligible."""

    content: bytes | None
    row_count: int


class ScheduleBillingExportService:
    """Read, enrich, and compose a hospital's monthly published schedule export.

    The caller supplies the RLS-bound Supabase client and the already authenticated
    user context. This service intentionally does not authenticate requests, apply
    rate limits, or expose an HTTP response.
    """

    def __init__(self, db: Client, current_user: Mapping[str, Any]) -> None:
        """Initialize the service with the authenticated RLS client and session context."""
        self._db = db
        self._hospital_id = str(current_user["hospital_id"])

    def export(self, period_start: date, period_end: date) -> ScheduleBillingExportResult:
        """Build an XLSX export for the inclusive competence interval.

        Raises:
            ExportRowLimitExceededError: If more than 50,000 eligible slots exist.
        """
        rows = self.get_enriched_rows(period_start=period_start, period_end=period_end)
        if not rows:
            return ScheduleBillingExportResult(content=None, row_count=0)

        return ScheduleBillingExportResult(
            content=self.build_xlsx(rows),
            row_count=len(rows),
        )

    def get_enriched_rows(
        self, period_start: date, period_end: date
    ) -> list[ScheduleBillingExportRow]:
        """Return all eligible slots enriched in batches and ordered for the workbook."""
        slots = self._load_published_slots(period_start=period_start, period_end=period_end)
        if not slots:
            return []

        professional_names = self._load_professional_names(slots)
        teams = self._load_teams(slots)
        sector_names = self._load_sector_names(teams.values())

        rows = [
            ScheduleBillingExportRow(
                professional_name=professional_names.get(
                    str(slot.get("doctor_id")), UNKNOWN_EXPORT_VALUE
                ),
                slot_date=self._parse_slot_date(slot["slot_date"]),
                shift=self._text_value(slot.get("shift")),
                team_name=self._team_name(slot, teams),
                sector_name=self._sector_name(slot, teams, sector_names),
            )
            for slot in slots
        ]
        return sorted(
            rows,
            key=lambda row: (row.slot_date, row.professional_name.casefold(), row.shift.casefold()),
        )

    def build_xlsx(self, rows: Sequence[ScheduleBillingExportRow]) -> bytes:
        """Compose the contracted single-sheet XLSX entirely in memory."""
        workbook = Workbook(write_only=True)
        worksheet = workbook.create_sheet(title="Escala")
        worksheet.append(EXPORT_HEADERS)

        for row in sorted(
            rows,
            key=lambda item: (
                item.slot_date,
                item.professional_name.casefold(),
                item.shift.casefold(),
            ),
        ):
            date_cell = WriteOnlyCell(worksheet, value=row.slot_date)
            date_cell.number_format = "dd/mm/aaaa"
            worksheet.append(
                [
                    self._literal_text_cell(worksheet, row.professional_name),
                    date_cell,
                    self._literal_text_cell(worksheet, row.shift),
                    self._literal_text_cell(worksheet, row.team_name),
                    self._literal_text_cell(worksheet, row.sector_name),
                    self._literal_text_cell(worksheet, PUBLISHED_EXPORT_STATUS),
                ]
            )

        output = BytesIO()
        workbook.save(output)
        return output.getvalue()

    def _load_published_slots(self, period_start: date, period_end: date) -> list[dict[str, Any]]:
        """Read every eligible slot with deterministic, bounded pagination."""
        slots: list[dict[str, Any]] = []
        offset = 0

        while True:
            # The final probe requests a single row, so processing stops exactly
            # when the 50,001st eligible slot is detected.
            remaining_with_probe = EXPORT_ROW_LIMIT + 1 - len(slots)
            page_size = min(EXPORT_PAGE_SIZE, remaining_with_probe)
            response = (
                self._db.table("schedule_slots")
                .select(
                    "id, doctor_id, team_id, slot_date, shift, "
                    "schedules!inner(hospital_id, status)"
                )
                .eq("hospital_id", self._hospital_id)
                .eq("schedules.hospital_id", self._hospital_id)
                .eq("schedules.status", "published")
                .gte("slot_date", period_start.isoformat())
                .lte("slot_date", period_end.isoformat())
                .order("slot_date", desc=False)
                .order("id", desc=False)
                .range(offset, offset + page_size - 1)
                .execute()
            )
            page = response.data or []
            slots.extend(page)

            if len(slots) > EXPORT_ROW_LIMIT:
                raise ExportRowLimitExceededError()
            if len(page) < page_size:
                return slots
            offset += len(page)

    def _load_professional_names(self, slots: Sequence[Mapping[str, Any]]) -> dict[str, str]:
        """Load only exportable professional names for the returned slot IDs."""
        doctor_ids = sorted({str(slot["doctor_id"]) for slot in slots if slot.get("doctor_id")})
        if not doctor_ids:
            return {}

        response = (
            self._db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", self._hospital_id)
            .in_("id", doctor_ids)
            .execute()
        )
        return {
            str(profile["id"]): self._text_value(profile.get("full_name"))
            for profile in (response.data or [])
            if profile.get("full_name")
        }

    def _load_teams(self, slots: Sequence[Mapping[str, Any]]) -> dict[str, dict[str, Any]]:
        """Load team names and sector IDs once for all returned slots."""
        team_ids = sorted({str(slot["team_id"]) for slot in slots if slot.get("team_id")})
        if not team_ids:
            return {}

        response = (
            self._db.table("hospital_teams")
            .select("id, name, sector_id")
            .eq("hospital_id", self._hospital_id)
            .in_("id", team_ids)
            .execute()
        )
        return {str(team["id"]): team for team in (response.data or [])}

    def _load_sector_names(self, teams: Iterable[Mapping[str, Any]]) -> dict[str, str]:
        """Load sector names once for all resolved teams."""
        sector_ids = sorted({str(team["sector_id"]) for team in teams if team.get("sector_id")})
        if not sector_ids:
            return {}

        response = (
            self._db.table("hospital_sectors")
            .select("id, name")
            .eq("hospital_id", self._hospital_id)
            .in_("id", sector_ids)
            .execute()
        )
        return {
            str(sector["id"]): self._text_value(sector.get("name"))
            for sector in (response.data or [])
            if sector.get("name")
        }

    @staticmethod
    def _parse_slot_date(value: object) -> date:
        """Normalize Supabase DATE values while keeping an Excel-native date."""
        if isinstance(value, date):
            return value
        return date.fromisoformat(str(value).split("T", 1)[0])

    @staticmethod
    def _text_value(value: object) -> str:
        """Return the persisted textual value or the contract fallback."""
        return str(value) if value not in (None, "") else UNKNOWN_EXPORT_VALUE

    @staticmethod
    def _literal_text_cell(worksheet: Any, value: str) -> WriteOnlyCell:
        """Create a string cell that cannot be treated as an Excel formula."""
        cell = WriteOnlyCell(worksheet, value=value)
        cell.data_type = "s"
        return cell

    @staticmethod
    def _team_name(slot: Mapping[str, Any], teams: Mapping[str, Mapping[str, Any]]) -> str:
        """Resolve a team name without discarding an eligible slot."""
        team = teams.get(str(slot.get("team_id")))
        return ScheduleBillingExportService._text_value(team.get("name") if team else None)

    @staticmethod
    def _sector_name(
        slot: Mapping[str, Any],
        teams: Mapping[str, Mapping[str, Any]],
        sector_names: Mapping[str, str],
    ) -> str:
        """Resolve the sector derived from a resolved team without dropping the slot."""
        team = teams.get(str(slot.get("team_id")))
        if not team or not team.get("sector_id"):
            return UNKNOWN_EXPORT_VALUE
        return sector_names.get(str(team["sector_id"]), UNKNOWN_EXPORT_VALUE)
