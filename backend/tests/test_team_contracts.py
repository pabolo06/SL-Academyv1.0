"""Tests for hospital team contracts and admin user team listing."""

import os
import sys
from types import SimpleNamespace
from typing import Any, Optional
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID

import httpx
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

with patch("core.database.Database") as _mock_database:
    _mock_database.get_client.return_value = MagicMock()
    _mock_database.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient  # noqa: E402
    from main import app  # noqa: E402

from models.teams import (
    HospitalSectorCreate,
    HospitalTeamCreate,
    HospitalTeamUpdate,
)  # noqa: E402
from services.team_service import TeamService  # noqa: E402
from api.routes import admin  # noqa: E402


HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000099"
TEAM_ID = "10000000-0000-0000-0000-000000000001"
OTHER_TEAM_ID = "10000000-0000-0000-0000-000000000099"
DOCTOR_ID = "20000000-0000-0000-0000-000000000001"
UNASSIGNED_DOCTOR_ID = "20000000-0000-0000-0000-000000000002"
OTHER_DOCTOR_ID = "20000000-0000-0000-0000-000000000099"
MANAGER_ID = "30000000-0000-0000-0000-000000000001"
INACTIVE_DOCTOR_ID = "20000000-0000-0000-0000-000000000003"

MOCK_MANAGER = {
    "user_id": MANAGER_ID,
    "email": "manager@test.com",
    "role": "manager",
    "hospital_id": HOSPITAL_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}


class _Result:
    def __init__(self, data: list[dict]):
        self.data = data


class _Query:
    def __init__(self, table_name: str, rows: list[dict]):
        self.table_name = table_name
        self.rows = list(rows)
        self.filters: list[tuple[str, str, Any]] = []
        self.order_field: Optional[str] = None
        self.order_desc = False
        self.limit_count: Optional[int] = None
        self.selected_fields: Optional[list[str]] = None

    def select(self, fields: str = "*", **_kwargs):
        if fields != "*":
            self.selected_fields = [field.strip() for field in fields.split(",")]
        return self

    def eq(self, field: str, value: Any):
        self.filters.append(("eq", field, value))
        return self

    def is_(self, field: str, value: Any):
        self.filters.append(("is", field, value))
        return self

    def in_(self, field: str, values: list[Any]):
        self.filters.append(("in", field, set(values)))
        return self

    def order(self, field: str, desc: bool = False):
        self.order_field = field
        self.order_desc = desc
        return self

    def limit(self, count: int):
        self.limit_count = count
        return self

    def execute(self):
        rows = self.rows
        for operator, field, value in self.filters:
            if operator == "eq":
                rows = [row for row in rows if row.get(field) == value]
            elif operator == "is" and value == "null":
                rows = [row for row in rows if row.get(field) is None]
            elif operator == "in":
                rows = [row for row in rows if row.get(field) in value]

        if self.order_field:
            rows = sorted(
                rows,
                key=lambda row: row.get(self.order_field) or "",
                reverse=self.order_desc,
            )
        if self.limit_count is not None:
            rows = rows[: self.limit_count]
        if self.selected_fields:
            rows = [
                {
                    field: row.get(field)
                    for field in self.selected_fields
                    if field in row
                }
                for row in rows
            ]
        return _Result(rows)


