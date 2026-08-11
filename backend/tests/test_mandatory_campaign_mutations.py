"""Unit coverage for atomic mandatory campaign mutation dispatch."""

from types import SimpleNamespace
from pathlib import Path
from typing import Any, cast
from uuid import UUID

import pytest
from fastapi import HTTPException
from supabase import Client

from services.mandatory_campaign_service import MandatoryCampaignService
from services.team_service import TeamService


CAMPAIGN_ID = UUID("22222222-2222-4222-8222-222222222222")
HOSPITAL_ID = "33333333-3333-4333-8333-333333333333"
ACTOR_ID = "44444444-4444-4444-8444-444444444444"


class _Rpc:
    def __init__(self, data: Any = None, error: Exception | None = None) -> None:
        self.data = data
        self.error = error

    def execute(self) -> SimpleNamespace:
        if self.error is not None:
            raise self.error
        return SimpleNamespace(data=self.data)


class _Database:
    def __init__(self, data: Any = None, error: Exception | None = None) -> None:
        self.data = data
        self.error = error
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def rpc(self, function_name: str, params: dict[str, Any]) -> _Rpc:
        self.calls.append((function_name, params))
        return _Rpc(self.data, self.error)


def _audit() -> dict[str, Any]:
    return {
        "event_type": "mandatory_campaign.test",
        "resource_type": "mandatory_track_campaign",
        "resource_id": str(CAMPAIGN_ID),
        "created_at": "2026-07-19T12:00:00",
        "signature": "signature",
    }


def test_scope_mutation_uses_atomic_rpc_and_idempotency_key() -> None:
    db = _Database({"replayed": False, "response": {"campaign_id": str(CAMPAIGN_ID)}})
    service = MandatoryCampaignService(db=cast(Client, db))

    result = service.replace_scope(
        campaign_id=CAMPAIGN_ID,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        team_ids=[UUID("55555555-5555-4555-8555-555555555555")],
        sector_ids=[],
        doctor_overrides=[{"doctor_id": ACTOR_ID, "action": "exclude"}],
        idempotency_key="scope-key",
        endpoint="manager/mandatory-campaigns/scope",
        audit=_audit(),
    )

    assert result["replayed"] is False
    function_name, params = db.calls[0]
    assert function_name == "replace_mandatory_campaign_scope"
    assert params["p_idempotency_key"] == "scope-key"
    assert params["p_doctor_overrides"] == [
        {"doctor_id": ACTOR_ID, "action": "exclude"}
    ]


def test_create_mutation_uses_atomic_rpc_and_audit_payload() -> None:
    db = _Database({"replayed": False, "response": {"campaign_id": str(CAMPAIGN_ID)}})
    service = MandatoryCampaignService(db=cast(Client, db))

    service.create_campaign_atomic(
        campaign_id=CAMPAIGN_ID,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        track_id=UUID("55555555-5555-4555-8555-555555555555"),
        idempotency_key="create-key",
        endpoint="manager/mandatory-campaigns:create",
        audit=_audit(),
    )

    function_name, params = db.calls[0]
    assert function_name == "create_mandatory_campaign"
    assert params["p_idempotency_key"] == "create-key"
    assert params["p_audit_event_type"] == "mandatory_campaign.test"


def test_activate_mutation_uses_atomic_rpc_and_due_date() -> None:
    db = _Database({"replayed": False, "response": {"campaign_id": str(CAMPAIGN_ID)}})
    service = MandatoryCampaignService(db=cast(Client, db))

    service.activate_campaign(
        campaign_id=CAMPAIGN_ID,
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        due_date="2026-07-20",
        idempotency_key="activate-key",
        endpoint="manager/mandatory-campaigns/activate",
        audit=_audit(),
    )

    function_name, params = db.calls[0]
    assert function_name == "activate_mandatory_campaign"
    assert params["p_due_date"] == "2026-07-20"
    assert params["p_idempotency_key"] == "activate-key"


@pytest.mark.parametrize(
    ("method_name", "function_name", "key"),
    [
        ("update_due_date", "update_mandatory_campaign_due_date", "due-date-key"),
        ("archive_campaign", "archive_mandatory_campaign", "archive-key"),
    ],
)
def test_remaining_mutations_use_dedicated_atomic_rpcs(
    method_name: str, function_name: str, key: str
) -> None:
    db = _Database({"replayed": False, "response": {"id": str(CAMPAIGN_ID)}})
    service = MandatoryCampaignService(db=cast(Client, db))
    common = {
        "campaign_id": CAMPAIGN_ID,
        "hospital_id": HOSPITAL_ID,
        "actor_id": ACTOR_ID,
        "idempotency_key": key,
        "endpoint": f"manager/mandatory-campaigns/{method_name}",
        "audit": _audit(),
    }
    if method_name == "update_due_date":
        common["due_date"] = "2026-07-20"

    getattr(service, method_name)(**common)

    assert db.calls[0][0] == function_name
    assert db.calls[0][1]["p_idempotency_key"] == key


