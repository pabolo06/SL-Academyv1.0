"""Recovery of an ambiguous (pending) spreadsheet import.

A pending reservation also covers an insert that committed while its response was
lost, and ``on_call_assignments`` has no uniqueness guard.  Recovery therefore must
never hand out a confirmable receipt when the rows are already written, and the
recovery receipt must not collide with the pending key (which kept returning 409).
"""

import os
import sys
from datetime import datetime
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.dirname(__file__))

from test_on_call_import_acceptance import (  # noqa: E402
    ACTOR_ID,
    CONTACT_ID,
    HOSPITAL_ID,
    SPECIALTY_ID,
    _Chain,
    _configure_import,
    _csv,
    _database,
)

from services.on_call_import_service import OnCallImportService  # noqa: E402

FILE = _csv(
    "Cardiologia;Dra. Ana;;2026-10-01;;08:00;12:00;\nCardiologia;Dra. Ana;;2026-10-02;;08:00;12:00;\n"
)


class _AssignmentsChain(_Chain):
    """Adds the range filters and pagination used by the existence check."""

    def gte(self, field, value):
        self.rows = [r for r in self.rows if _ts(r[field]) >= _ts(value)]
        return self

    def lte(self, field, value):
        self.rows = [r for r in self.rows if _ts(r[field]) <= _ts(value)]
        return self

    def order(self, *_args, **_kwargs):
        return self

    def range(self, start, end):
        stop = end + 1
        self.rows = self.rows[start:stop]
        return self


def _ts(value):
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def _service_with_assignments(assignments):
    database = _database()
    base = database.table.side_effect

    def table(name):
        if name == "on_call_assignments":
            return _AssignmentsChain(assignments)
        return base(name)

    database.table.side_effect = table
    return OnCallImportService(database)


def _preview(service):
    return service.preview(
        content=FILE, filename="escala.csv", hospital_id=HOSPITAL_ID, actor_id=ACTOR_ID
    )


def _written(preview, *, created_by=ACTOR_ID, deleted_at=None):
    return [
        {
            "hospital_id": HOSPITAL_ID,
            "specialty_id": SPECIALTY_ID,
            "contact_id": CONTACT_ID,
            # Postgres returns UTC; the preview carries the hospital offset.
            "starts_at": line.starts_at.astimezone(
                _ts("2026-01-01T00:00:00+00:00").tzinfo
            ).isoformat(),
            "ends_at": line.ends_at.astimezone(_ts("2026-01-01T00:00:00+00:00").tzinfo).isoformat(),
            "created_by": created_by,
            "deleted_at": deleted_at,
        }
        for line in preview.valid_lines
    ]


def test_previewing_the_same_file_again_keeps_the_operation_key(monkeypatch) -> None:
    _configure_import(monkeypatch)
    service = _service_with_assignments([])
    first, second = _preview(service), _preview(service)

    keys = {
        service.operation_key_for_receipt(
            content=FILE,
            filename="escala.csv",
            preview_receipt=p.preview_receipt,
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
        )
        for p in (first, second)
    }

    # Two previews of one file must never become two confirmable operations.
    assert len(keys) == 1


def test_recovery_receipt_gets_a_new_key_and_inspects_the_original(monkeypatch) -> None:
    _configure_import(monkeypatch)
    service = _service_with_assignments([])
    original = _preview(service)
    original_key = service.operation_key_for_receipt(
        content=FILE,
        filename="escala.csv",
        preview_receipt=original.preview_receipt,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    reissued, inspected_key = service.reissue_preview_receipt(
        content=FILE,
        filename="escala.csv",
        preview_receipt=original.preview_receipt,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )
    recovery_key = service.operation_key_for_receipt(
        content=FILE,
        filename="escala.csv",
        preview_receipt=reissued.preview_receipt,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )

    assert inspected_key == original_key
    assert recovery_key != original_key


def test_confirming_a_recovery_receipt_uses_its_new_key(monkeypatch) -> None:
    _configure_import(monkeypatch)
    service = _service_with_assignments([])
    service.on_call_service.create_assignments_import = MagicMock(return_value=2)
    original = _preview(service)
    reissued, original_key = service.reissue_preview_receipt(
        content=FILE,
        filename="escala.csv",
        preview_receipt=original.preview_receipt,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
    )
    idempotency = MagicMock()
    idempotency.execute_import.return_value = {"created_count": 2}

    service.confirm(
        content=FILE,
        filename="escala.csv",
        preview_receipt=reissued.preview_receipt,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        idempotency_service=idempotency,
    )

    used_key = idempotency.execute_import.call_args.kwargs["idempotency_key"]
    assert used_key != original_key


def test_recovery_outcome_none_when_nothing_was_written(monkeypatch) -> None:
    _configure_import(monkeypatch)
    service = _service_with_assignments([])
    assert service.recovery_outcome(_preview(service), HOSPITAL_ID, ACTOR_ID) == ("none", 2)


def test_recovery_outcome_all_when_the_lost_insert_committed(monkeypatch) -> None:
    _configure_import(monkeypatch)
    preview = _preview(_service_with_assignments([]))
    service = _service_with_assignments(_written(preview))

    assert service.recovery_outcome(preview, HOSPITAL_ID, ACTOR_ID) == ("all", 2)


def test_recovery_outcome_partial_blocks_coincident_entries(monkeypatch) -> None:
    _configure_import(monkeypatch)
    preview = _preview(_service_with_assignments([]))
    service = _service_with_assignments(_written(preview)[:1])

    assert service.recovery_outcome(preview, HOSPITAL_ID, ACTOR_ID) == ("partial", 2)


def test_recovery_outcome_ignores_deleted_and_other_managers_rows(monkeypatch) -> None:
    _configure_import(monkeypatch)
    preview = _preview(_service_with_assignments([]))
    others = _written(preview, created_by="99999999-9999-9999-9999-999999999999")
    deleted = _written(preview, deleted_at="2026-10-03T00:00:00+00:00")
    service = _service_with_assignments(others + deleted)

    assert service.recovery_outcome(preview, HOSPITAL_ID, ACTOR_ID) == ("none", 2)


def test_tampered_recovery_claim_is_rejected(monkeypatch) -> None:
    _configure_import(monkeypatch)
    service = _service_with_assignments([])
    preview = _preview(service)
    claims = service._verify_receipt(
        preview_receipt=preview.preview_receipt, hospital_id=HOSPITAL_ID, actor_id=ACTOR_ID
    )
    claims["recovery"] = "yes"
    forged = (
        service._receipt_fernet()
        .encrypt(service._canonical_json(claims).encode("utf-8"))
        .decode("ascii")
    )

    with pytest.raises(HTTPException) as exc:
        service._verify_receipt(preview_receipt=forged, hospital_id=HOSPITAL_ID, actor_id=ACTOR_ID)
    assert exc.value.detail["code"] == "PREVIEW_DIVERGED"