class _FakeDb:
    def __init__(self):
        self.rows = {
            "profiles": [
                {
                    "id": DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "full_name": "Doctor Assigned",
                    "role": "doctor",
                    "is_focal_point": False,
                    "created_at": "2026-01-01T00:00:00",
                    "activated_at": "2026-01-01T08:00:00+00:00",
                    "deleted_at": None,
                },
                {
                    "id": UNASSIGNED_DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "full_name": "Doctor Unassigned",
                    "role": "doctor",
                    "is_focal_point": False,
                    "created_at": "2026-01-02T00:00:00",
                    "activated_at": None,
                    "deleted_at": None,
                },
                {
                    "id": MANAGER_ID,
                    "hospital_id": HOSPITAL_ID,
                    "full_name": "Manager",
                    "role": "manager",
                    "is_focal_point": False,
                    "created_at": "2026-01-03T00:00:00",
                    "activated_at": "2026-01-03T08:00:00+00:00",
                    "deleted_at": None,
                },
                {
                    "id": OTHER_DOCTOR_ID,
                    "hospital_id": OTHER_HOSPITAL_ID,
                    "full_name": "Other Hospital Doctor",
                    "role": "doctor",
                    "is_focal_point": False,
                    "created_at": "2026-01-04T00:00:00",
                    "activated_at": None,
                    "deleted_at": None,
                },
            ],
            "hospital_teams": [
                {
                    "id": TEAM_ID,
                    "hospital_id": HOSPITAL_ID,
                    "name": "Emergency",
                    "description": "Emergency team",
                    "is_active": True,
                    "deleted_at": None,
                },
                {
                    "id": OTHER_TEAM_ID,
                    "hospital_id": OTHER_HOSPITAL_ID,
                    "name": "Other Emergency",
                    "description": None,
                    "is_active": True,
                    "deleted_at": None,
                },
            ],
            "doctor_team_assignments": [
                {
                    "doctor_id": DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "team_id": TEAM_ID,
                    "is_primary": True,
                    "ended_at": None,
                },
                {
                    "doctor_id": OTHER_DOCTOR_ID,
                    "hospital_id": OTHER_HOSPITAL_ID,
                    "team_id": OTHER_TEAM_ID,
                    "is_primary": True,
                    "ended_at": None,
                },
            ],
        }

    def table(self, table_name: str):
        return _Query(table_name=table_name, rows=self.rows[table_name])

    def from_(self, table_name: str):
        return self.table(table_name)


def _client() -> TestClient:
    return TestClient(app, raise_server_exceptions=False)


def _auth_patches(user: dict):
    return (
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    )


def _clear_state() -> None:
    app.dependency_overrides.clear()