def test_state_conflict_is_structured_and_stable() -> None:
    db = _Database(error=RuntimeError("campaign_scope_requires_draft"))
    service = MandatoryCampaignService(db=cast(Client, db))

    with pytest.raises(HTTPException) as raised:
        service.replace_scope(
            campaign_id=CAMPAIGN_ID,
            hospital_id=HOSPITAL_ID,
            actor_id=ACTOR_ID,
            team_ids=[],
            sector_ids=[],
            doctor_overrides=[],
            idempotency_key="scope-key",
            endpoint="manager/mandatory-campaigns/scope",
            audit=_audit(),
        )

    assert raised.value.status_code == 409
    assert raised.value.detail == {
        "code": "CAMPAIGN_SCOPE_REQUIRES_DRAFT",
        "message": "Only draft campaigns can change scope",
    }


def test_idempotency_in_progress_is_a_structured_conflict() -> None:
    with pytest.raises(HTTPException) as raised:
        MandatoryCampaignService._raise_mutation_error(
            RuntimeError("campaign_idempotency_in_progress")
        )

    assert raised.value.status_code == 409
    assert raised.value.detail == {
        "code": "CAMPAIGN_IDEMPOTENCY_IN_PROGRESS",
        "message": "Request with this Idempotency-Key is still processing",
    }


def test_mutation_migration_enforces_atomic_reservations_and_function_acl() -> None:
    migration = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "042_mandatory_campaign_mutations.sql"
    ).read_text(encoding="utf-8")
    normalized = " ".join(migration.split())

    assert (
        "ALTER TABLE public.idempotency_logs ALTER COLUMN response DROP NOT NULL"
        in normalized
    )
    assert (
        "ON CONFLICT (idempotency_key, endpoint) DO NOTHING RETURNING id INTO v_reservation_id"
        in normalized
    )
    assert "campaign_idempotency_in_progress" in migration
    assert "audit_immutable_update_trigger" in migration
    assert ".insert(" not in Path(__file__).resolve().parents[1].joinpath(
        "services", "mandatory_campaign_service.py"
    ).read_text(encoding="utf-8")

    for function_name in (
        "claim_mandatory_campaign_mutation",
        "assert_mandatory_campaign_manager",
        "append_mandatory_campaign_audit",
        "create_mandatory_campaign",
        "replace_mandatory_campaign_scope",
        "update_mandatory_campaign_due_date",
        "archive_mandatory_campaign",
    ):
        assert f"REVOKE EXECUTE ON FUNCTION public.{function_name}" in migration
    assert "FROM anon, authenticated" in normalized


def test_activation_and_reconciliation_migration_is_temporal_and_atomic() -> None:
    migration = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "043_mandatory_campaign_activation_reconciliation.sql"
    ).read_text(encoding="utf-8")
    normalized = " ".join(migration.split())

    assert (
        "CREATE TABLE IF NOT EXISTS public.mandatory_campaign_reconciliation_events"
        in migration
    )
    assert "CREATE OR REPLACE FUNCTION public.activate_mandatory_campaign" in migration
    assert (
        "CREATE OR REPLACE FUNCTION public.mutate_doctor_team_assignment" in migration
    )
    assert "campaign_activation_requires_scope" in migration
    assert "mandatory_campaign_assignment_created" in migration
    assert "mandatory_campaign_assignment_ended" in migration
    assert "ON CONFLICT (event_id) DO NOTHING" in normalized
    assert "ORDER BY c.activated_at, c.id" in normalized
    assert "mandatory_campaign_reconciliation_cursors" in migration
    assert "EXCLUDED.last_event_at, EXCLUDED.last_event_id" in normalized
    assert (
        "last_event_at, mandatory_campaign_reconciliation_cursors.last_event_id"
        in normalized
    )
    assert "ORDER BY e.event_at DESC, e.event_id DESC" in normalized
    assert "doctor_team_assignments" in migration
    assert "CREATE TRIGGER" not in migration


def test_override_and_due_date_migration_reconciles_active_scope_and_preserves_history() -> (
    None
):
    migration = (
        Path(__file__).resolve().parents[2]
        / "supabase"
        / "migrations"
        / "044_mandatory_campaign_overrides_and_due_dates.sql"
    ).read_text(encoding="utf-8")
    normalized = " ".join(migration.split())

    assert (
        "CREATE OR REPLACE FUNCTION public.replace_mandatory_campaign_scope("
        in migration
    )
    assert "v_campaign.status NOT IN ('draft', 'active')" in normalized
    assert "reconcile_mandatory_campaign_scope_change" in migration
    assert "mandatory_campaign_doctor_is_eligible" in normalized
    assert "v_entered_scope_at::DATE > v_campaign.original_due_date" in normalized
    assert "a.individual_due_date IS NULL" in normalized
    assert "a.exited_scope_at IS NULL" in normalized
    assert "lesson_completions" in migration
    assert "CREATE TRIGGER" not in migration


def test_team_assignment_mutation_is_dispatched_to_reconciliation_rpc() -> None:
    assignment = {"id": str(CAMPAIGN_ID), "doctor_id": ACTOR_ID}
    db = _Database({"assignment": assignment, "reconciliation": {"processed": True}})
    service = TeamService(db=cast(Client, db))

    result = service._mutate_assignment_rpc(
        operation="create",
        team_id=UUID("55555555-5555-4555-8555-555555555555"),
        assignment_id=None,
        doctor_id=UUID(ACTOR_ID),
        hospital_id=HOSPITAL_ID,
        actor_id=ACTOR_ID,
        role="member",
        is_primary=True,
    )

    assert result == assignment
    function_name, params = db.calls[0]
    assert function_name == "mutate_doctor_team_assignment"
    assert params["p_operation"] == "create"
    assert params["p_actor_id"] == ACTOR_ID
