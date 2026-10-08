"""Foundation contracts for the future on-call spreadsheet import routes."""

from datetime import datetime, timezone

import pytest
from pydantic import ValidationError

from core.config import Settings
from models.on_call import (
    OnCallImportConfirmationResponse,
    OnCallImportInterpretation,
    OnCallImportPreviewResponse,
    OnCallImportRecoveryCompletedResponse,
    OnCallImportRecoveryNotFoundResponse,
    OnCallImportSheetSelectionResponse,
)


def _settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "supabase_url": "https://test-project-abc123.supabase.co",
        "supabase_anon_key": "test-anon-key",
        "session_secret_key": "test-session-secret-key-at-least-48-characters-long-ok!",
        "frontend_url": "http://localhost:3000",
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)


def test_import_config_fails_closed_when_required_values_are_absent() -> None:
    settings = _settings()

    with pytest.raises(ValueError, match="ON_CALL_IMPORT_RECEIPT_HMAC_SECRET"):
        settings.require_on_call_import_config()


def test_import_config_requires_all_security_and_capacity_boundaries() -> None:
    settings = _settings(
        on_call_import_receipt_hmac_secret="import-receipt-secret-at-least-32-characters-long",
        on_call_import_receipt_ttl_seconds=1800,
        on_call_import_max_rows=5000,
        on_call_import_effective_insert_timeout_seconds=30,
        on_call_import_max_xlsx_uncompressed_bytes=52_428_800,
        on_call_import_preview_rate_limit=10,
        on_call_import_preview_rate_window_seconds=60,
        on_call_import_confirm_rate_limit=5,
        on_call_import_confirm_rate_window_seconds=60,
        on_call_import_retry_rate_limit=5,
        on_call_import_retry_rate_window_seconds=60,
    )

    assert settings.require_on_call_import_config() is None


def test_sheet_selection_contract_has_an_explicit_state_and_xlsx_type() -> None:
    response = OnCallImportSheetSelectionResponse.model_validate(
        {"sheet_names": ["Outubro", "Novembro"]}
    )

    assert response.model_dump() == {
        "status": "sheet_selection_required",
        "sheet_names": ["Outubro", "Novembro"],
        "file_type": "xlsx",
    }


def test_preview_contract_preserves_snake_case_and_reconciles_totals() -> None:
    starts_at = datetime(2026, 10, 1, 6, tzinfo=timezone.utc)
    ends_at = datetime(2026, 10, 1, 14, tzinfo=timezone.utc)
    preview = OnCallImportPreviewResponse.model_validate(
        {
            "file_type": "csv",
            "interpretation": {"sheet_name": None, "encoding": "utf-8", "delimiter": ";"},
            "total_rows": 2,
            "valid_rows": 1,
            "error_rows": 1,
            "valid_lines": [
                {
                    "source_line": 2,
                    "specialty": "Cardiologia",
                    "contact": "Dra. Silva",
                    "phone": "+5511999999999",
                    "date_short": "01/10/2026",
                    "date_long": "quinta-feira, 1 de outubro de 2026",
                    "shift": "Manhã",
                    "starts_at": starts_at,
                    "ends_at": ends_at,
                    "notes": None,
                }
            ],
            "line_errors": [
                {
                    "source_line": 3,
                    "field": "data",
                    "code": "INVALID_DATE",
                    "message": "Data inválida",
                    "received_value": "31/02/2026",
                }
            ],
            "error_groups": [
                {
                    "code": "INVALID_DATE",
                    "message": "Data inválida",
                    "source_lines": [3],
                    "received_values": ["31/02/2026"],
                }
            ],
            "missing_specialties": [],
            "missing_contacts": [],
            "preview_receipt": "signed-preview-receipt",
        }
    )

    payload = preview.model_dump()
    assert payload["status"] == "preview_ready"
    assert payload["valid_rows"] == 1
    assert "validRows" not in payload


def test_preview_contract_rejects_inconsistent_totals() -> None:
    with pytest.raises(ValidationError, match="Preview totals"):
        OnCallImportPreviewResponse.model_validate(
            {
                "file_type": "xlsx",
                "interpretation": {"sheet_name": "Escala"},
                "total_rows": 1,
                "valid_rows": 1,
                "error_rows": 1,
                "preview_receipt": "signed-preview-receipt",
            }
        )


def test_interpretation_rejects_mixed_xlsx_and_csv_metadata() -> None:
    with pytest.raises(ValidationError, match="XLSX interpretation"):
        OnCallImportInterpretation.model_validate(
            {"sheet_name": "Escala", "encoding": "utf-8", "delimiter": ";"}
        )


def test_recovery_contracts_make_completed_and_not_found_distinct() -> None:
    completed = OnCallImportRecoveryCompletedResponse.model_validate({"created_count": 3})
    not_found = OnCallImportRecoveryNotFoundResponse.model_validate(
        {"message": "Nenhuma operação de importação foi encontrada."}
    )

    assert completed.model_dump() == {
        "created_count": 3,
        "status": "completed",
        "code": "IMPORT_OPERATION_COMPLETED",
    }
    assert not_found.model_dump()["status"] == "not_found"
    assert OnCallImportConfirmationResponse.model_validate({"created_count": 1}).created_count == 1