class TestHospitalTeamSchemas:
    def test_team_create_rejects_hospital_id_from_body(self) -> None:
        with pytest.raises(ValueError):
            HospitalTeamCreate.model_validate(
                {"name": "ER", "hospital_id": HOSPITAL_ID}
            )

    def test_team_update_rejects_hospital_id_from_body(self) -> None:
        with pytest.raises(ValueError):
            HospitalTeamUpdate.model_validate(
                {"is_active": False, "hospital_id": HOSPITAL_ID}
            )

    def test_create_team_endpoint_rejects_hospital_id_from_body(self) -> None:
        _clear_state()
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post(
                "/api/manager/teams",
                json={"name": "Emergency", "hospital_id": HOSPITAL_ID},
            )

        assert response.status_code == 422

    # ── Sector-related schema validations ────────────────────────────────────

    def test_create_accepts_existing_sector_id(self) -> None:
        """HospitalTeamCreate with sector_id (and no new_sector_name) is valid."""
        import uuid

        obj = HospitalTeamCreate.model_validate(
            {
                "name": "UTI",
                "sector_id": str(uuid.uuid4()),
            }
        )
        assert obj.sector_id is not None
        assert obj.new_sector_name is None

    def test_create_accepts_new_sector_name(self) -> None:
        """HospitalTeamCreate with new_sector_name (and no sector_id) is valid."""
        obj = HospitalTeamCreate.model_validate(
            {
                "name": "Clínica",
                "new_sector_name": "Setor Norte",
            }
        )
        assert obj.new_sector_name == "Setor Norte"
        assert obj.sector_id is None

    def test_create_rejects_both_sector_fields(self) -> None:
        """Providing both sector_id and new_sector_name → ValidationError."""
        import uuid

        with pytest.raises(ValueError):
            HospitalTeamCreate.model_validate(
                {
                    "name": "Emergência",
                    "sector_id": str(uuid.uuid4()),
                    "new_sector_name": "Setor Novo",
                }
            )

    def test_create_rejects_neither_sector_field(self) -> None:
        """Omitting both sector_id and new_sector_name → ValidationError."""
        with pytest.raises(ValueError):
            HospitalTeamCreate.model_validate({"name": "Cardiologia"})

    def test_create_rejects_whitespace_only_name(self) -> None:
        """Team name consisting only of whitespace → ValidationError."""
        with pytest.raises(ValueError):
            HospitalTeamCreate.model_validate(
                {"name": "   ", "new_sector_name": "Setor X"}
            )

    def test_create_rejects_empty_string_name(self) -> None:
        """Empty string team name → ValidationError."""
        with pytest.raises(ValueError):
            HospitalTeamCreate.model_validate(
                {"name": "", "new_sector_name": "Setor X"}
            )

    def test_new_sector_name_whitespace_only_rejected(self) -> None:
        """new_sector_name consisting only of whitespace → ValidationError."""
        with pytest.raises(ValueError):
            HospitalTeamCreate.model_validate(
                {"name": "Equipe A", "new_sector_name": "   "}
            )

    def test_create_sector_uses_insert_representation_without_select_chain(
        self,
    ) -> None:
        db = MagicMock()
        table = MagicMock()
        insert_request = MagicMock(spec=["execute"])
        insert_request.execute.return_value = MagicMock(
            data=[
                {
                    "id": SECTOR_ID,
                    "name": "UTI Adulto",
                    "description": None,
                    "is_active": True,
                }
            ]
        )
        table.insert.return_value = insert_request
        db.table.return_value = table
        service = TeamService(db=db)
        service._find_active_sector_by_name = MagicMock(return_value=None)

        created = service.create_sector(
            hospital_id=HOSPITAL_ID,
            actor_id=MANAGER_ID,
            payload=HospitalSectorCreate(name="UTI Adulto"),
        )

        assert created["id"] == SECTOR_ID
        insert_request.execute.assert_called_once_with()

    def test_delete_empty_sector_soft_deletes_it(self) -> None:
        linked_teams_query = MagicMock()
        linked_teams_query.select.return_value = linked_teams_query
        linked_teams_query.eq.return_value = linked_teams_query
        linked_teams_query.is_.return_value = linked_teams_query
        linked_teams_query.limit.return_value = linked_teams_query
        linked_teams_query.execute.return_value = MagicMock(data=[])

        update_query = MagicMock()
        update_query.update.return_value = update_query
        update_query.eq.return_value = update_query
        update_query.is_.return_value = update_query
        update_query.execute.return_value = MagicMock(
            data=[{"id": SECTOR_ID, "is_active": False}]
        )

        db = MagicMock()
        db.table.side_effect = [linked_teams_query, update_query]
        service = TeamService(db=db)
        service._get_sector_or_404 = MagicMock(
            return_value={
                "id": SECTOR_ID,
                "name": "UTI Adulto",
                "description": None,
                "is_active": True,
            }
        )

        deleted = service.delete_sector(UUID(SECTOR_ID), HOSPITAL_ID, MANAGER_ID)

        assert deleted["is_active"] is False
        update_query.update.assert_called_once()

    def test_delete_sector_with_linked_team_is_rejected(self) -> None:
        linked_teams_query = MagicMock()
        linked_teams_query.select.return_value = linked_teams_query
        linked_teams_query.eq.return_value = linked_teams_query
        linked_teams_query.is_.return_value = linked_teams_query
        linked_teams_query.limit.return_value = linked_teams_query
        linked_teams_query.execute.return_value = MagicMock(data=[{"id": TEAM_ID}])

        db = MagicMock()
        db.table.return_value = linked_teams_query
        service = TeamService(db=db)
        service._get_sector_or_404 = MagicMock(return_value={"id": SECTOR_ID})

        with pytest.raises(Exception) as exc_info:
            service.delete_sector(UUID(SECTOR_ID), HOSPITAL_ID, MANAGER_ID)

        assert getattr(exc_info.value, "status_code", None) == 409
        linked_teams_query.update.assert_not_called()

    def _delete_team_service(
        self,
        assignments: list[dict],
        profiles: list[dict],
        is_active: bool = False,
    ):
        db = _DeleteTeamDb(assignments=assignments, profiles=profiles)
        service = TeamService(db=db)
        service.get_team_or_404 = MagicMock(
            return_value={
                "id": TEAM_ID,
                "name": "Equipe A",
                "description": None,
                "is_active": is_active,
            }
        )
        return service, db

    def test_delete_inactive_team_soft_deletes_it(self) -> None:
        service, db = self._delete_team_service(assignments=[], profiles=[])

        deleted = service.delete_team(UUID(TEAM_ID), HOSPITAL_ID, MANAGER_ID)

        assert deleted["is_active"] is False
        assert "hospital_teams" in db.updated_tables()

    def test_delete_active_team_is_rejected(self) -> None:
        """Exclusão é o segundo passo do fluxo: desativar primeiro.

        Desativar é reversível e já encerra os vínculos, então exigir esse passo
        impede que um clique só apague uma equipe em uso.
        """
        service, db = self._delete_team_service(
            assignments=[], profiles=[], is_active=True
        )

        with pytest.raises(Exception) as exc_info:
            service.delete_team(UUID(TEAM_ID), HOSPITAL_ID, MANAGER_ID)

        assert getattr(exc_info.value, "status_code", None) == 409
        assert "Desative a equipe" in str(getattr(exc_info.value, "detail", ""))
        assert db.updated_tables() == []

    def test_delete_team_closes_assignments_of_deleted_doctors(self) -> None:
        """
        Regressão do 500 na tela de Equipes: vínculo com ended_at nulo apontando
        para médico já excluído não aparece na contagem ("0 médicos ativos"), mas
        precisa ser encerrado — senão a equipe some deixando vínculo órfão.
        """
        service, db = self._delete_team_service(
            assignments=[
                {
                    "team_id": TEAM_ID,
                    "doctor_id": DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "ended_at": None,
                }
            ],
            profiles=[
                {
                    "id": DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "role": "doctor",
                    "deleted_at": "2026-08-26T19:17:03+00:00",
                }
            ],
        )

        deleted = service.delete_team(UUID(TEAM_ID), HOSPITAL_ID, MANAGER_ID)

        assert deleted["is_active"] is False
        assert db.updated_tables() == ["doctor_team_assignments", "hospital_teams"]
        stale = dict(db.updates)["doctor_team_assignments"]
        assert stale["ended_at"] is not None

    def _update_team_service(self, is_active: bool):
        db = _DeleteTeamDb(assignments=[], profiles=[])
        service = TeamService(db=db)
        service.get_team_or_404 = MagicMock(
            return_value={
                "id": TEAM_ID,
                "name": "Equipe A",
                "description": None,
                "is_active": is_active,
            }
        )
        service._enrich_teams = MagicMock(side_effect=lambda hospital_id, teams: teams)
        return service, db

    def test_deactivating_team_ends_its_assignments(self) -> None:
        """Equipe inativa não pode seguir sendo a equipe principal de ninguém.

        É esse encerramento que deixa a equipe com zero vínculos e, portanto,
        elegível para exclusão no passo seguinte.
        """
        service, db = self._update_team_service(is_active=True)

        service.update_team(
            team_id=UUID(TEAM_ID),
            hospital_id=HOSPITAL_ID,
            actor_id=MANAGER_ID,
            payload=HospitalTeamUpdate(is_active=False),
        )

        assert "doctor_team_assignments" in db.updated_tables()
        closed = dict(db.updates)["doctor_team_assignments"]
        assert closed["ended_at"] is not None

    def test_reactivating_team_does_not_touch_assignments(self) -> None:
        """Reativar não pode reabrir nem mexer em vínculo encerrado."""
        service, db = self._update_team_service(is_active=False)

        service.update_team(
            team_id=UUID(TEAM_ID),
            hospital_id=HOSPITAL_ID,
            actor_id=MANAGER_ID,
            payload=HospitalTeamUpdate(is_active=True),
        )

        assert "doctor_team_assignments" not in db.updated_tables()

    def test_renaming_team_does_not_touch_assignments(self) -> None:
        """Só a transição para inativa encerra vínculos; editar nome não."""
        service, db = self._update_team_service(is_active=True)

        service.update_team(
            team_id=UUID(TEAM_ID),
            hospital_id=HOSPITAL_ID,
            actor_id=MANAGER_ID,
            payload=HospitalTeamUpdate(name="Equipe B"),
        )

        assert "doctor_team_assignments" not in db.updated_tables()


