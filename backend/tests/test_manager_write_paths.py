"""Regression tests for managerial write paths (create/update/assign/remove).

These use an in-memory fake that mimics postgrest-py v2 semantics precisely:
`.insert()`/`.update()` return a builder that only supports `.execute()` (plus
filters for update) and DOES NOT expose `.select()`/`.single()`. This mirrors
`SyncQueryRequestBuilder`/`SyncFilterRequestBuilder` in the installed
supabase-py, so the broken `.insert(...).select(...).single()` chain that older
fakes silently accepted would fail here.
"""

import os
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

from models.educational_interventions import (  # noqa: E402
    EducationalInterventionCreate,
    EducationalInterventionUpdate,
    InterventionStatus,
)
from models.teams import HospitalTeamCreate, HospitalTeamUpdate  # noqa: E402
from services.educational_intervention_service import (  # noqa: E402
    EducationalInterventionService,
)
from services.team_service import TeamService  # noqa: E402

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000099"
TEAM_ID = "10000000-0000-0000-0000-000000000001"
DOCTOR_ID = "20000000-0000-0000-0000-000000000001"
MANAGER_ID = "30000000-0000-0000-0000-000000000001"


class _Response:
    def __init__(self, data: list[dict]):
        self.data = data


def _matches(row: dict, filters: list[tuple]) -> bool:
    for op, field, value in filters:
        if op == "eq" and row.get(field) != value:
            return False
        if op == "is" and value == "null" and row.get(field) is not None:
            return False
        if op == "in" and row.get(field) not in value:
            return False
        if op == "neq" and row.get(field) == value:
            return False
        if op == "ilike":
            cell = str(row.get(field) or "")
            if value.strip("%").lower() not in cell.lower():
                return False
        if op == "lt" and not (row.get(field) is not None and str(row.get(field)) < value):
            return False
    return True


class _SelectBuilder:
    """Read path — supports the full select chain including single()."""

    def __init__(self, store: dict, table: str):
        self.store = store
        self.table = table
        self.filters: list[tuple] = []
        self.limit_n: Optional[int] = None
        self._single = False

    def select(self, *_a, **_k):
        return self

    def eq(self, f, v):
        self.filters.append(("eq", f, v))
        return self

    def is_(self, f, v):
        self.filters.append(("is", f, v))
        return self

    def in_(self, f, v):
        self.filters.append(("in", f, set(v)))
        return self

    def neq(self, f, v):
        self.filters.append(("neq", f, v))
        return self

    def ilike(self, f, v):
        self.filters.append(("ilike", f, v))
        return self

    def lt(self, f, v):
        self.filters.append(("lt", f, v))
        return self

    def order(self, *_a, **_k):
        return self

    def limit(self, n):
        self.limit_n = n
        return self

    def single(self):
        self._single = True
        return self

    def execute(self):
        rows = [r for r in self.store[self.table] if _matches(r, self.filters)]
        if self.limit_n is not None:
            rows = rows[: self.limit_n]
        if self._single:
            return _Response(rows[0] if rows else None)
        return _Response(list(rows))


class _InsertBuilder:
    """Mimics postgrest SyncQueryRequestBuilder: ONLY .execute()."""

    def __init__(self, store: dict, table: str, payload: dict):
        self.store = store
        self.table = table
        self.payload = payload

    def execute(self):
        row = dict(self.payload)
        now = datetime.now(timezone.utc).isoformat()
        row.setdefault("id", str(uuid.uuid4()))
        row.setdefault("created_at", now)
        row.setdefault("updated_at", now)
        row.setdefault("deleted_at", None)
        row.setdefault("ended_at", None)
        self.store[self.table].append(row)
        return _Response([row])


class _UpdateBuilder:
    """Mimics postgrest SyncFilterRequestBuilder: filters + .execute(), NO select/single."""

    def __init__(self, store: dict, table: str, updates: dict):
        self.store = store
        self.table = table
        self.updates = updates
        self.filters: list[tuple] = []

    def eq(self, f, v):
        self.filters.append(("eq", f, v))
        return self

    def is_(self, f, v):
        self.filters.append(("is", f, v))
        return self

    def execute(self):
        changed = []
        for row in self.store[self.table]:
            if _matches(row, self.filters):
                row.update(self.updates)
                changed.append(row)
        return _Response(list(changed))


class _Table:
    def __init__(self, store: dict, table: str):
        self.store = store
        self.table = table

    def select(self, *_a, **_k):
        return _SelectBuilder(self.store, self.table)

    def insert(self, payload: dict):
        return _InsertBuilder(self.store, self.table, payload)

    def update(self, updates: dict):
        return _UpdateBuilder(self.store, self.table, updates)


class _FakeDb:
    def __init__(self, store: dict):
        self.store = store

    def table(self, name: str):
        self.store.setdefault(name, [])
        return _Table(self.store, name)


