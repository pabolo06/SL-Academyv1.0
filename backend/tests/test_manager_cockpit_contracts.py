"""Contract tests for the hospital-scoped manager cockpit."""

import json
import os
import sys
from unittest.mock import MagicMock, patch
from uuid import NAMESPACE_URL, UUID, uuid5

import pytest
from fastapi import HTTPException

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "test-anon-key",
    "SUPABASE_SERVICE_KEY": "test-service-key",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

from models.manager import (  # noqa: E402
    ManagerCockpitAction,
    ManagerCockpitFilters,
    ManagerRiskCounters,
    ManagerRiskLevel,
    RiskEvidence,
    RiskFactor,
    RiskFactorType,
)
from services.educational_risk_service import EducationalRiskService  # noqa: E402


def _uuid(label: str) -> str:
    return str(uuid5(NAMESPACE_URL, label))


def _snapshot(teams: list[dict]) -> dict:
    return {"teams": teams, "partial_data": []}


def _risk(evidence_id: str | None = None) -> dict:
    evidences = []
    if evidence_id:
        evidences = [
            RiskEvidence(
                source="doubts",
                label="Critical doubt",
                reference_id=evidence_id,
            )
        ]
    factors = []
    if evidences:
        factors = [
            RiskFactor(
                type=RiskFactorType.DOUBT,
                label="Critical doubts",
                score=3,
                evidences=evidences,
            )
        ]
    return {
        "risk_level": ManagerRiskLevel.MEDIUM,
        "risk_factors": factors,
        "counters": ManagerRiskCounters(),
        "partial_data": [],
    }


def test_cockpit_limits_pages_and_returns_signed_cursor() -> None:
    teams = [
        {"id": _uuid(f"team-{index}"), "name": f"Team {index}"} for index in range(51)
    ]
    service = EducationalRiskService(db=MagicMock())
    service.build_snapshot = MagicMock(return_value=_snapshot(teams))
    service.build_team_risk = MagicMock(side_effect=lambda **_: _risk())

    with patch(
        "services.educational_risk_service.get_sync_redis_client", return_value=None
    ):
        first_page = service.get_cockpit(_uuid("hospital"), ManagerCockpitFilters())
        second_page = service.get_cockpit(
            _uuid("hospital"),
            ManagerCockpitFilters(),
            cursor=first_page["next_cursor"],
        )

    assert len(first_page["items"]) == 50
    assert first_page["next_cursor"]
    assert len(second_page["items"]) == 1
    assert second_page["next_cursor"] is None


def test_cockpit_rejects_cursor_reused_with_other_filters() -> None:
    teams = [
        {"id": _uuid(f"team-{index}"), "name": f"Team {index}"} for index in range(51)
    ]
    service = EducationalRiskService(db=MagicMock())
    service.build_snapshot = MagicMock(return_value=_snapshot(teams))
    service.build_team_risk = MagicMock(side_effect=lambda **_: _risk())

    with patch(
        "services.educational_risk_service.get_sync_redis_client", return_value=None
    ):
        cursor = service.get_cockpit(_uuid("hospital"), ManagerCockpitFilters())[
            "next_cursor"
        ]

    assert cursor
    with patch(
        "services.educational_risk_service.get_sync_redis_client", return_value=None
    ):
        with pytest.raises(HTTPException) as error:
            service.get_cockpit(
                _uuid("hospital"),
                ManagerCockpitFilters(team_id=_uuid("other-team")),
                cursor=cursor,
            )
    assert error.value.status_code == 400


def test_partial_source_failure_keeps_team_and_exposes_reason() -> None:
    team = {"id": _uuid("team"), "name": "Team"}
    service = EducationalRiskService(db=MagicMock())
    with (
        patch.object(service, "_load_teams", return_value=[team]),
        patch.object(service, "_load_doctors", side_effect=RuntimeError("unavailable")),
        patch.object(service, "_load_assignments", return_value=[]),
        patch.object(service, "_load_tracks", return_value=[]),
        patch.object(service, "_load_lessons", return_value=[]),
        patch.object(service, "_load_questions", return_value=[]),
        patch.object(service, "_load_doubts", return_value=[]),
        patch.object(service, "_load_attempts", return_value=[]),
        patch.object(service, "_load_interventions", return_value=[]),
        patch.object(service, "_load_schedule_slots", return_value=[]),
        patch(
            "services.educational_risk_service.get_sync_redis_client", return_value=None
        ),
    ):
        result = service.get_cockpit(_uuid("hospital"), ManagerCockpitFilters())

    item = result["items"][0]
    assert item["partial_data"] is True
    assert item["partial_data_reason"] == "doctors_unavailable"
    assert item["actions"]
    assert all(action["enabled"] is False for action in item["actions"])


def test_enabled_actions_reference_item_evidence() -> None:
    service = EducationalRiskService(db=MagicMock())
    evidence_id = _uuid("evidence")
    actions = service._build_actions("team", _risk(evidence_id)["risk_factors"])

    assert actions
    for action in actions:
        assert action.enabled is True
        assert action.evidence_ids == [UUID(evidence_id)]


def test_cockpit_actions_use_only_allowed_internal_destinations() -> None:
    service = EducationalRiskService(db=MagicMock())
    actions = service._build_actions("team", _risk(_uuid("evidence"))["risk_factors"])

    assert [action.href for action in actions] == [
        "/manager/teams/team",
        "/manager/interventions?team_id=team",
    ]

    with pytest.raises(ValueError, match="allowed internal href"):
        ManagerCockpitAction(
            type="external",
            label="External",
            href="https://example.com",
        )


def test_cockpit_cache_key_is_scoped_and_uses_sixty_second_ttl() -> None:
    team = {"id": _uuid("team"), "name": "Team"}
    service = EducationalRiskService(db=MagicMock())
    service.build_snapshot = MagicMock(return_value=_snapshot([team]))
    service.build_team_risk = MagicMock(side_effect=lambda **_: _risk())
    redis_client = MagicMock()
    redis_client.get.return_value = None

    with patch(
        "services.educational_risk_service.get_sync_redis_client",
        return_value=redis_client,
    ):
        first = service.get_cockpit(_uuid("hospital"), ManagerCockpitFilters())
        redis_client.get.return_value = json.dumps(first)
        second = service.get_cockpit(_uuid("hospital"), ManagerCockpitFilters())

    assert second == first
    assert service.build_snapshot.call_count == 1
    redis_client.setex.assert_called_once()
    assert redis_client.setex.call_args.args[1] == 60