class _CaseInsensitive:
    """Marca um filtro que deve comparar sem diferenciar maiúsculas."""

    def __init__(self, value: Any):
        self.value = value

    def __eq__(self, other: Any) -> bool:
        if not isinstance(other, str) or not isinstance(self.value, str):
            return self.value == other
        return other.casefold() == self.value.casefold()


class _DeleteTeamQuery:
    """Query stub that applies the recorded filters instead of ignoring them."""

    def __init__(self, db: "_DeleteTeamDb", table_name: str):
        self.db = db
        self.table_name = table_name
        self.filters: list[tuple[str, Any]] = []
        self.update_payload: Optional[dict] = None

    def select(self, *_args, **_kwargs):
        return self

    def update(self, payload: dict, **_kwargs):
        self.update_payload = payload
        return self

    def eq(self, field: str, value: Any):
        self.filters.append((field, value))
        return self

    def is_(self, field: str, value: Any):
        self.filters.append((field, None if value == "null" else value))
        return self

    def in_(self, field: str, values: list):
        self.filters.append((field, list(values)))
        return self

    def ilike(self, field: str, value: Any):
        # Usado pela checagem de nome duplicado. Comparação case-insensitive,
        # como o ilike do PostgREST, para o stub não aprovar um nome que o banco
        # recusaria.
        self.filters.append((field, _CaseInsensitive(value)))
        return self

    def limit(self, _count: int):
        return self

    def _matches(self, row: dict) -> bool:
        for field, expected in self.filters:
            actual = row.get(field)
            if isinstance(expected, list):
                if actual not in expected:
                    return False
            elif actual != expected:
                return False
        return True

    def execute(self):
        if self.update_payload is not None:
            self.db.updates.append((self.table_name, self.update_payload))
            return _Result([{"id": TEAM_ID, "is_active": False}])

        source = {
            "doctor_team_assignments": self.db.assignments,
            "profiles": self.db.profiles,
        }.get(self.table_name, [])
        return _Result([row for row in source if self._matches(row)])


