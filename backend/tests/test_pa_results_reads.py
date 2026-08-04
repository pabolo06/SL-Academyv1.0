"""Regression coverage for current PA entries and append-only history reads."""

from datetime import date
from uuid import UUID

import pytest
from fastapi import HTTPException

from models.pa_results import PAEntriesQuery, PAHistoryQuery
from services.pa_results_service import PAResultsService

from .test_pa_results_base import DatabaseStub

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000099"
SECTOR_ID = "20000000-0000-0000-0000-000000000001"
PLAN_ID = "30000000-0000-0000-0000-000000000001"
ENTRY_ID = "60000000-0000-0000-0000-000000000001"
VOID_ENTRY_ID = "60000000-0000-0000-0000-000000000002"
INITIAL_VERSION_ID = "70000000-0000-0000-0000-000000000001"
CURRENT_VERSION_ID = "70000000-0000-0000-0000-000000000002"
VOID_VERSION_ID = "70000000-0000-0000-0000-000000000003"
ACTOR_ID = "40000000-0000-0000-0000-000000000001"


def _version(
    version_id: str,
    entry_id: str,
    version_type: str,
    status: str,
    created_at: str,
    previous_version_id: str | None = None,
    pa_visits: int = 10,
    reason: str | None = None,
) -> dict[str, object]:
    return {
        "id": version_id,
        "hospital_id": HOSPITAL_ID,
        "entry_id": entry_id,
        "previous_version_id": previous_version_id,
        "version_type": version_type,
        "status": status,
        "pa_visits": pa_visits,
        "pa_originated_admissions": 4,
        "ward_originated_requests": 8,
        "ward_denials": 2,
        "icu_originated_requests": 6,
        "icu_as_ward_cases": 1,
        "reason": reason,
        "created_by": ACTOR_ID,
        "created_at": created_at,
    }


def _database() -> DatabaseStub:
    return DatabaseStub(
        {
            "hospital_sectors": [{"id": SECTOR_ID, "hospital_id": HOSPITAL_ID}],
            "pa_insurance_plans": [{"id": PLAN_ID, "hospital_id": HOSPITAL_ID}],
            "pa_operational_entries": [
                {
                    "id": ENTRY_ID,
                    "hospital_id": HOSPITAL_ID,
                    "sector_id": SECTOR_ID,
                    "competence_month": "2026-07-01",
                    "insurance_plan_id": PLAN_ID,
                    "current_version_id": CURRENT_VERSION_ID,
                },
                {
                    "id": VOID_ENTRY_ID,
                    "hospital_id": HOSPITAL_ID,
                    "sector_id": SECTOR_ID,
                    "competence_month": "2026-08-01",
                    "insurance_plan_id": PLAN_ID,
                    "current_version_id": None,
                },
            ],
            "pa_operational_entry_versions": [
                _version(
                    INITIAL_VERSION_ID,
                    ENTRY_ID,
                    "initial",
                    "active",
                    "2026-07-02T10:00:00+00:00",
                ),
                _version(
                    CURRENT_VERSION_ID,
                    ENTRY_ID,
                    "correction",
                    "active",
                    "2026-07-03T10:00:00+00:00",
                    previous_version_id=INITIAL_VERSION_ID,
                    pa_visits=12,
                    reason="Ajuste mensal",
                ),
                _version(
                    VOID_VERSION_ID,
                    VOID_ENTRY_ID,
                    "void",
                    "void",
                    "2026-08-03T10:00:00+00:00",
                    reason="Contexto anulado",
                ),
            ],
            "profiles": [
                {
                    "id": ACTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "full_name": "  Gestor\nOperacional\x00 ",
                }
            ],
        }
    )


def test_entries_show_current_versions_and_hide_void_by_default() -> None:
    result = PAResultsService(_database()).list_entries(HOSPITAL_ID, PAEntriesQuery())

    assert [item["entry_id"] for item in result["items"]] == [ENTRY_ID]
    assert result["items"][0]["current_version_id"] == CURRENT_VERSION_ID
    assert result["items"][0]["created_by_name"] == "GestorOperacional"


def test_entries_include_latest_void_context_and_keep_pointer_null() -> None:
    result = PAResultsService(_database()).list_entries(
        HOSPITAL_ID,
        PAEntriesQuery(include_void=True),
    )

    assert [item["entry_id"] for item in result["items"]] == [VOID_ENTRY_ID, ENTRY_ID]
    void_item = result["items"][0]
    assert void_item["status"] == "void"
    assert void_item["current_version_id"] is None
    assert void_item["version_type"] == "void"


def test_entries_apply_month_filters_and_signed_cursor() -> None:
    service = PAResultsService(_database())
    result = service.list_entries(
        HOSPITAL_ID,
        PAEntriesQuery(
            include_void=True,
            competence_from=date(2026, 8, 1),
            competence_to=date(2026, 8, 1),
            limit=1,
        ),
    )

    assert len(result["items"]) == 1
    assert result["next_cursor"] is None
    with pytest.raises(ValueError):
        PAEntriesQuery(competence_from=date(2026, 7, 2))


def test_history_returns_complete_chain_and_counter_differences() -> None:
    result = PAResultsService(_database()).list_history(
        HOSPITAL_ID,
        PAHistoryQuery(
            sector_id=UUID(SECTOR_ID),
            insurance_plan_id=UUID(PLAN_ID),
            competence_month=date(2026, 7, 1),
        ),
    )

    assert [item["version_id"] for item in result["items"]] == [
        CURRENT_VERSION_ID,
        INITIAL_VERSION_ID,
    ]
    assert result["items"][0]["changed_fields"] == [
        {"field": "pa_visits", "previous_value": 10, "new_value": 12}
    ]
    assert result["items"][0]["created_by"] == ACTOR_ID
    assert result["items"][0]["created_by_name"] == "GestorOperacional"
    assert "email" not in result["items"][0]
    assert "user_agent" not in result["items"][0]
    assert result["items"][1]["changed_fields"] == []


def test_history_rejects_context_from_another_hospital() -> None:
    database = _database()
    database.tables["hospital_sectors"] = [
        {"id": SECTOR_ID, "hospital_id": OTHER_HOSPITAL_ID}
    ]

    with pytest.raises(HTTPException) as exc_info:
        PAResultsService(database).list_history(
            HOSPITAL_ID,
            PAHistoryQuery(
                sector_id=UUID(SECTOR_ID),
                insurance_plan_id=UUID(PLAN_ID),
            ),
        )

    assert exc_info.value.status_code == 404
