"""Focused contract tests for the managerial PA context API foundation."""

from __future__ import annotations

import inspect
from types import SimpleNamespace
from typing import get_type_hints
from unittest.mock import patch
from uuid import UUID

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from models.pa_results import (
    PAContextListQuery,
    PAInsurancePlanCreate,
    PAInsurancePlanStatusUpdate,
)
from services.pa_results_service import (
    PAAuditContext,
    PACursorError,
    PAResultsService,
)
from api.routes.pa_results import get_pa_analysis

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
CAMPAIGN_ID = "10000000-0000-0000-0000-000000000001"
SECTOR_ID = "20000000-0000-0000-0000-000000000001"
PLAN_ID = "30000000-0000-0000-0000-000000000001"


class QueryStub:
    """Small chainable Supabase query double for service contract tests."""

    def __init__(self, rows: list[dict]) -> None:
        self.rows = rows

    def select(self, *_args: object, **_kwargs: object) -> "QueryStub":
        return self

    def eq(self, field: str, value: object) -> "QueryStub":
        self.rows = [
            row for row in self.rows if field not in row or row.get(field) == value
        ]
        return self

    def in_(self, field: str, values: list[object]) -> "QueryStub":
        self.rows = [
            row for row in self.rows if field not in row or row.get(field) in values
        ]
        return self

    def is_(self, field: str, value: object) -> "QueryStub":
        if value == "null":
            self.rows = [
                row for row in self.rows if field not in row or row.get(field) is None
            ]
        return self

    def order(self, *_args: object, **_kwargs: object) -> "QueryStub":
        return self

    def limit(self, *_args: object, **_kwargs: object) -> "QueryStub":
        return self

    def execute(self) -> SimpleNamespace:
        return SimpleNamespace(data=list(self.rows))


class DatabaseStub:
    """Table and RPC responses keyed by Supabase resource name."""

    def __init__(self, tables: dict[str, list[dict]], rpc_data: object = None) -> None:
        self.tables = tables
        self.rpc_data = rpc_data
        self.rpc_calls: list[tuple[str, dict]] = []

    def table(self, name: str) -> QueryStub:
        return QueryStub(self.tables.get(name, []))

    def rpc(self, name: str, params: dict) -> "DatabaseStub":
        self.rpc_calls.append((name, params))
        return self

    def execute(self) -> SimpleNamespace:
        return SimpleNamespace(data=self.rpc_data)


def test_request_models_trim_boundaries_and_forbid_tenant_injection() -> None:
    assert PAInsurancePlanCreate(display_name="  Unimed  ").display_name == "Unimed"

    with pytest.raises(ValidationError):
        PAInsurancePlanCreate.model_validate(
            {"display_name": "Unimed", "hospital_id": HOSPITAL_ID}
        )

    with pytest.raises(ValidationError):
        PAInsurancePlanStatusUpdate.model_validate({"is_active": True, "reason": "ok"})


def test_request_models_apply_text_limits_after_trim() -> None:
    display_name = PAInsurancePlanCreate(display_name=f"  {'A' * 120}  ")
    assert display_name.display_name == "A" * 120

    status_update = PAInsurancePlanStatusUpdate(
        is_active=False,
        reason=f"  {'R' * 500}  ",
    )
    assert status_update.reason == "R" * 500

    with pytest.raises(ValidationError):
        PAInsurancePlanCreate(display_name=f"  {'A' * 121}  ")

    with pytest.raises(ValidationError):
        PAInsurancePlanStatusUpdate(is_active=False, reason=f"  {'R' * 501}  ")


def test_context_query_uses_spec_limits() -> None:
    assert PAContextListQuery().limit == 50
    assert PAContextListQuery(limit=100).limit == 100
    with pytest.raises(ValidationError):
        PAContextListQuery(limit=101)


def test_analysis_window_query_accepts_http_numeric_strings() -> None:
    window_days = inspect.signature(get_pa_analysis).parameters["window_days"]

    assert get_type_hints(get_pa_analysis)["window_days"] is int
    assert window_days.default.default == 90


def test_campaign_list_excludes_draft_and_archived_without_history() -> None:
    db = DatabaseStub(
        {
            "mandatory_track_campaigns": [
                {
                    "id": CAMPAIGN_ID,
                    "hospital_id": HOSPITAL_ID,
                    "track_id": "40000000-0000-0000-0000-000000000001",
                    "status": "draft",
                    "created_at": "2026-01-03T00:00:00+00:00",
                },
                {
                    "id": "10000000-0000-0000-0000-000000000002",
                    "hospital_id": HOSPITAL_ID,
                    "track_id": "40000000-0000-0000-0000-000000000002",
                    "status": "archived",
                    "created_at": "2026-01-02T00:00:00+00:00",
                },
            ],
            "pa_campaign_sector_t0": [],
            "pa_operational_entries": [],
            "tracks": [],
        }
    )

    result = PAResultsService(db).list_campaigns(HOSPITAL_ID, PAContextListQuery())

    assert result == {"items": [], "next_cursor": None}


