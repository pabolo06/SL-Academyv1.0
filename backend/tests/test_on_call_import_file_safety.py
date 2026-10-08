"""Safety contracts for CSV/XLSX ingestion before domain resolution."""

from io import BytesIO
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException
from openpyxl import Workbook, load_workbook

from core.config import settings
from services.on_call_import_service import OnCallImportService, create_on_call_import_template


def _configure_import(monkeypatch: pytest.MonkeyPatch) -> None:
    values = {
        "on_call_import_receipt_hmac_secret": "import-safety-secret-at-least-32-characters-long",
        "on_call_import_receipt_ttl_seconds": 1800,
        "on_call_import_max_rows": 5000,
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


def _service() -> OnCallImportService:
    return OnCallImportService(MagicMock())


def _csv(header: str, row: str = "a;b;c;2026-10-01;M;08:00;16:00;") -> bytes:
    return f"{header}\n{row}\n".encode("utf-8")


def _xlsx(*, data_rows: int = 1, formula: bool = False, second_sheet: bool = False) -> bytes:
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Escala"
    worksheet.append(
        ["especialidade", "contato", "telefone", "data", "turno", "inicio", "fim", "observacoes"]
    )
    for _ in range(data_rows):
        worksheet.append(["Cardio", "Dra. Ana", "", "2026-10-01", "Manhã", "08:00", "16:00", ""])
    if formula:
        worksheet["B2"] = '=CONCAT("Dra.", " Ana")'
    if second_sheet:
        workbook.create_sheet("Outra")
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_legacy_xls_is_rejected_with_actionable_conversion_guidance(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)

    with pytest.raises(HTTPException, match="Salve como .xlsx ou CSV") as error:
        _service().preview(
            content=b"not-an-xls", filename="escala.xls", hospital_id="hospital", actor_id="manager"
        )

    assert error.value.status_code == 422


def test_headers_must_be_exactly_the_eight_known_unique_columns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)
    header = "especialidade;contato;contato;data;turno;inicio;fim;inexistente;extra"

    with pytest.raises(HTTPException, match="ausentes.*duplicados.*desconhecidos.*extras") as error:
        _service().preview(
            content=_csv(header), filename="escala.csv", hospital_id="hospital", actor_id="manager"
        )

    assert error.value.status_code == 422


def test_csv_rejects_sheet_selection_and_keeps_multiline_record_start(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)
    content = _csv(
        "especialidade;contato;telefone;data;turno;inicio;fim;observacoes",
        'a;"Contato\nSobrenome";;2026-10-01;M;08:00;16:00;nota',
    )

    rows, encoding, delimiter = _service()._parse_csv(content)

    assert (encoding, delimiter) == ("utf-8", ";")
    assert rows[0][0] == 2
    with pytest.raises(HTTPException, match="sheet_name") as error:
        _service()._parse_rows(content=content, file_type="csv", requested_sheet_name="Escala")
    assert error.value.status_code == 400


def test_xlsx_formula_is_rejected_in_second_formula_preserving_pass(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)

    with pytest.raises(
        HTTPException,
        match=(
            "Linha 2, campo contato: a célula contém fórmula; "
            "salve a planilha com valores antes de importar"
        ),
    ) as error:
        _service()._parse_xlsx(_xlsx(formula=True), None)

    assert error.value.status_code == 422


def test_xlsx_formula_uses_the_normalized_header_field_when_columns_are_reordered(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Keep the formula error actionable when valid headers are reordered."""
    _configure_import(monkeypatch)
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.append(
        ["contato", "especialidade", "telefone", "data", "turno", "inicio", "fim", "observacoes"]
    )
    worksheet.append(
        ['=CONCAT("Dra.", " Ana")', "Cardio", "", "2026-10-01", "", "08:00", "16:00", ""]
    )
    output = BytesIO()
    workbook.save(output)

    with pytest.raises(HTTPException, match="Linha 2, campo contato") as error:
        _service()._parse_xlsx(output.getvalue(), None)

    assert error.value.status_code == 422


def test_xlsx_at_data_row_limit_excludes_required_header(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Accept an XLSX with 5,001 physical rows: one header and 5,000 data rows."""
    _configure_import(monkeypatch)
    service = _service()
    rows, interpretation = service._parse_xlsx(_xlsx(data_rows=5000), None)

    assert len(rows) == 5000
    monkeypatch.setattr(service, "_parse_rows", lambda **_kwargs: (rows, interpretation))
    monkeypatch.setattr(
        service,
        "_active_specialties",
        lambda _hospital_id: (_ for _ in ()).throw(RuntimeError("row limit accepted")),
    )

    with pytest.raises(RuntimeError, match="row limit accepted"):
        service._preview(
            content=b"PK\\x03\\x04",
            filename="escala.xlsx",
            hospital_id="hospital",
            actor_id="manager",
        )


def test_xlsx_rejects_the_first_data_row_beyond_the_configured_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Reject 5,001 data records while allowing the header outside the quota."""
    _configure_import(monkeypatch)

    with pytest.raises(HTTPException, match="excede o número máximo de linhas") as error:
        _service()._parse_xlsx(_xlsx(data_rows=5001), None)

    assert error.value.status_code == 422


def test_xlsx_with_multiple_sheets_requires_explicit_selection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)

    selection, interpretation = _service()._parse_xlsx(_xlsx(second_sheet=True), None)

    assert selection.sheet_names == ["Escala", "Outra"]
    assert interpretation.sheet_name is None


def test_xlsx_with_one_sheet_rejects_explicit_sheet_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_import(monkeypatch)

    with pytest.raises(HTTPException, match="múltiplas abas") as error:
        _service()._parse_xlsx(_xlsx(), "Escala")

    assert error.value.status_code == 400


def test_template_has_one_sheet_all_headers_comments_and_safe_example() -> None:
    workbook = load_workbook(BytesIO(create_on_call_import_template()), data_only=False)

    assert workbook.sheetnames == ["Sobreaviso"]
    worksheet = workbook.active
    assert [cell.value for cell in worksheet[1]] == [
        "especialidade",
        "contato",
        "telefone",
        "data",
        "turno",
        "inicio",
        "fim",
        "observacoes",
    ]
    assert all(cell.comment is not None for cell in worksheet[1])
    assert all(cell.quotePrefix for cell in worksheet[2])
