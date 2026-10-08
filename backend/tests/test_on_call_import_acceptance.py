"""Regression coverage for spreadsheet-import acceptance rules.

The tests in this module are deliberately network-free.  RLS/persistence is
covered separately by ``test_on_call_import_rls_integration.py``.
"""

import logging
import os
import sys
from io import BytesIO
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException
from openpyxl import Workbook

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-48-characters-long-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from core.config import settings  # noqa: E402
from services.on_call_import_service import OnCallImportService  # noqa: E402


HOSPITAL_ID = "11111111-1111-1111-1111-111111111111"
ACTOR_ID = "22222222-2222-2222-2222-222222222222"
SPECIALTY_ID = "33333333-3333-3333-3333-333333333333"
CONTACT_ID = "44444444-4444-4444-4444-444444444444"


class _Chain:
    def __init__(self, rows):
        self.rows = [dict(row) for row in rows]

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, field, value):
        self.rows = [row for row in self.rows if str(row.get(field)) == str(value)]
        return self

    def is_(self, field, value):
        if value == "null":
            self.rows = [row for row in self.rows if row.get(field) is None]
        return self

    def limit(self, _value):
        return self

    def execute(self):
        response = MagicMock()
        response.data = self.rows
        return response


def _configure_import(monkeypatch: pytest.MonkeyPatch, *, max_rows: int = 100) -> None:
    values = {
        "on_call_import_receipt_hmac_secret": "acceptance-secret-at-least-32-characters-long",
        "on_call_import_receipt_ttl_seconds": 1800,
        "on_call_import_max_rows": max_rows,
        "on_call_import_effective_insert_timeout_seconds": 30,
        "on_call_import_max_xlsx_uncompressed_bytes": 52_428_800,
        "on_call_import_preview_rate_limit": 10,
        "on_call_import_preview_rate_window_seconds": 60,
        "on_call_import_confirm_rate_limit": 5,
        "on_call_import_confirm_rate_window_seconds": 60,
        "on_call_import_retry_rate_limit": 5,
        "on_call_import_retry_rate_window_seconds": 60,
    }
    for field, value in values.items():
        monkeypatch.setattr(settings, field, value)


def _database(*, contacts=None, specialties=None, timezone="America/Sao_Paulo"):
    tables = {
        "hospitals": [{"id": HOSPITAL_ID, "timezone": timezone}],
        "on_call_specialties": specialties
        or [
            {
                "id": SPECIALTY_ID,
                "hospital_id": HOSPITAL_ID,
                "name": "Cardiologia",
                "is_active": True,
                "deleted_at": None,
            }
        ],
        "on_call_contacts": contacts
        or [
            {
                "id": CONTACT_ID,
                "hospital_id": HOSPITAL_ID,
                "specialty_id": SPECIALTY_ID,
                "full_name": "Dra. Ana",
                "phone": "+5511999998888",
                "is_active": True,
                "deleted_at": None,
            }
        ],
        "hospital_shifts": [],
    }
    database = MagicMock()
    database.table.side_effect = lambda name: _Chain(tables.get(name, []))
    return database


def _csv(rows: str, *, header: str | None = None, encoding="utf-8") -> bytes:
    header = header or "especialidade;contato;telefone;data;turno;inicio;fim;observacoes"
    return f"{header}\n{rows}".encode(encoding)


def _xlsx(*, sheets: dict[str, list[list[object]]]) -> bytes:
    workbook = Workbook()
    first_name, first_rows = next(iter(sheets.items()))
    worksheet = workbook.active
    worksheet.title = first_name
    for row in first_rows:
        worksheet.append(row)
    for name, rows in list(sheets.items())[1:]:
        worksheet = workbook.create_sheet(name)
        for row in rows:
            worksheet.append(row)
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def _service() -> OnCallImportService:
    return OnCallImportService(_database())


@pytest.mark.parametrize(
    ("encoding", "delimiter", "header"),
    [
        (
            "utf-8-sig",
            ";",
            " Observações ; Fim ; Início ; Turno ; Data ; Telefone ; Contato ; Especialidade ",
        ),
        (
            "cp1252",
            ",",
            "especialidade,contato,telefone,data,turno,início,fim,observações",
        ),
    ],
)
def test_csv_accepts_supported_encodings_delimiters_and_normalized_reordered_headers(
    monkeypatch: pytest.MonkeyPatch, encoding: str, delimiter: str, header: str
) -> None:
    _configure_import(monkeypatch)
    row = delimiter.join(
        ["Cardiologia", "Dra. Ana", "", "2026-10-01", "", "08:00", "16:00", "anotação"]
    )

    rows, detected_encoding, detected_delimiter = _service()._parse_csv(
        _csv(row, header=header, encoding=encoding)
    )

    assert (len(rows), detected_encoding, detected_delimiter) == (1, encoding, delimiter)


def test_xlsx_multiple_sheets_requires_selection_and_uses_explicit_sheet(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)
    headers = ["especialidade", "contato", "telefone", "data", "turno", "inicio", "fim", "observacoes"]
    content = _xlsx(
        sheets={
            "Vazia": [headers],
            "Escala": [headers, ["Cardiologia", "Dra. Ana", "", "2026-10-01", "", "08:00", "16:00", ""]],
        }
    )

    selection = _service().preview(
        content=content,
        filename="escala.xlsx",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )
    preview = _service().preview(
        content=content,
        filename="escala.xlsx",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        sheet_name="Escala",
    )

    assert selection.sheet_names == ["Vazia", "Escala"]
    assert preview.valid_rows == 1