def test_campaign_list_includes_archived_with_shared_history() -> None:
    db = DatabaseStub(
        {
            "mandatory_track_campaigns": [
                {
                    "id": CAMPAIGN_ID,
                    "hospital_id": HOSPITAL_ID,
                    "track_id": "40000000-0000-0000-0000-000000000001",
                    "status": "archived",
                    "created_at": "2026-01-02T00:00:00+00:00",
                }
            ],
            "pa_campaign_sector_t0": [],
            "pa_operational_entries": [{"id": PLAN_ID}],
            "tracks": [],
        }
    )

    result = PAResultsService(db).list_campaigns(
        HOSPITAL_ID,
        PAContextListQuery(include_inactive=True),
    )

    assert result["items"][0]["has_history"] is True
    assert result["items"][0]["is_active"] is False


def test_sector_sources_are_truthful_and_cross_tenant_scope_is_filtered() -> None:
    db = DatabaseStub(
        {
            "mandatory_track_campaigns": [
                {"id": CAMPAIGN_ID, "hospital_id": HOSPITAL_ID, "status": "active"}
            ],
            "pa_campaign_sector_t0": [{"sector_id": SECTOR_ID}],
            "pa_operational_entries": [{"sector_id": SECTOR_ID}],
            "mandatory_campaign_sector_scopes": [{"sector_id": SECTOR_ID}],
            "mandatory_campaign_team_scopes": [],
            "mandatory_campaign_doctor_overrides": [],
            "hospital_sectors": [
                {
                    "id": SECTOR_ID,
                    "name": "UTI",
                    "is_active": True,
                    "created_at": "2026-01-01T00:00:00+00:00",
                },
                {
                    "id": "20000000-0000-0000-0000-000000000099",
                    "hospital_id": "00000000-0000-0000-0000-000000000099",
                    "name": "Outro hospital",
                    "is_active": True,
                    "created_at": "2026-01-01T00:00:00+00:00",
                },
            ],
        }
    )

    result = PAResultsService(db).list_sectors(
        HOSPITAL_ID,
        UUID(CAMPAIGN_ID),
        PAContextListQuery(),
    )

    assert len(result["items"]) == 1
    assert result["items"][0]["selection_sources"] == [
        "effective_scope",
        "history",
        "t0",
    ]


def test_invalid_cursor_is_rejected_without_database_access() -> None:
    with pytest.raises(PACursorError):
        PAResultsService._decode_cursor("not-a-signed-cursor")


def test_cursor_is_opaque_signed_and_round_trips() -> None:
    cursor = PAResultsService._encode_cursor(
        "2026-01-01T00:00:00+00:00",
        CAMPAIGN_ID,
    )

    assert cursor != f"2026-01-01T00:00:00+00:00:{CAMPAIGN_ID}"
    assert PAResultsService._decode_cursor(cursor) == (
        "2026-01-01T00:00:00+00:00",
        CAMPAIGN_ID,
    )
    encoded, signature = cursor.rsplit(".", 1)
    tampered_signature = ("A" if signature[0] != "A" else "B") + signature[1:]
    with pytest.raises(PACursorError):
        PAResultsService._decode_cursor(f"{encoded}.{tampered_signature}")


def test_create_plan_calls_authenticated_rpc_and_records_minimal_audit() -> None:
    db = DatabaseStub(
        {},
        {
            "id": PLAN_ID,
            "display_name": "Unimed",
            "is_active": True,
            "created_at": "2026-01-01T00:00:00+00:00",
            "updated_at": "2026-01-01T00:00:00+00:00",
        },
    )
    service = PAResultsService(db)
    context = PAAuditContext("40000000-0000-0000-0000-000000000001", HOSPITAL_ID)

    with patch.object(service, "_audit") as audit:
        result = service.create_insurance_plan(
            PAInsurancePlanCreate(display_name="Unimed"),
            context,
        )

    assert result["id"] == PLAN_ID
    assert db.rpc_calls == [("create_pa_insurance_plan", {"p_display_name": "Unimed"})]
    audit.assert_called_once()


def test_status_update_rejects_cross_tenant_plan_before_rpc() -> None:
    db = DatabaseStub({"pa_insurance_plans": []})
    service = PAResultsService(db)
    payload = PAInsurancePlanStatusUpdate(
        is_active=False,
        reason="Desativacao operacional",
    )
    context = PAAuditContext("40000000-0000-0000-0000-000000000001", HOSPITAL_ID)

    with pytest.raises(HTTPException) as exc_info:
        service.update_insurance_plan_status(UUID(PLAN_ID), payload, context)

    assert exc_info.value.status_code == 404
    assert db.rpc_calls == []
