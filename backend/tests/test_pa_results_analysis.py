"""Focused tests for the authoritative PA analysis contract and calculations."""

from datetime import date
from uuid import UUID

import pytest
from fastapi import HTTPException

from models.pa_results import AnalysisResponse
from services.pa_results_service import PAResultsService

from .test_pa_results_base import DatabaseStub

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
CAMPAIGN_ID = "10000000-0000-0000-0000-000000000001"
SECTOR_ID = "20000000-0000-0000-0000-000000000001"
PLAN_ID = "30000000-0000-0000-0000-000000000001"
T0_EFFECTIVE_AT = "2026-03-15T12:00:00+00:00"


def _context_tables(
    *,
    t0: bool = True,
    rpc_data: object = None,
    entries: list[dict] | None = None,
    versions: list[dict] | None = None,
) -> DatabaseStub:
    """Build a tenant-scoped database double for analysis tests."""
    return DatabaseStub(
        {
            "mandatory_track_campaigns": [
                {
                    "id": CAMPAIGN_ID,
                    "hospital_id": HOSPITAL_ID,
                    "track_id": "40000000-0000-0000-0000-000000000001",
                    "status": "active",
                }
            ],
            "hospital_sectors": [
                {"id": SECTOR_ID, "hospital_id": HOSPITAL_ID, "is_active": True}
            ],
            "pa_insurance_plans": [
                {"id": PLAN_ID, "hospital_id": HOSPITAL_ID, "is_active": True}
            ],
            "mandatory_campaign_sector_scopes": [
                {
                    "campaign_id": CAMPAIGN_ID,
                    "hospital_id": HOSPITAL_ID,
                    "sector_id": SECTOR_ID,
                }
            ],
            "mandatory_campaign_team_scopes": [],
            "mandatory_campaign_doctor_overrides": [],
            "doctor_team_assignments": [],
            "hospital_teams": [],
            "hospitals": [{"id": HOSPITAL_ID, "timezone": "UTC"}],
            "pa_campaign_sector_t0": (
                [
                    {
                        "hospital_id": HOSPITAL_ID,
                        "campaign_id": CAMPAIGN_ID,
                        "sector_id": SECTOR_ID,
                        "effective_at": T0_EFFECTIVE_AT,
                        "fixed_at": "2026-03-16T12:00:00+00:00",
                        "eligible_count": 10,
                        "completed_count": 7,
                        "adherence_percentage": "70.000000",
                    }
                ]
                if t0
                else []
            ),
            "pa_operational_entries": entries or [],
            "pa_operational_entry_versions": versions or [],
        },
        rpc_data=rpc_data,
    )


def _entry(month: str, version_id: str | None) -> dict:
    """Create one monthly operational context."""
    return {
        "id": f"60000000-0000-0000-0000-{month.replace('-', '')}000001",
        "hospital_id": HOSPITAL_ID,
        "sector_id": SECTOR_ID,
        "insurance_plan_id": PLAN_ID,
        "competence_month": f"{month}-01",
        "current_version_id": version_id,
    }


def _version(version_id: str, entry_id: str, counters: dict[str, int]) -> dict:
    """Create an active version with the six aggregate counters."""
    return {
        "id": version_id,
        "hospital_id": HOSPITAL_ID,
        "entry_id": entry_id,
        "status": "active",
        **counters,
    }


def test_analysis_calculates_weighted_rates_and_excludes_t0_month() -> None:
    feb_entry = _entry("2026-02", "70000000-0000-0000-0000-000000000001")
    apr_entry = _entry("2026-04", "70000000-0000-0000-0000-000000000002")
    database = _context_tables(
        entries=[feb_entry, apr_entry],
        versions=[
            _version(
                feb_entry["current_version_id"],
                feb_entry["id"],
                {
                    "pa_visits": 10,
                    "pa_originated_admissions": 5,
                    "ward_originated_requests": 10,
                    "ward_denials": 5,
                    "icu_originated_requests": 10,
                    "icu_as_ward_cases": 2,
                },
            ),
            _version(
                apr_entry["current_version_id"],
                apr_entry["id"],
                {
                    "pa_visits": 20,
                    "pa_originated_admissions": 1,
                    "ward_originated_requests": 20,
                    "ward_denials": 1,
                    "icu_originated_requests": 20,
                    "icu_as_ward_cases": 8,
                },
            ),
        ],
    )

    result = PAResultsService(database).analyze(
        HOSPITAL_ID, UUID(CAMPAIGN_ID), UUID(SECTOR_ID), UUID(PLAN_ID), 30
    )
    response = AnalysisResponse.model_validate(result)

    assert [item.competence_month for item in response.monthly] == [
        date(2026, 2, 1),
        date(2026, 3, 1),
        date(2026, 4, 1),
    ]
    assert response.monthly[1].availability == "excluded"
    assert response.comparison.state == "available"
    assert response.comparison.before.consolidated is not None
    assert response.comparison.after.consolidated is not None
    assert response.comparison.after.consolidated.rates.pa_conversion.percentage == 5.0
    assert response.comparison.percentage_point_differences is not None
    assert response.comparison.percentage_point_differences.pa_conversion == -45.0


def test_analysis_preserves_zero_and_distinguishes_void_from_missing() -> None:
    void_entry = _entry("2026-02", None)
    database = _context_tables(
        entries=[void_entry],
        versions=[],
    )
    result = PAResultsService(database).analyze(
        HOSPITAL_ID, UUID(CAMPAIGN_ID), UUID(SECTOR_ID), UUID(PLAN_ID), 30
    )

    february = next(
        item
        for item in result["monthly"]
        if item["competence_month"] == date(2026, 2, 1)
    )
    april = next(
        item
        for item in result["monthly"]
        if item["competence_month"] == date(2026, 4, 1)
    )
    assert february["availability"] == "void"
    assert february["pa_visits"] is None
    assert april["availability"] == "missing"
    assert result["void_competences"] == [date(2026, 2, 1)]
    assert result["pending_competences"] == [date(2026, 2, 1), date(2026, 4, 1)]