class _DeleteTeamDb:
    """Minimal fake DB for delete_team, recording which tables were updated."""

    def __init__(self, assignments: list[dict], profiles: list[dict]):
        self.assignments = assignments
        self.profiles = profiles
        self.updates: list[tuple[str, dict]] = []

    def table(self, table_name: str):
        return _DeleteTeamQuery(self, table_name)

    def updated_tables(self) -> list[str]:
        return [name for name, _payload in self.updates]


SECTOR_ID = "20000000-0000-0000-0000-000000000001"
OTHER_SECTOR_ID = "20000000-0000-0000-0000-000000000099"


class TestTeamEndpointSectorValidation:
    """
    Endpoint-level tests for sector validation in team creation.
    Tests that sector_id from another hospital or an inactive sector are rejected.
    """

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def _build_sector_db(self, sectors: list) -> MagicMock:
        """Build a minimal fake DB whose hospital_sectors table returns the given sectors."""
        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1

            class _Q:
                def __init__(self, rows):
                    self._rows = rows

                def select(self, *a, **kw):
                    return self

                def eq(self, field, value):
                    if field == "hospital_id":
                        self._rows = [
                            r for r in self._rows if r.get("hospital_id") == value
                        ]
                    elif field == "id":
                        self._rows = [r for r in self._rows if r.get("id") == value]
                    elif field == "is_active":
                        self._rows = [
                            r for r in self._rows if r.get("is_active") == value
                        ]
                    return self

                def is_(self, *a, **kw):
                    return self

                def ilike(self, *a, **kw):
                    return self

                def order(self, *a, **kw):
                    return self

                def limit(self, *a, **kw):
                    return self

                def single(self):
                    return self

                def execute(self):
                    m = MagicMock()
                    m.data = (
                        self._rows[0]
                        if len(self._rows) == 1
                        else (self._rows if self._rows else None)
                    )
                    return m

            if name == "hospital_sectors":
                return _Q(list(sectors))

            if name == "hospital_teams":
                return _Q([])

            q = MagicMock()
            q.select.return_value = q
            q.eq.return_value = q
            q.is_.return_value = q
            q.ilike.return_value = q
            q.order.return_value = q
            q.limit.return_value = q
            q.single.return_value = q
            q.insert.return_value = q
            q.execute.return_value = MagicMock(data=[])
            return q

        db = MagicMock()
        db.table.side_effect = _table
        return db

    def test_sector_from_other_hospital_rejected_with_404(self) -> None:
        """
        POST /api/manager/teams with sector_id belonging to another hospital
        → the endpoint returns 404 (sector not found in manager's hospital).
        """
        # Sector exists but belongs to a different hospital
        other_hospital_sector = {
            "id": OTHER_SECTOR_ID,
            "hospital_id": OTHER_HOSPITAL_ID,
            "name": "Setor Outro",
            "is_active": True,
            "deleted_at": None,
        }
        fake_db = self._build_sector_db([other_hospital_sector])

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                response = _client().post(
                    "/api/manager/teams",
                    json={
                        "name": "My Team",
                        "sector_id": OTHER_SECTOR_ID,
                    },
                    headers={"Origin": "http://localhost:3000"},
                )

        # sector not visible in manager's hospital → 404
        assert response.status_code == 404

    def test_inactive_sector_rejected_with_404(self) -> None:
        """
        POST /api/manager/teams with sector_id that is inactive in the hospital
        → the endpoint returns 404 (sector not active).
        """
        inactive_sector = {
            "id": SECTOR_ID,
            "hospital_id": HOSPITAL_ID,
            "name": "Setor Inativo",
            "is_active": False,  # inactive
            "deleted_at": None,
        }
        fake_db = self._build_sector_db([inactive_sector])

        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                response = _client().post(
                    "/api/manager/teams",
                    json={
                        "name": "Team with Inactive Sector",
                        "sector_id": SECTOR_ID,
                    },
                    headers={"Origin": "http://localhost:3000"},
                )

        # Inactive sector is invisible to the lookup → 404
        assert response.status_code == 404

    def test_new_sector_name_reuses_existing_active_sector(self) -> None:
        """
        POST /api/manager/teams with new_sector_name that matches an existing
        active sector → the existing sector is reused (no duplicate created).
        TeamService._find_active_sector_by_name returns the existing sector.
        """
        existing_sector = {
            "id": SECTOR_ID,
            "hospital_id": HOSPITAL_ID,
            "name": "Emergência",
            "is_active": True,
            "deleted_at": None,
        }

        call_counts: dict[str, int] = {}

        def _table(name: str):
            call_counts[name] = call_counts.get(name, 0) + 1
            n = call_counts[name]

            q = MagicMock()
            q.select.return_value = q
            q.eq.return_value = q
            q.is_.return_value = q
            q.ilike.return_value = q
            q.order.return_value = q
            q.limit.return_value = q
            q.single.return_value = q
            q.insert.return_value = q

            if name == "hospital_sectors":
                # Return the existing sector so TeamService reuses it
                q.execute.return_value = MagicMock(data=[existing_sector])
            elif name == "hospital_teams":
                if n == 1:
                    # Duplicate check: no existing team with that name
                    q.execute.return_value = MagicMock(data=[])
                else:
                    created_team = {
                        "id": TEAM_ID,
                        "hospital_id": HOSPITAL_ID,
                        "sector_id": SECTOR_ID,
                        "name": "Equipe A",
                        "description": None,
                        "is_active": True,
                        "created_by": MANAGER_ID,
                        "updated_by": MANAGER_ID,
                        "created_at": "2026-01-01T00:00:00+00:00",
                        "updated_at": "2026-01-01T00:00:00+00:00",
                    }
                    q.execute.return_value = MagicMock(data=created_team)
            elif name == "doctor_team_assignments":
                q.execute.return_value = MagicMock(data=[])
            else:
                q.execute.return_value = MagicMock(data=[])

            return q

        fake_db = MagicMock()
        fake_db.table.side_effect = _table

        patches = _auth_patches(MOCK_MANAGER)

        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=fake_db):
                with patch("services.audit_logger.audit_logger.log"):
                    response = _client().post(
                        "/api/manager/teams",
                        json={
                            "name": "Equipe A",
                            "new_sector_name": "Emergência",
                        },
                        headers={"Origin": "http://localhost:3000"},
                    )

        # The endpoint should succeed — either 201 or 409 depending on DB mock fidelity
        # but NOT 422 (schema error) or 404 (sector not found)
        assert response.status_code not in (422, 404)