def _base_store() -> dict:
    return {
        "hospital_teams": [
            {
                "id": TEAM_ID,
                "hospital_id": HOSPITAL_ID,
                "name": "Emergency",
                "description": None,
                "is_active": True,
                "created_by": MANAGER_ID,
                "updated_by": MANAGER_ID,
                "created_at": "2026-01-01T00:00:00+00:00",
                "updated_at": "2026-01-01T00:00:00+00:00",
                "deleted_at": None,
            }
        ],
        "profiles": [
            {
                "id": DOCTOR_ID,
                "hospital_id": HOSPITAL_ID,
                "full_name": "Doctor One",
                "role": "doctor",
                "deleted_at": None,
            }
        ],
        "doctor_team_assignments": [],
        "educational_interventions": [],
        "tracks": [],
        "doubts": [],
    }


# --------------------------- Team write paths ---------------------------


def test_create_team_returns_row_without_select_chain():
    store = _base_store()
    svc = TeamService(db=_FakeDb(store))
    created = svc.create_team(
        hospital_id=HOSPITAL_ID,
        actor_id=MANAGER_ID,
        payload=HospitalTeamCreate(name="ICU Night"),
    )
    assert created["name"] == "ICU Night"
    assert created["hospital_id"] == HOSPITAL_ID
    assert created["is_active"] is True
    assert created["active_doctors_count"] == 0
    assert any(t["name"] == "ICU Night" for t in store["hospital_teams"])


def test_update_team_changes_name():
    store = _base_store()
    svc = TeamService(db=_FakeDb(store))
    updated = svc.update_team(
        team_id=TEAM_ID,
        hospital_id=HOSPITAL_ID,
        actor_id=MANAGER_ID,
        payload=HospitalTeamUpdate(name="Emergency Renamed"),
    )
    assert updated["name"] == "Emergency Renamed"
    assert store["hospital_teams"][0]["name"] == "Emergency Renamed"


def test_assign_and_remove_doctor_lifecycle():
    store = _base_store()
    svc = TeamService(db=_FakeDb(store))

    result = svc.assign_doctor(
        team_id=TEAM_ID,
        doctor_id=DOCTOR_ID,
        hospital_id=HOSPITAL_ID,
        actor_id=MANAGER_ID,
    )
    assignment = result["assignment"]
    assert assignment["doctor_id"] == DOCTOR_ID
    assert assignment["team_id"] == TEAM_ID
    assert assignment["ended_at"] is None
    assert result["created"] is True

    removed = svc.remove_doctor(
        team_id=TEAM_ID,
        doctor_id=DOCTOR_ID,
        hospital_id=HOSPITAL_ID,
    )
    assert removed["ended_at"] is not None


def test_assign_doctor_is_idempotent_for_same_team():
    store = _base_store()
    svc = TeamService(db=_FakeDb(store))
    svc.assign_doctor(TEAM_ID, DOCTOR_ID, HOSPITAL_ID, MANAGER_ID)
    second = svc.assign_doctor(TEAM_ID, DOCTOR_ID, HOSPITAL_ID, MANAGER_ID)
    assert second["created"] is False
    active = [a for a in store["doctor_team_assignments"] if a["ended_at"] is None]
    assert len(active) == 1


# ---------------------- Intervention write paths ----------------------


def test_create_intervention_returns_enriched_row():
    store = _base_store()
    svc = EducationalInterventionService(db=_FakeDb(store))
    created = svc.create_intervention(
        hospital_id=HOSPITAL_ID,
        actor_id=MANAGER_ID,
        payload=EducationalInterventionCreate(team_id=TEAM_ID, title="Reforço RCP"),
    )
    assert created["title"] == "Reforço RCP"
    assert created["status"] == InterventionStatus.OPEN.value
    assert created["is_overdue"] is False
    assert created["team_name"] == "Emergency"
    assert len(store["educational_interventions"]) == 1


def test_update_intervention_completes_with_result_note():
    store = _base_store()
    svc = EducationalInterventionService(db=_FakeDb(store))
    created = svc.create_intervention(
        hospital_id=HOSPITAL_ID,
        actor_id=MANAGER_ID,
        payload=EducationalInterventionCreate(team_id=TEAM_ID, title="Reforço"),
    )
    result = svc.update_intervention(
        intervention_id=uuid.UUID(created["id"]),
        hospital_id=HOSPITAL_ID,
        actor_id=MANAGER_ID,
        payload=EducationalInterventionUpdate(
            status=InterventionStatus.COMPLETED,
            result_note="Concluído com sucesso",
        ),
    )
    assert result["after"]["status"] == InterventionStatus.COMPLETED.value
    assert result["after"]["result_note"] == "Concluído com sucesso"


def test_overdue_is_derived_from_due_date():
    store = _base_store()
    svc = EducationalInterventionService(db=_FakeDb(store))
    past = (date.today() - timedelta(days=3)).isoformat()
    created = svc.create_intervention(
        hospital_id=HOSPITAL_ID,
        actor_id=MANAGER_ID,
        payload=EducationalInterventionCreate(team_id=TEAM_ID, title="Atrasada", due_date=past),
    )
    assert created["is_overdue"] is True