def test_pending_t0_reports_not_applicable_without_inventing_comparison() -> None:
    database = _context_tables(
        t0=False,
        rpc_data={
            "status": "pending",
            "eligible_count": 0,
            "completed_count": 0,
            "adherence_percentage": None,
        },
    )
    result = PAResultsService(database).analyze(
        HOSPITAL_ID, UUID(CAMPAIGN_ID), UUID(SECTOR_ID), UUID(PLAN_ID), 90
    )

    assert result["t0"]["pending_reason"] == "no_eligible_doctors"
    assert result["t0"]["adherence_state"] == "not_applicable"
    assert result["t0"]["adherence_percentage"] is None
    assert result["comparison"]["state"] == "t0_pending"
    assert result["comparison"]["absolute_differences"] is None


def test_analysis_rejects_context_outside_campaign_scope() -> None:
    database = _context_tables()
    database.tables["mandatory_campaign_sector_scopes"] = []

    with pytest.raises(HTTPException) as exc_info:
        PAResultsService(database).analyze(
            HOSPITAL_ID, UUID(CAMPAIGN_ID), UUID(SECTOR_ID), UUID(PLAN_ID), 30
        )

    assert exc_info.value.status_code == 404


def test_analysis_keeps_inactive_context_read_only_and_without_comparison() -> None:
    feb_entry = _entry("2026-02", "70000000-0000-0000-0000-000000000001")
    apr_entry = _entry("2026-04", "70000000-0000-0000-0000-000000000002")
    database = _context_tables(
        entries=[feb_entry, apr_entry],
        versions=[
            _version(
                feb_entry["current_version_id"],
                feb_entry["id"],
                {
                    "pa_visits": 10,
                    "pa_originated_admissions": 5,
                    "ward_originated_requests": 10,
                    "ward_denials": 5,
                    "icu_originated_requests": 10,
                    "icu_as_ward_cases": 2,
                },
            ),
            _version(
                apr_entry["current_version_id"],
                apr_entry["id"],
                {
                    "pa_visits": 20,
                    "pa_originated_admissions": 10,
                    "ward_originated_requests": 20,
                    "ward_denials": 10,
                    "icu_originated_requests": 20,
                    "icu_as_ward_cases": 8,
                },
            ),
        ],
    )
    database.tables["mandatory_track_campaigns"][0]["status"] = "archived"
    database.tables["hospital_sectors"][0]["is_active"] = False
    database.tables["pa_insurance_plans"][0]["is_active"] = False

    result = PAResultsService(database).analyze(
        HOSPITAL_ID, UUID(CAMPAIGN_ID), UUID(SECTOR_ID), UUID(PLAN_ID), 30
    )

    assert result["context"]["campaign_active"] is False
    assert result["context"]["sector_active"] is False
    assert result["context"]["insurance_plan_active"] is False
    assert result["comparison"]["state"] == "inactive_context"
    assert result["comparison"]["before"]["consolidated"] is None
    assert result["comparison"]["after"]["consolidated"] is None
    assert result["comparison"]["absolute_differences"] is None
    assert result["comparison"]["percentage_point_differences"] is None


def test_archived_context_can_use_its_immutable_t0_after_scope_deactivation() -> None:
    database = _context_tables()
    database.tables["mandatory_track_campaigns"][0]["status"] = "archived"
    database.tables["mandatory_campaign_sector_scopes"] = []
    database.tables["hospital_teams"] = [
        {
            "id": "50000000-0000-0000-0000-000000000001",
            "hospital_id": HOSPITAL_ID,
            "sector_id": SECTOR_ID,
            "is_active": False,
            "deleted_at": "2026-04-01T00:00:00+00:00",
        }
    ]

    result = PAResultsService(database).analyze(
        HOSPITAL_ID, UUID(CAMPAIGN_ID), UUID(SECTOR_ID), UUID(PLAN_ID), 30
    )

    assert result["t0"]["status"] == "fixed"
    assert result["comparison"]["state"] == "inactive_context"


def test_analysis_returns_null_rate_percentage_for_zero_denominators() -> None:
    feb_entry = _entry("2026-02", "70000000-0000-0000-0000-000000000001")
    apr_entry = _entry("2026-04", "70000000-0000-0000-0000-000000000002")
    zero_counters = {
        "pa_visits": 0,
        "pa_originated_admissions": 0,
        "ward_originated_requests": 0,
        "ward_denials": 0,
        "icu_originated_requests": 0,
        "icu_as_ward_cases": 0,
    }
    database = _context_tables(
        entries=[feb_entry, apr_entry],
        versions=[
            _version(feb_entry["current_version_id"], feb_entry["id"], zero_counters),
            _version(apr_entry["current_version_id"], apr_entry["id"], zero_counters),
        ],
    )

    result = PAResultsService(database).analyze(
        HOSPITAL_ID, UUID(CAMPAIGN_ID), UUID(SECTOR_ID), UUID(PLAN_ID), 30
    )

    before_rates = result["comparison"]["before"]["consolidated"]["rates"]
    after_rates = result["comparison"]["after"]["consolidated"]["rates"]
    assert result["comparison"]["state"] == "available"
    assert before_rates["pa_conversion"]["percentage"] is None
    assert after_rates["ward_denial"]["percentage"] is None
    assert result["comparison"]["percentage_point_differences"] == {
        "pa_conversion": None,
        "ward_denial": None,
        "icu_reclassification": None,
    }