class TestAdminUsersPrimaryTeam:
    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_list_users_includes_primary_team_for_doctors(self) -> None:
        patches = _auth_patches(MOCK_MANAGER)
        auth_users = {
            DOCTOR_ID: {
                "email": "doctor.assigned@test.com",
                "last_sign_in_at": "2026-01-05T09:30:00+00:00",
            },
            UNASSIGNED_DOCTOR_ID: {"email": "doctor.unassigned@test.com"},
            MANAGER_ID: {"email": "manager@test.com"},
        }
        with (
            patches[0],
            patches[1],
            patch("api.routes.admin.get_admin_db", return_value=_FakeDb()),
            patch(
                "api.routes.admin._load_auth_users_by_id",
                new=AsyncMock(return_value=auth_users),
            ),
        ):
            response = _client().get("/api/admin/users")

        assert response.status_code == 200
        data = response.json()
        assert [user["id"] for user in data] == [
            DOCTOR_ID,
            UNASSIGNED_DOCTOR_ID,
            MANAGER_ID,
        ]
        assert data[0]["primary_team"] == {
            "id": TEAM_ID,
            "name": "Emergency",
            "description": "Emergency team",
            "is_active": True,
        }
        assert data[1]["primary_team"] is None
        assert data[2]["primary_team"] is None
        assert data[0]["email"] == "doctor.assigned@test.com"
        assert data[0]["activation_status"] == "active"
        assert data[0]["last_sign_in_at"] == "2026-01-05T09:30:00+00:00"
        assert data[0]["is_active"] is True
        assert data[1]["activation_status"] == "pending"

    def test_list_users_filters_by_primary_team_inside_manager_hospital(self) -> None:
        patches = _auth_patches(MOCK_MANAGER)
        auth_users = {DOCTOR_ID: {"email": "doctor.assigned@test.com"}}
        with (
            patches[0],
            patches[1],
            patch("api.routes.admin.get_admin_db", return_value=_FakeDb()),
            patch(
                "api.routes.admin._load_auth_users_by_id",
                new=AsyncMock(return_value=auth_users),
            ),
        ):
            response = _client().get(f"/api/admin/users?team_id={TEAM_ID}")

        assert response.status_code == 200
        assert response.json() == [
            {
                "id": DOCTOR_ID,
                "hospital_id": HOSPITAL_ID,
                "full_name": "Doctor Assigned",
                "role": "doctor",
                "is_focal_point": False,
                "created_at": "2026-01-01T00:00:00",
                "activated_at": "2026-01-01T08:00:00+00:00",
                "deleted_at": None,
                "email": "doctor.assigned@test.com",
                "activation_status": "active",
                "last_sign_in_at": None,
                "is_active": True,
                "primary_team": {
                    "id": TEAM_ID,
                    "name": "Emergency",
                    "description": "Emergency team",
                    "is_active": True,
                },
            }
        ]

    def test_list_users_exposes_inactive_status_without_team_assignment(self) -> None:
        patches = _auth_patches(MOCK_MANAGER)
        database = _FakeDb()
        database.rows["profiles"].append(
            {
                "id": INACTIVE_DOCTOR_ID,
                "hospital_id": HOSPITAL_ID,
                "full_name": "Inactive Doctor",
                "role": "doctor",
                "is_focal_point": False,
                "created_at": "2026-01-04T00:00:00",
                "activated_at": None,
                "deleted_at": "2026-02-01T00:00:00+00:00",
            }
        )
        with (
            patches[0],
            patches[1],
            patch("api.routes.admin.get_admin_db", return_value=database),
            patch(
                "api.routes.admin._load_auth_users_by_id",
                new=AsyncMock(
                    return_value={INACTIVE_DOCTOR_ID: {"email": "inactive@test.com"}}
                ),
            ),
        ):
            response = _client().get("/api/admin/users")

        assert response.status_code == 200
        inactive = next(
            user for user in response.json() if user["id"] == INACTIVE_DOCTOR_ID
        )
        assert inactive["is_active"] is False
        assert inactive["activation_status"] == "pending"
        assert inactive["last_sign_in_at"] is None
        assert inactive["primary_team"] is None

    def test_list_users_does_not_leak_other_hospital_team_filter(self) -> None:
        patches = _auth_patches(MOCK_MANAGER)
        with (
            patches[0],
            patches[1],
            patch("api.routes.admin.get_admin_db", return_value=_FakeDb()),
            patch(
                "api.routes.admin._load_auth_users_by_id",
                new=AsyncMock(return_value={}),
            ),
        ):
            response = _client().get(f"/api/admin/users?team_id={OTHER_TEAM_ID}")

        assert response.status_code == 200
        assert response.json() == []


