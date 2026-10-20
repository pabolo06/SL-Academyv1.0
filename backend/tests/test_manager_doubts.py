"""Tests for managerial doubt contracts, derived SLA, recurrence and review."""

import os
import sys
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from unittest.mock import AsyncMock, MagicMock, patch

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

from core.database import get_db  # noqa: E402


HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000099"
MANAGER_ID = "30000000-0000-0000-0000-000000000001"
DOCTOR_ID = "20000000-0000-0000-0000-000000000001"
OTHER_DOCTOR_ID = "20000000-0000-0000-0000-000000000002"
TEAM_ID = "10000000-0000-0000-0000-000000000001"
LESSON_ID = "40000000-0000-0000-0000-000000000001"
OTHER_LESSON_ID = "40000000-0000-0000-0000-000000000002"
TRACK_ID = "50000000-0000-0000-0000-000000000001"
DOUBT_ID = "60000000-0000-0000-0000-000000000001"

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


def _resolve(row: dict, field: str) -> Any:
    current: Any = row
    for part in field.split("."):
        if not isinstance(current, dict):
            return None
        current = current.get(part)
    return current


class _Query:
    def __init__(self, db: "_FakeDb", table_name: str):
        self.db = db
        self.table_name = table_name
        self.filters: list[tuple[str, str, Any]] = []
        self.update_payload: Optional[dict] = None
        self.insert_payload: Optional[dict] = None
        self.limit_count: Optional[int] = None
        self.order_field: Optional[str] = None
        self.order_desc = False

    def select(self, *_args, **_kwargs):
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

    def update(self, payload: dict):
        self.update_payload = payload
        return self

    def insert(self, payload: dict):
        self.insert_payload = payload
        return self

    def execute(self):
        self.db.calls.append((self.table_name, list(self.filters), self.update_payload))
        if self.insert_payload is not None:
            self.db.inserts.append((self.table_name, self.insert_payload))
            return _Result([self.insert_payload])

        rows = [dict(row) for row in self.db.rows.get(self.table_name, [])]
        for operator, field, value in self.filters:
            if operator == "eq":
                rows = [row for row in rows if _resolve(row, field) == value]
            elif operator == "is" and value == "null":
                rows = [row for row in rows if _resolve(row, field) is None]
            elif operator == "in":
                rows = [row for row in rows if _resolve(row, field) in value]

        if self.update_payload is not None:
            rows = [{**row, **self.update_payload} for row in rows]
            self.db.updates.append((self.table_name, self.update_payload))
        if self.order_field:
            rows = sorted(
                rows,
                key=lambda row: _resolve(row, self.order_field) or "",
                reverse=self.order_desc,
            )
        if self.limit_count is not None:
            rows = rows[: self.limit_count]
        return _Result(rows)