@pytest.mark.parametrize(
    "rows, expected_code",
    [
        ("Cardiologia;Dra. Ana;;31/02/2026;;08:00;16:00;\n", "INVALID_DATE"),
        ("Cardiologia;Dra. Ana;;2026-10-01;;25:00;16:00;\n", "INVALID_TIME"),
        ("Cardiologia;Dra. Ana;;2026-10-01;;16:00;;\n", "INCOMPLETE_PERIOD"),
        ("Inexistente;Dra. Ana;;2026-10-01;;08:00;16:00;\n", "SPECIALTY_NOT_FOUND"),
        ("Cardiologia;Inexistente;;2026-10-01;;08:00;16:00;\n", "CONTACT_NOT_FOUND"),
    ],
)
def test_preview_keeps_complete_no_write_contract_for_each_invalid_line(
    monkeypatch: pytest.MonkeyPatch, rows: str, expected_code: str
) -> None:
    _configure_import(monkeypatch)
    database = _database()

    preview = OnCallImportService(database).preview(
        content=_csv(rows),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    assert (
        preview.total_rows,
        preview.valid_rows,
        preview.error_rows,
        preview.line_errors[0].code,
    ) == (1, 0, 1, expected_code)
    assert all(call[0] != "insert" for call in database.method_calls)


def test_preview_accepts_overnight_period_ending_next_day(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_import(monkeypatch)

    preview = _service().preview(
        content=_csv("Cardiologia;Dra. Ana;;2026-10-01;;16:00;08:00;\n"),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    line = preview.valid_lines[0]
    assert (preview.error_rows, str(line.starts_at)[:16], str(line.ends_at)[:16]) == (
        0,
        "2026-10-01 16:00",
        "2026-10-02 08:00",
    )


def test_preview_rejects_empty_file_and_empty_data_rows_without_database_write(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)
    database = _database()

    with pytest.raises(HTTPException, match="não possui linhas de dados") as error:
        OnCallImportService(database).preview(
            content=_csv("\n\n"),
            filename="escala.csv",
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
        )

    assert error.value.status_code == 422
    database.table.assert_not_called()


def test_preview_rejects_ambiguous_contact_without_phone_and_resolves_it_with_phone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)
    contacts = [
        {
            "id": CONTACT_ID,
            "hospital_id": HOSPITAL_ID,
            "specialty_id": SPECIALTY_ID,
            "full_name": "Dra. Ana",
            "phone": "+5511999998888",
            "is_active": True,
            "deleted_at": None,
        },
        {
            "id": "55555555-5555-5555-5555-555555555555",
            "hospital_id": HOSPITAL_ID,
            "specialty_id": SPECIALTY_ID,
            "full_name": "Dra. Ana",
            "phone": "+5511988887777",
            "is_active": True,
            "deleted_at": None,
        },
    ]
    service = OnCallImportService(_database(contacts=contacts))

    missing_phone = service.preview(
        content=_csv("Cardiologia;Dra. Ana;;2026-10-01;;08:00;16:00;\n"),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )
    resolved = service.preview(
        content=_csv("Cardiologia;Dra. Ana;(11) 99999-8888;2026-10-01;;08:00;16:00;\n"),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    assert missing_phone.line_errors[0].code == "PHONE_REQUIRED"
    assert resolved.valid_rows == 1


def test_preview_rejects_dst_nonexistent_and_ambiguous_local_times(monkeypatch: pytest.MonkeyPatch) -> None:
    _configure_import(monkeypatch)
    service = OnCallImportService(_database(timezone="America/New_York"))

    nonexistent = service.preview(
        content=_csv("Cardiologia;Dra. Ana;;2026-03-08;;02:30;03:30;\n"),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )
    ambiguous = service.preview(
        content=_csv("Cardiologia;Dra. Ana;;2026-11-01;;01:30;03:30;\n"),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    assert {nonexistent.line_errors[0].code, ambiguous.line_errors[0].code} == {
        "INVALID_LOCAL_TIME"
    }


def test_parser_rejects_formula_and_compressed_xlsx_over_configured_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)
    formula = _xlsx(
        sheets={
            "Escala": [
                ["especialidade", "contato", "telefone", "data", "turno", "inicio", "fim", "observacoes"],
                ["Cardiologia", "=CONCAT(\"Dra.\",\" Ana\")", "", "2026-10-01", "", "08:00", "16:00", ""],
            ]
        }
    )
    with pytest.raises(HTTPException, match="contém fórmula"):
        _service()._parse_xlsx(formula, None)

    monkeypatch.setattr(settings, "on_call_import_max_xlsx_uncompressed_bytes", 1)
    with pytest.raises(HTTPException, match="descompactado") as error:
        _service()._parse_xlsx(formula, None)

    assert error.value.status_code == 422


def test_import_rejection_log_contains_only_error_type_and_hmac_correlation(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    _configure_import(monkeypatch)
    caplog.set_level(logging.INFO, logger="services.on_call_import_service")
    secret_text = "receipt-never-log-this"
    content = _csv(
        "Cardiologia;Nome Privado;+5511999999999;2026-10-01;;08:00;16:00;nonce-privado;valor",
        header="especialidade;contato;telefone;data;turno;inicio;fim;observacoes;segredo",
    )

    with pytest.raises(HTTPException):
        _service().preview(
            content=content,
            filename="arquivo-privado.csv",
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
        )

    record = next(record for record in caplog.records if record.message == "On-call import rejected")
    assert (record.error_type, len(record.import_correlation)) == ("HTTP_422", 16)
    assert all(
        value not in caplog.text
        for value in ("arquivo-privado.csv", "Nome Privado", "+5511999999999", "nonce-privado", secret_text)
    )