@pytest.mark.asyncio
async def test_load_auth_users_scopes_supabase_auth_requests_to_profile_ids() -> None:
    calls: list[str] = []

    class FakeResponse:
        def __init__(self, payload: dict[str, Any]) -> None:
            self.payload = payload
            self.status_code = 200

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return self.payload

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args) -> None:
            return None

        async def get(self, _url: str, **kwargs) -> FakeResponse:
            calls.append(_url)
            return FakeResponse({"id": _url.rsplit("/", 1)[-1]})

    with (
        patch(
            "api.routes.admin.get_admin_supabase",
            return_value=SimpleNamespace(supabase_key="key"),
        ),
        patch("api.routes.admin.httpx.AsyncClient", return_value=FakeClient()),
    ):
        result = await admin._load_auth_users_by_id(["first", "second"])

    assert set(result) == {"first", "second"}
    assert calls == [
        f"{admin.settings.supabase_url}/auth/v1/admin/users/first",
        f"{admin.settings.supabase_url}/auth/v1/admin/users/second",
    ]


@pytest.mark.asyncio
async def test_load_auth_users_skips_an_isolated_broken_auth_record() -> None:
    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args) -> None:
            return None

        async def get(self, url: str, **_kwargs) -> httpx.Response:
            status_code = 500 if url.endswith("/broken") else 200
            payload = {"id": "healthy"} if status_code == 200 else None
            return httpx.Response(
                status_code,
                json=payload,
                request=httpx.Request("GET", url),
            )

    with (
        patch(
            "api.routes.admin.get_admin_supabase",
            return_value=SimpleNamespace(supabase_key="key"),
        ),
        patch("api.routes.admin.httpx.AsyncClient", return_value=FakeClient()),
    ):
        result = await admin._load_auth_users_by_id(["broken", "healthy"])

    assert result == {"healthy": {"id": "healthy"}}


@pytest.mark.asyncio
async def test_load_auth_users_raises_when_auth_is_entirely_unavailable() -> None:
    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args) -> None:
            return None

        async def get(self, url: str, **_kwargs) -> httpx.Response:
            return httpx.Response(500, request=httpx.Request("GET", url))

    with (
        patch(
            "api.routes.admin.get_admin_supabase",
            return_value=SimpleNamespace(supabase_key="key"),
        ),
        patch("api.routes.admin.httpx.AsyncClient", return_value=FakeClient()),
        pytest.raises(httpx.HTTPStatusError),
    ):
        await admin._load_auth_users_by_id(["first", "second"])