class _FakeDb:
    def __init__(self):
        self.calls: list[tuple[str, list[tuple[str, str, Any]], Optional[dict]]] = []
        self.updates: list[tuple[str, dict]] = []
        self.inserts: list[tuple[str, dict]] = []
        self.rows = {
            "doubts": [
                {
                    "id": DOUBT_ID,
                    "profile_id": DOCTOR_ID,
                    "lesson_id": LESSON_ID,
                    "text": "How should this protocol be escalated?",
                    "image_url": None,
                    "status": "pending",
                    "answer": None,
                    "answered_by": None,
                    "answered_by_name": None,
                    "answered_at": None,
                    "ai_summary": "Protocol escalation",
                    "criticality": "Critica",
                    "criticality_source": "ai",
                    "criticality_reviewed_by": None,
                    "criticality_reviewed_at": None,
                    "theme": "Escalation",
                    "theme_reviewed_by": None,
                    "theme_reviewed_at": None,
                    "created_at": "2026-07-01T00:00:00+00:00",
                    "deleted_at": None,
                    "profiles": {"id": DOCTOR_ID, "full_name": "Doctor One"},
                    "lessons": {
                        "id": LESSON_ID,
                        "title": "Emergency Lesson",
                        "track_id": TRACK_ID,
                        "tracks": {
                            "id": TRACK_ID,
                            "title": "Emergency Track",
                            "hospital_id": HOSPITAL_ID,
                        },
                    },
                },
                {
                    "id": "60000000-0000-0000-0000-000000000002",
                    "profile_id": DOCTOR_ID,
                    "lesson_id": LESSON_ID,
                    "text": "I still need help with the same escalation flow.",
                    "image_url": None,
                    "status": "pending",
                    "answer": None,
                    "answered_by": None,
                    "answered_by_name": None,
                    "answered_at": None,
                    "ai_summary": None,
                    "criticality": None,
                    "criticality_source": None,
                    "criticality_reviewed_by": None,
                    "criticality_reviewed_at": None,
                    "theme": "Escalation",
                    "theme_reviewed_by": None,
                    "theme_reviewed_at": None,
                    "created_at": (
                        datetime.now(timezone.utc) - timedelta(hours=1)
                    ).isoformat(),
                    "deleted_at": None,
                    "profiles": {"id": DOCTOR_ID, "full_name": "Doctor One"},
                    "lessons": {
                        "id": LESSON_ID,
                        "title": "Emergency Lesson",
                        "track_id": TRACK_ID,
                        "tracks": {
                            "id": TRACK_ID,
                            "title": "Emergency Track",
                            "hospital_id": HOSPITAL_ID,
                        },
                    },
                },
                {
                    "id": "60000000-0000-0000-0000-000000000003",
                    "profile_id": OTHER_DOCTOR_ID,
                    "lesson_id": OTHER_LESSON_ID,
                    "text": "What is the discharge checklist?",
                    "image_url": None,
                    "status": "answered",
                    "answer": "Use the standard checklist.",
                    "answered_by": MANAGER_ID,
                    "answered_by_name": "Manager",
                    "answered_at": "2026-07-04T12:00:00+00:00",
                    "ai_summary": None,
                    "criticality": "Baixa",
                    "criticality_source": "manager",
                    "criticality_reviewed_by": MANAGER_ID,
                    "criticality_reviewed_at": "2026-07-04T12:00:00+00:00",
                    "theme": "Discharge",
                    "theme_reviewed_by": MANAGER_ID,
                    "theme_reviewed_at": "2026-07-04T12:00:00+00:00",
                    "created_at": "2026-07-04T10:00:00+00:00",
                    "deleted_at": None,
                    "profiles": {"id": OTHER_DOCTOR_ID, "full_name": "Doctor Two"},
                    "lessons": {
                        "id": OTHER_LESSON_ID,
                        "title": "Ward Lesson",
                        "track_id": TRACK_ID,
                        "tracks": {
                            "id": TRACK_ID,
                            "title": "Emergency Track",
                            "hospital_id": HOSPITAL_ID,
                        },
                    },
                },
                {
                    "id": "60000000-0000-0000-0000-000000000099",
                    "profile_id": OTHER_DOCTOR_ID,
                    "lesson_id": OTHER_LESSON_ID,
                    "text": "Other hospital doubt should not leak.",
                    "image_url": None,
                    "status": "pending",
                    "answer": None,
                    "answered_by": None,
                    "answered_by_name": None,
                    "answered_at": None,
                    "ai_summary": None,
                    "criticality": "Alta",
                    "criticality_source": "ai",
                    "criticality_reviewed_by": None,
                    "criticality_reviewed_at": None,
                    "theme": "Leak",
                    "theme_reviewed_by": None,
                    "theme_reviewed_at": None,
                    "created_at": "2026-07-04T00:00:00+00:00",
                    "deleted_at": None,
                    "profiles": {"id": OTHER_DOCTOR_ID, "full_name": "Other Doctor"},
                    "lessons": {
                        "id": OTHER_LESSON_ID,
                        "title": "Other Lesson",
                        "track_id": TRACK_ID,
                        "tracks": {
                            "id": TRACK_ID,
                            "title": "Other Track",
                            "hospital_id": OTHER_HOSPITAL_ID,
                        },
                    },
                },
            ],
            "doctor_team_assignments": [
                {
                    "doctor_id": DOCTOR_ID,
                    "hospital_id": HOSPITAL_ID,
                    "team_id": TEAM_ID,
                    "is_primary": True,
                    "ended_at": None,
                    "hospital_teams": {"id": TEAM_ID, "name": "Emergency Team"},
                }
            ],
            "audit_logs": [],
        }

    def table(self, table_name: str):
        return _Query(self, table_name)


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


