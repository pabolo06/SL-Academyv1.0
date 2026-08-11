"""Tests for manager-facing mandatory campaign aggregates."""

from types import SimpleNamespace
from typing import cast
from uuid import UUID

from supabase import Client

from models.mandatory_campaigns import MandatoryCampaignResponse
from services.mandatory_campaign_service import MandatoryCampaignService


CAMPAIGN_ID = UUID("22222222-2222-4222-8222-222222222222")
HOSPITAL_ID = "33333333-3333-4333-8333-333333333333"


class _RpcQuery:
    def __init__(self, payload: list[dict[str, int]]) -> None:
        self.payload = payload

    def execute(self) -> SimpleNamespace:
        return SimpleNamespace(data=self.payload)


class _AggregateOnlyDatabase:
    def __init__(self) -> None:
        self.rpc_calls: list[tuple[str, dict[str, str]]] = []
        self.table_calls: list[str] = []

    def rpc(self, function_name: str, params: dict[str, str]) -> _RpcQuery:
        self.rpc_calls.append((function_name, params))
        return _RpcQuery(
            [
                {
                    "current_count": 4,
                    "completed_count": 2,
                    "pending_count": 2,
                    "exited_count": 1,
                }
            ]
        )

    def table(self, table_name: str) -> None:
        self.table_calls.append(table_name)


class _CampaignDetailService(MandatoryCampaignService):
    def _get_campaign_or_404(self, campaign_id: UUID, hospital_id: str) -> dict:
        return {
            "id": str(campaign_id),
            "hospital_id": hospital_id,
            "track_id": "55555555-5555-4555-8555-555555555555",
            "status": "draft",
            "original_due_date": None,
            "current_due_date": None,
            "activated_at": None,
            "activated_by": None,
            "archived_at": None,
            "created_by": None,
            "created_at": "2026-07-20T12:00:00Z",
            "updated_at": "2026-07-20T12:00:00Z",
        }

    def _load_track_titles(
        self, hospital_id: str, track_ids: set[str]
    ) -> dict[str, str]:
        return {"55555555-5555-4555-8555-555555555555": "Seguranca"}

    def _load_team_scopes(self, campaign_id: UUID, hospital_id: str) -> list[dict]:
        return []

    def _load_sector_scopes(self, campaign_id: UUID, hospital_id: str) -> list[dict]:
        return []

    def _load_overrides(self, campaign_id: UUID, hospital_id: str) -> list[dict]:
        return []

    def _load_assignment_summary(
        self, campaign: dict, hospital_id: str
    ) -> dict[str, int]:
        return {
            "current_count": 0,
            "completed_count": 0,
            "pending_count": 0,
            "exited_count": 0,
        }


def test_assignment_summary_uses_aggregate_rpc_without_loading_assignments() -> None:
    db = _AggregateOnlyDatabase()
    service = MandatoryCampaignService(db=cast(Client, db))

    summary = service._load_assignment_summary(
        campaign={"id": str(CAMPAIGN_ID)},
        hospital_id=HOSPITAL_ID,
    )

    assert summary == {
        "current_count": 4,
        "completed_count": 2,
        "pending_count": 2,
        "exited_count": 1,
    }
    assert db.rpc_calls == [
        (
            "get_mandatory_campaign_assignment_summary",
            {"p_campaign_id": str(CAMPAIGN_ID), "p_hospital_id": HOSPITAL_ID},
        )
    ]
    assert db.table_calls == []


def test_campaign_detail_satisfies_due_date_mutation_response_contract() -> None:
    service = _CampaignDetailService(db=cast(Client, object()))

    detail = service.get_campaign_detail(CAMPAIGN_ID, HOSPITAL_ID)
    response = MandatoryCampaignResponse.model_validate(detail)

    assert response.hospital_id == UUID(HOSPITAL_ID)
