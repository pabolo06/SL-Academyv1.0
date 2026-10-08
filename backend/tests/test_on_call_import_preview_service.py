"""Unit tests for the stateless, tenant-scoped on-call import preview."""

import json
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from core.config import settings
from services.on_call_import_service import OnCallImportService

HOSPITAL_ID = "11111111-1111-1111-1111-111111111111"
ACTOR_ID = "22222222-2222-2222-2222-222222222222"
SPECIALTY_ID = "33333333-3333-3333-3333-333333333333"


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


def _database(contacts):
    tables = {
        "hospitals": [{"id": HOSPITAL_ID, "timezone": "America/Sao_Paulo"}],
        "on_call_specialties": [
            {
                "id": SPECIALTY_ID,
                "hospital_id": HOSPITAL_ID,
                "name": "Cardiologia",
                "is_active": True,
                "deleted_at": None,
            }
        ],
        "on_call_contacts": contacts,
        "hospital_shifts": [
            {
                "id": "55555555-5555-5555-5555-555555555555",
                "hospital_id": HOSPITAL_ID,
                "key": "morning",
                "label": "Manhã",
                "start_time": "06:00:00",
                "end_time": "14:00:00",
                "is_active": True,
                "deleted_at": None,
            }
        ],
    }
    database = MagicMock()
    database.table.side_effect = lambda name: _Chain(tables.get(name, []))
    return database


def _configure_import(monkeypatch):
    values = {
        "on_call_import_receipt_hmac_secret": "preview-secret-at-least-32-characters-long",
        "on_call_import_receipt_ttl_seconds": 1800,
        "on_call_import_max_rows": 100,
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


def _contact(identifier, phone):
    return {
        "id": identifier,
        "hospital_id": HOSPITAL_ID,
        "specialty_id": SPECIALTY_ID,
        "full_name": "Dra. Ana",
        "phone": phone,
        "is_active": True,
        "deleted_at": None,
    }


def test_preview_resolves_normalized_references_without_writing(monkeypatch):
    _configure_import(monkeypatch)
    database = _database([_contact("44444444-4444-4444-4444-444444444444", "+5511999998888")])
    service = OnCallImportService(database)

    preview = service.preview(
        content=(
            "especialidade;contato;telefone;data;turno;inicio;fim;observacoes\n"
            "CARDIOLOGÍA;dra. ana;;01/10/2026;morning;;;Cobertura\n"
        ).encode("utf-8"),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    assert preview.status == "preview_ready"
    assert preview.valid_rows == 1
    assert preview.error_rows == 0
    assert preview.valid_lines[0].starts_at.isoformat().endswith("-03:00")
    assert preview.preview_receipt.startswith("gAAAA")
    assert "Cardiologia" not in preview.preview_receipt
    assert HOSPITAL_ID not in preview.preview_receipt
    assert not database.method_calls or all(call[0] != "insert" for call in database.method_calls)


def test_preview_requires_phone_for_homonymous_contacts(monkeypatch):
    _configure_import(monkeypatch)
    database = _database(
        [
            _contact("44444444-4444-4444-4444-444444444444", "+5511999998888"),
            _contact("66666666-6666-6666-6666-666666666666", "+5511988887777"),
        ]
    )

    preview = OnCallImportService(database).preview(
        content=(
            "especialidade;contato;telefone;data;turno;inicio;fim;observacoes\n"
            "Cardiologia;Dra. Ana;;2026-10-01;Manhã;;;\n"
        ).encode("utf-8"),
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    assert preview.valid_rows == 0
    assert preview.error_rows == 1
    assert preview.line_errors[0].code == "PHONE_REQUIRED"
    assert preview.preview_receipt


def test_confirmation_revalidates_signed_bytes_and_uses_one_shared_insert(monkeypatch):
    _configure_import(monkeypatch)
    database = _database([_contact("44444444-4444-4444-4444-444444444444", "+5511999998888")])
    service = OnCallImportService(database)
    content = (
        "especialidade;contato;telefone;data;turno;inicio;fim;observacoes\n"
        "Cardiologia;Dra. Ana;;2026-10-01;Manhã;;;Cobertura\n"
    ).encode("utf-8")
    preview = service.preview(
        content=content,
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )
    idempotency = MagicMock()
    service.on_call_service.create_assignments_import = MagicMock(return_value=1)
    idempotency.execute_import.side_effect = lambda **kwargs: {
        "created_count": kwargs["handler"](),
    }

    result = service.confirm(
        content=content,
        filename="escala.csv",
        preview_receipt=preview.preview_receipt,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        idempotency_service=idempotency,
    )

    assert result.created_count == 1
    idempotency.execute_import.assert_called_once()
    service.on_call_service.create_assignments_import.assert_called_once()


def test_confirmation_rejects_changed_bytes_before_reserving(monkeypatch):
    _configure_import(monkeypatch)
    database = _database([_contact("44444444-4444-4444-4444-444444444444", "+5511999998888")])
    service = OnCallImportService(database)
    content = (
        "especialidade;contato;telefone;data;turno;inicio;fim;observacoes\n"
        "Cardiologia;Dra. Ana;;2026-10-01;Manhã;;;Cobertura\n"
    ).encode("utf-8")
    preview = service.preview(
        content=content,
        filename="escala.csv",
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    with pytest.raises(HTTPException) as error:
        service.confirm(
            content=content + b"\n",
            filename="escala.csv",
            preview_receipt=preview.preview_receipt,
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            idempotency_service=MagicMock(),
        )

    assert error.value.status_code == 409
    assert error.value.detail["code"] == "PREVIEW_DIVERGED"


def test_expired_receipt_returns_the_stable_gone_code(monkeypatch):
    _configure_import(monkeypatch)
    service = OnCallImportService(_database([]))
    payload = {
        "actor_id": ACTOR_ID,
        "content_sha256": "a" * 64,
        "exp": 60,
        "file_type": "csv",
        "hospital_id": HOSPITAL_ID,
        "iat": 0,
        "interpretation": {"sheet_name": None, "encoding": "utf-8", "delimiter": ";"},
        "nonce": "receipt-nonce",
        "result": {"error_rows": 0, "sha256": "b" * 64, "total_rows": 1, "valid_rows": 1},
        "ttl": 60,
        "v": 1,
    }
    receipt = (
        OnCallImportService._receipt_fernet()
        .encrypt(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8"))
        .decode("ascii")
    )

    with pytest.raises(HTTPException) as error:
        service.operation_key_for_receipt(
            content=b"x",
            filename="escala.csv",
            preview_receipt=receipt,
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
        )

    assert error.value.status_code == 410
    assert error.value.detail["code"] == "PREVIEW_RECEIPT_EXPIRED"
