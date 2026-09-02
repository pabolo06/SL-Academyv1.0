"""Unit tests for the read-only schedule billing XLSX service."""

from __future__ import annotations

from datetime import date, datetime
from io import BytesIO
from typing import Any

from openpyxl import load_workbook
import pytest

from services.schedule_billing_export_service import (
    EXPORT_HEADERS,
    ExportRowLimitExceededError,
    ScheduleBillingExportRow,
    ScheduleBillingExportService,
)


HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"


class _Response:
    def __init__(self, data: list[dict[str, Any]]) -> None:
        self.data = data


class _Query:
    def __init__(self, db: "_Database", table_name: str) -> None:
        self._db = db
        self._table_name = table_name
        self.filters: list[tuple[str, tuple[Any, ...]]] = []
        self.page: tuple[int, int] | None = None

    def select(self, *args: Any) -> "_Query":
        return self

    def eq(self, *args: Any) -> "_Query":
        self.filters.append(("eq", args))
        return self

    def gte(self, *args: Any) -> "_Query":
        self.filters.append(("gte", args))
        return self

    def lte(self, *args: Any) -> "_Query":
        self.filters.append(("lte", args))
        return self

    def in_(self, *args: Any) -> "_Query":
        self.filters.append(("in", args))
        return self

    def order(self, *args: Any, **kwargs: Any) -> "_Query":
        self.filters.append(("order", args))
        return self

    def range(self, start: int, end: int) -> "_Query":
        self.page = (start, end)
        return self

    def execute(self) -> _Response:
        return _Response(self._db.resolve(self))


class _Database:
    def __init__(self, rows_by_table: dict[str, list[dict[str, Any]]]) -> None:
        self.rows_by_table = rows_by_table
        self.queries: list[_Query] = []

    def table(self, table_name: str) -> _Query:
        query = _Query(self, table_name)
        self.queries.append(query)
        return query

    def resolve(self, query: _Query) -> list[dict[str, Any]]:
        rows = list(self.rows_by_table.get(query._table_name, []))
        if query._table_name == "schedule_slots" and query.page:
            start, end = query.page
            return rows[start : end + 1]
        return rows


def _service(db: _Database) -> ScheduleBillingExportService:
    return ScheduleBillingExportService(db=db, current_user={"hospital_id": HOSPITAL_ID})


def test_export_reads_deterministic_pages_and_enriches_missing_references() -> None:
    slots = [
        {
            "id": "slot-2",
            "doctor_id": "doctor-2",
            "team_id": None,
            "slot_date": "2026-02-02",
            "shift": "night",
        },
        {
            "id": "slot-1",
            "doctor_id": "doctor-1",
            "team_id": "team-1",
            "slot_date": "2026-02-01",
            "shift": "morning",
        },
    ]
    db = _Database(
        {
            "schedule_slots": slots,
            "profiles": [{"id": "doctor-1", "full_name": "Ana"}],
            "hospital_teams": [{"id": "team-1", "name": "UTI", "sector_id": "sector-1"}],
            "hospital_sectors": [{"id": "sector-1", "name": "Crítico"}],
        }
    )

    rows = _service(db).get_enriched_rows(date(2026, 2, 1), date(2026, 2, 28))

    actual_rows = [
        (row.slot_date, row.professional_name, row.team_name, row.sector_name)
        for row in rows
    ]
    assert actual_rows == [
        (date(2026, 2, 1), "Ana", "UTI", "Crítico"),
        (date(2026, 2, 2), "Não informado", "Não informado", "Não informado"),
    ]
    slot_query = next(query for query in db.queries if query._table_name == "schedule_slots")
    assert slot_query.page == (0, 999)
    assert ("eq", ("hospital_id", HOSPITAL_ID)) in slot_query.filters
    assert ("eq", ("schedules.hospital_id", HOSPITAL_ID)) in slot_query.filters
    assert ("eq", ("schedules.status", "published")) in slot_query.filters
    assert ("gte", ("slot_date", "2026-02-01")) in slot_query.filters
    assert ("lte", ("slot_date", "2026-02-28")) in slot_query.filters


def test_export_returns_no_content_when_the_competence_has_no_eligible_slots() -> None:
    result = _service(_Database({"schedule_slots": []})).export(
        date(2026, 2, 1), date(2026, 2, 28)
    )

    assert result.content is None
    assert result.row_count == 0


def test_export_probes_the_50001st_row_without_creating_a_workbook(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import services.schedule_billing_export_service as export_module

    monkeypatch.setattr(export_module, "EXPORT_ROW_LIMIT", 2)
    monkeypatch.setattr(export_module, "EXPORT_PAGE_SIZE", 2)
    db = _Database(
        {
            "schedule_slots": [
                {"id": f"slot-{index}", "doctor_id": "doctor", "slot_date": "2026-02-01"}
                for index in range(3)
            ]
        }
    )
    service = _service(db)

    with pytest.raises(ExportRowLimitExceededError) as error:
        service.export(date(2026, 2, 1), date(2026, 2, 28))

    assert error.value.code == "EXPORT_ROW_LIMIT_EXCEEDED"
    assert db.queries[0].page == (0, 1)
    assert db.queries[1].page == (2, 2)
    assert len(db.queries) == 2


def test_build_xlsx_keeps_untrusted_text_literal_and_uses_native_dates() -> None:
    content = _service(_Database({})).build_xlsx(
        [
            ScheduleBillingExportRow(
                professional_name="=SUM(1,1)",
                slot_date=date(2028, 2, 29),
                shift="+night",
                team_name="-UTI",
                sector_name="@Critical",
                status="Rascunho",
            )
        ]
    )

    workbook = load_workbook(BytesIO(content), data_only=False)
    assert workbook.sheetnames == ["Escala"]
    worksheet = workbook.active
    assert tuple(cell.value for cell in worksheet[1]) == EXPORT_HEADERS
    assert worksheet["A2"].value == "=SUM(1,1)"
    assert worksheet["A2"].data_type == "s"
    assert worksheet["B2"].value == datetime(2028, 2, 29)
    assert worksheet["B2"].number_format == "dd/mm/aaaa"
    assert [worksheet.cell(2, column).value for column in range(3, 7)] == [
        "+night",
        "-UTI",
        "@Critical",
        "Publicada",
    ]