class TestManagerialDoubtList:
    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_manager_list_returns_enriched_items_groups_and_derived_fields(
        self,
    ) -> None:
        db = _FakeDb()
        app.dependency_overrides[get_db] = lambda: db
        patches = _auth_patches(MOCK_MANAGER)

        with patches[0], patches[1]:
            response = _client().get("/api/doubts/manager")

        assert response.status_code == 200
        data = response.json()
        assert data["count"] == 3
        assert data["critical_count"] == 1
        assert data["sla_breached_count"] == 1
        assert {item["id"] for item in data["items"]} == {
            DOUBT_ID,
            "60000000-0000-0000-0000-000000000002",
            "60000000-0000-0000-0000-000000000003",
        }

        first = next(item for item in data["items"] if item["id"] == DOUBT_ID)
        assert first["doctor"] == {"id": DOCTOR_ID, "name": "Doctor One"}
        assert first["primary_team"] == {"id": TEAM_ID, "name": "Emergency Team"}
        assert first["lesson"] == {"id": LESSON_ID, "name": "Emergency Lesson"}
        assert first["track"] == {"id": TRACK_ID, "name": "Emergency Track"}
        assert first["sla_due_at"] == "2026-07-02T00:00:00Z"
        assert first["is_sla_breached"] is True
        assert first["is_recurring"] is True
        assert first["operational_status"] == "Recorrente"

        medium_default = next(
            item
            for item in data["items"]
            if item["id"] == "60000000-0000-0000-0000-000000000002"
        )
        assert medium_default["criticality"] is None
        expected_medium_sla = datetime.fromisoformat(
            db.rows["doubts"][1]["created_at"]
        ) + timedelta(hours=72)
        actual_medium_sla = datetime.fromisoformat(
            medium_default["sla_due_at"].replace("Z", "+00:00")
        )
        assert actual_medium_sla == expected_medium_sla

        assert data["groups"]["team"][0]["name"] == "Emergency Team"
        assert data["groups"]["team"][0]["count"] == 2
        assert data["groups"]["team"][0]["critical_count"] == 1
        assert data["groups"]["team"][0]["sla_breached_count"] == 1
        assert data["groups"]["theme"][0]["name"] == "Escalation"
        assert data["groups"]["theme"][0]["count"] == 2

        queried_tables = [call[0] for call in db.calls]
        assert queried_tables.count("doubts") == 1
        assert queried_tables.count("doctor_team_assignments") == 1

    def test_manager_list_filters_by_nullable_media_criticality_and_team(self) -> None:
        db = _FakeDb()
        app.dependency_overrides[get_db] = lambda: db
        patches = _auth_patches(MOCK_MANAGER)

        with patches[0], patches[1]:
            response = _client().get(
                f"/api/doubts/manager?criticality=Media&team_id={TEAM_ID}"
            )

        assert response.status_code == 200
        data = response.json()
        assert data["count"] == 1
        assert data["items"][0]["id"] == "60000000-0000-0000-0000-000000000002"
        assert data["items"][0]["criticality"] is None

    def test_manager_list_filters_by_derived_operational_status(self) -> None:
        db = _FakeDb()
        app.dependency_overrides[get_db] = lambda: db
        patches = _auth_patches(MOCK_MANAGER)

        with patches[0], patches[1]:
            response = _client().get(
                "/api/doubts/manager?operational_status=Respondida"
            )

        assert response.status_code == 200
        data = response.json()
        assert data["count"] == 1
        assert data["items"][0]["status"] == "answered"
        assert data["items"][0]["operational_status"] == "Respondida"


class TestManagerialDoubtCriticalityReview:
    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_review_updates_only_managerial_fields_and_audits(self) -> None:
        db = _FakeDb()
        admin_db = _FakeDb()
        app.dependency_overrides[get_db] = lambda: db
        patches = _auth_patches(MOCK_MANAGER)

        def _idempotent_passthrough(idempotency_key, endpoint, handler):
            assert idempotency_key == "review-key"
            assert endpoint == f"doubts:{DOUBT_ID}:criticality"
            return handler()

        with (
            patches[0],
            patches[1],
            patch("utils.audit_logger.get_admin_db", return_value=admin_db),
            patch(
                "api.routes.doubts.idempotency_service.check_and_execute",
                side_effect=_idempotent_passthrough,
            ),
            patch(
                "api.routes.doubts.invalidate_cache", new_callable=AsyncMock
            ) as invalidate,
        ):
            response = _client().patch(
                f"/api/doubts/{DOUBT_ID}/criticality",
                headers={"Idempotency-Key": "review-key"},
                json={"criticality": "Alta", "theme": "Escalation Review"},
            )

        assert response.status_code == 200
        payload = db.updates[0][1]
        assert payload["criticality"] == "Alta"
        assert payload["criticality_source"] == "manager"
        assert payload["criticality_reviewed_by"] == MANAGER_ID
        assert payload["theme"] == "Escalation Review"
        assert payload["theme_reviewed_by"] == MANAGER_ID
        assert "text" not in payload
        assert "answer" not in payload
        assert "status" not in payload
        assert "profile_id" not in payload
        assert "lesson_id" not in payload

        assert db.inserts == []
        assert admin_db.inserts[0][0] == "audit_logs"
        assert admin_db.inserts[0][1]["event_type"] == "DOUBT_CRITICALITY_REVIEW"
        assert invalidate.await_count == 2
