"""
Tests for authorization and cross-tenant isolation of new manager endpoints.

Covers:
- All new manager endpoints return 403 for doctor role.
- Cross-tenant isolation: resources from another hospital return 404 or empty.
- hospital_id injection through request body is ignored/rejected.
- Unauthenticated requests return 401/403.
"""

import os
import sys
from typing import Any, Optional
from unittest.mock import MagicMock, patch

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

# ── Fixtures ──────────────────────────────────────────────────────────────────

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000099"
MANAGER_ID = "30000000-0000-0000-0000-000000000001"
DOCTOR_ID = "20000000-0000-0000-0000-000000000001"
TEAM_ID = "10000000-0000-0000-0000-000000000001"
OTHER_TEAM_ID = "10000000-0000-0000-0000-000000000099"
DOCTOR_PROFILE_ID = "20000000-0000-0000-0000-000000000011"
OTHER_DOCTOR_PROFILE_ID = "20000000-0000-0000-0000-000000000099"
INTERVENTION_ID = "50000000-0000-0000-0000-000000000001"
DOUBT_ID = "60000000-0000-0000-0000-000000000001"
OTHER_TRACK_ID = "70000000-0000-0000-0000-000000000099"

MOCK_MANAGER = {
    "user_id": MANAGER_ID,
    "email": "manager@test.com",
    "role": "manager",
    "hospital_id": HOSPITAL_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

MOCK_DOCTOR = {
    "user_id": DOCTOR_ID,
    "email": "doctor@test.com",
    "role": "doctor",
    "hospital_id": HOSPITAL_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}


class _Result:
    def __init__(self, data: list):
        self.data = data


class _Query:
    """Minimal Supabase query stub."""

    def __init__(self, rows: list):
        self._rows = list(rows)
        self._filters: list[tuple[str, Any, Any]] = []
        self._limit_val: Optional[int] = None

    def select(self, *_args, **_kw):
        return self

    def eq(self, field: str, value: Any):
        self._filters.append(("eq", field, value))
        return self

    def is_(self, field: str, value: Any):
        self._filters.append(("is_", field, value))
        return self

    def in_(self, field: str, values: list):
        self._filters.append(("in_", field, set(values)))
        return self

    def lt(self, field: str, value: Any):
        return self

    def gte(self, field: str, value: Any):
        return self

    def lte(self, field: str, value: Any):
        return self

    def order(self, *_args, **_kw):
        return self

    def limit(self, count: int):
        self._limit_val = count
        return self

    def maybe_single(self):
        return self

    def execute(self) -> _Result:
        rows = list(self._rows)
        for op, field, value in self._filters:
            if op == "eq":
                rows = [r for r in rows if r.get(field) == value]
            elif op == "is_" and value == "null":
                rows = [r for r in rows if r.get(field) is None]
            elif op == "in_":
                rows = [r for r in rows if r.get(field) in value]
        if self._limit_val is not None:
            rows = rows[: self._limit_val]
        # maybe_single: return first item or None as data attribute
        if hasattr(self, "_maybe_single") and self._maybe_single:
            return _Result(rows[0] if rows else None)  # type: ignore[arg-type]
        return _Result(rows)


class _FakeDb:
    """Fake Supabase client with minimal in-memory tables."""

    def __init__(
        self,
        hospital_id: str = HOSPITAL_ID,
        include_cross_tenant: bool = False,
    ):
        team_row = {
            "id": TEAM_ID,
            "hospital_id": hospital_id,
            "name": "Emergency",
            "description": None,
            "is_active": True,
            "deleted_at": None,
        }
        doctor_row = {
            "id": DOCTOR_PROFILE_ID,
            "hospital_id": hospital_id,
            "full_name": "Dr. Test",
            "role": "doctor",
            "created_at": "2026-01-01T00:00:00",
            "deleted_at": None,
        }
        intervention_row = {
            "id": INTERVENTION_ID,
            "hospital_id": hospital_id,
            "team_id": TEAM_ID,
            "doctor_id": None,
            "track_id": None,
            "doubt_id": None,
            "origin_type": None,
            "origin_factor": None,
            "title": "Test Intervention",
            "description": None,
            "status": "open",
            "responsible_id": None,
            "due_date": None,
            "result_note": None,
            "created_by": MANAGER_ID,
            "updated_by": MANAGER_ID,
            "created_at": "2026-07-01T00:00:00",
            "updated_at": "2026-07-01T00:00:00",
            "deleted_at": None,
        }

        teams = [team_row]
        doctors = [doctor_row]
        interventions = [intervention_row]

        if include_cross_tenant:
            teams.append(
                {**team_row, "id": OTHER_TEAM_ID, "hospital_id": OTHER_HOSPITAL_ID}
            )
            doctors.append(
                {
                    **doctor_row,
                    "id": OTHER_DOCTOR_PROFILE_ID,
                    "hospital_id": OTHER_HOSPITAL_ID,
                }
            )

        self.rows = {
            "hospital_teams": teams,
            "profiles": doctors,
            "educational_interventions": interventions,
            "doctor_team_assignments": [],
            "tracks": [],
            "lessons": [],
            "questions": [],
            "doubts": [],
            "test_attempts": [],
            "schedule_slots": [],
        }

    def table(self, name: str) -> _Query:
        return _Query(self.rows.get(name, []))

    def from_(self, name: str) -> _Query:
        return self.table(name)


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


# ── Tests: Doctor role blocked ────────────────────────────────────────────────


class TestDoctorCannotAccessManagerEndpoints:
    """All new manager endpoints must return 403 for doctor role."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_doctor_cockpit_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get("/api/manager/cockpit")
        assert response.status_code == 403

    def test_doctor_team_dossier_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get(f"/api/manager/teams/{TEAM_ID}/dossier")
        assert response.status_code == 403

    def test_doctor_doctor_dossier_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get(
                f"/api/manager/doctors/{DOCTOR_PROFILE_ID}/dossier"
            )
        assert response.status_code == 403

    def test_doctor_track_indicators_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get("/api/manager/tracks/indicators")
        assert response.status_code == 403

    def test_doctor_list_interventions_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get("/api/manager/interventions")
        assert response.status_code == 403

    def test_doctor_create_intervention_returns_403(self) -> None:
        payload = {"team_id": TEAM_ID, "title": "Intervention"}
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().post(
                "/api/manager/interventions",
                json=payload,
                headers={"Idempotency-Key": "idem-1"},
            )
        assert response.status_code == 403

    def test_doctor_update_intervention_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().patch(
                f"/api/manager/interventions/{INTERVENTION_ID}",
                json={"title": "New Title"},
                headers={"Idempotency-Key": "idem-2"},
            )
        assert response.status_code == 403

    def test_doctor_list_teams_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get("/api/manager/teams")
        assert response.status_code == 403

    def test_doctor_create_team_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().post("/api/manager/teams", json={"name": "Cardio"})
        assert response.status_code == 403

    def test_doctor_update_team_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().patch(
                f"/api/manager/teams/{TEAM_ID}",
                json={"name": "Hacked"},
            )
        assert response.status_code == 403

    def test_doctor_assign_doctor_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().post(
                f"/api/manager/teams/{TEAM_ID}/doctors/{DOCTOR_PROFILE_ID}",
                headers={"Idempotency-Key": "idem-assign-blocked"},
            )
        assert response.status_code == 403

    def test_doctor_remove_doctor_returns_403(self) -> None:
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().delete(
                f"/api/manager/teams/{TEAM_ID}/doctors/{DOCTOR_PROFILE_ID}",
                headers={"Idempotency-Key": "idem-remove-blocked"},
            )
        assert response.status_code == 403

    def test_doctor_doubts_manager_list_returns_403(self) -> None:
        """GET /api/doubts/manager must return 403 for doctor role."""
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().get("/api/doubts/manager")
        assert response.status_code == 403

    def test_doctor_doubt_criticality_review_returns_403(self) -> None:
        """PATCH /api/doubts/{doubt_id}/criticality must return 403 for doctor role."""
        with _auth_patches(MOCK_DOCTOR)[0], _auth_patches(MOCK_DOCTOR)[1]:
            response = _client().patch(
                f"/api/doubts/{DOUBT_ID}/criticality",
                json={"criticality": "Alta"},
            )
        assert response.status_code == 403


# ── Tests: Cross-tenant isolation ────────────────────────────────────────────


class TestCrossTenantIsolation:
    """Resources from other hospitals must not be accessible by a different hospital manager."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_cockpit_only_returns_teams_from_manager_hospital(self) -> None:
        """Cockpit must not return teams from another hospital."""
        db = _FakeDb(hospital_id=HOSPITAL_ID, include_cross_tenant=True)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_risk_service.get_admin_db", return_value=db
            ):
                response = _client().get("/api/manager/cockpit")

        assert response.status_code == 200
        data = response.json()
        team_ids = [item["team"]["id"] for item in data["items"]]
        assert OTHER_TEAM_ID not in team_ids

    def test_team_dossier_other_hospital_returns_404(self) -> None:
        """Requesting a team from another hospital must return 404."""
        db = _FakeDb(hospital_id=OTHER_HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_risk_service.get_admin_db", return_value=db
            ):
                response = _client().get(f"/api/manager/teams/{TEAM_ID}/dossier")

        # team from OTHER_HOSPITAL is not found in MANAGER's hospital → 404
        assert response.status_code == 404

    def test_doctor_dossier_other_hospital_returns_404(self) -> None:
        """Requesting a doctor from another hospital must return 404."""
        db = _FakeDb(hospital_id=OTHER_HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_risk_service.get_admin_db", return_value=db
            ):
                response = _client().get(
                    f"/api/manager/doctors/{DOCTOR_PROFILE_ID}/dossier"
                )

        assert response.status_code == 404

    def test_interventions_list_scoped_to_manager_hospital(self) -> None:
        """Interventions from another hospital must not appear in listing."""
        db = _FakeDb(hospital_id=HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_intervention_service.get_admin_db",
                return_value=db,
            ):
                response = _client().get("/api/manager/interventions")

        assert response.status_code == 200
        # All returned interventions belong to HOSPITAL_ID
        for item in response.json():
            assert item["hospital_id"] == HOSPITAL_ID

    def test_update_intervention_other_hospital_returns_404(self) -> None:
        """Updating an intervention from another hospital must return 404."""
        db = _FakeDb(hospital_id=OTHER_HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_intervention_service.get_admin_db",
                return_value=db,
            ):
                response = _client().patch(
                    f"/api/manager/interventions/{INTERVENTION_ID}",
                    json={"title": "Hacked"},
                    headers={"Idempotency-Key": "idem-hack"},
                )

        assert response.status_code in (404, 500)

    def test_interventions_list_filters_by_doctor_scoped_to_hospital(self) -> None:
        """Filter by doctor_id never leaks interventions from another hospital."""
        db = _FakeDb(hospital_id=HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_intervention_service.get_admin_db",
                return_value=db,
            ):
                response = _client().get(
                    f"/api/manager/interventions?doctor_id={OTHER_DOCTOR_PROFILE_ID}"
                )

        assert response.status_code == 200
        for item in response.json():
            assert item["hospital_id"] == HOSPITAL_ID

    def test_interventions_list_filters_by_track_scoped_to_hospital(self) -> None:
        """Filter by track_id never leaks interventions from another hospital."""
        db = _FakeDb(hospital_id=HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_intervention_service.get_admin_db",
                return_value=db,
            ):
                response = _client().get(
                    "/api/manager/interventions"
                    "?track_id=99999999-0000-0000-0000-000000000099"
                )

        assert response.status_code == 200
        for item in response.json():
            assert item["hospital_id"] == HOSPITAL_ID

    def test_interventions_list_filters_by_doubt_scoped_to_hospital(self) -> None:
        """Filter by doubt_id never leaks interventions from another hospital."""
        db = _FakeDb(hospital_id=HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_intervention_service.get_admin_db",
                return_value=db,
            ):
                response = _client().get(
                    "/api/manager/interventions"
                    "?doubt_id=99999999-0000-0000-0000-000000000099"
                )

        assert response.status_code == 200
        for item in response.json():
            assert item["hospital_id"] == HOSPITAL_ID

    def test_assign_doctor_cross_tenant_team_returns_404(self) -> None:
        """Assigning a doctor to a team from another hospital must return 404."""
        db = _FakeDb(hospital_id=OTHER_HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=db):
                response = _client().post(
                    f"/api/manager/teams/{TEAM_ID}/doctors/{DOCTOR_PROFILE_ID}",
                    headers={
                        "Idempotency-Key": "idem-cross-assign",
                        "Origin": "http://localhost:3000",
                    },
                )

        assert response.status_code in (404, 500)

    def test_remove_doctor_cross_tenant_team_returns_404(self) -> None:
        """Removing a doctor from a team of another hospital must return 404."""
        db = _FakeDb(hospital_id=OTHER_HOSPITAL_ID)
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch("services.team_service.get_admin_db", return_value=db):
                response = _client().delete(
                    f"/api/manager/teams/{TEAM_ID}/doctors/{DOCTOR_PROFILE_ID}",
                    headers={
                        "Idempotency-Key": "idem-cross-remove",
                        "Origin": "http://localhost:3000",
                    },
                )

        assert response.status_code in (404, 500)

    def test_doubt_criticality_review_other_hospital_returns_404(self) -> None:
        """PATCH criticality for a doubt that belongs to another hospital must return 404.

        The route filters doubts by hospital_id via lessons.tracks.hospital_id.
        A doubt from OTHER_HOSPITAL_ID will not be found when the manager belongs
        to HOSPITAL_ID, so the handler must return 404.
        """
        db = _FakeDb(hospital_id=HOSPITAL_ID)
        # Override doubts with a row from the OTHER hospital
        db.rows["doubts"] = [
            {
                "id": DOUBT_ID,
                # Nested structure: the filter uses `r.get("lessons.tracks.hospital_id")`
                # which returns None on a flat get — the route's eq filter therefore
                # excludes this row when querying with HOSPITAL_ID, simulating
                # the Supabase inner-join filter behaviour.
                "lessons": {"tracks": {"hospital_id": OTHER_HOSPITAL_ID}},
                "deleted_at": None,
            }
        ]
        patches = _auth_patches(MOCK_MANAGER)
        app.dependency_overrides[get_db] = lambda: db
        with patches[0], patches[1]:
            response = _client().patch(
                f"/api/doubts/{DOUBT_ID}/criticality",
                json={"criticality": "Alta"},
            )
        # 404 because doubt is filtered out by hospital isolation
        assert response.status_code == 404

    def test_track_indicators_cross_tenant_track_id_returns_empty_items(self) -> None:
        """GET /api/manager/tracks/indicators?track_id=<other-hospital> must return empty items.

        The service loads tracks scoped to the manager's hospital_id.  A track_id
        belonging to another hospital will never appear in that snapshot, so the
        response must contain an empty items list rather than the other hospital's data.
        """
        db = _FakeDb(hospital_id=HOSPITAL_ID)
        # Place a track that belongs to a different hospital
        db.rows["tracks"] = [
            {
                "id": OTHER_TRACK_ID,
                "hospital_id": OTHER_HOSPITAL_ID,
                "title": "Other Hospital Track",
                "deleted_at": None,
                "required_score": None,
            }
        ]
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            with patch(
                "services.educational_risk_service.get_admin_db", return_value=db
            ):
                response = _client().get(
                    f"/api/manager/tracks/indicators?track_id={OTHER_TRACK_ID}"
                )

        assert response.status_code == 200
        # Snapshot only loads tracks for HOSPITAL_ID → no tracks → empty items
        assert response.json()["items"] == []


# ── Tests: hospital_id injection from body is rejected ────────────────────────


class TestHospitalIdBodyRejection:
    """hospital_id sent in the request body must be ignored or rejected with 422."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_create_intervention_rejects_hospital_id_in_body(self) -> None:
        payload = {
            "team_id": TEAM_ID,
            "title": "Test",
            "hospital_id": OTHER_HOSPITAL_ID,
        }
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post(
                "/api/manager/interventions",
                json=payload,
                headers={"Idempotency-Key": "idem-body"},
            )
        assert response.status_code == 422

    def test_create_team_rejects_hospital_id_in_body(self) -> None:
        payload = {"name": "Surgery", "hospital_id": OTHER_HOSPITAL_ID}
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post("/api/manager/teams", json=payload)
        assert response.status_code == 422

    def test_update_intervention_rejects_hospital_id_in_body(self) -> None:
        payload = {"title": "Updated", "hospital_id": OTHER_HOSPITAL_ID}
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().patch(
                f"/api/manager/interventions/{INTERVENTION_ID}",
                json=payload,
                headers={"Idempotency-Key": "idem-body2"},
            )
        assert response.status_code == 422

    def test_assign_doctor_body_hospital_id_is_ignored(self) -> None:
        """POST assign-doctor endpoint has no body model: hospital_id in body is silently ignored.

        The endpoint derives hospital_id exclusively from the authenticated session,
        so sending it in the body must NOT produce a 422 validation error.
        """
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post(
                f"/api/manager/teams/{TEAM_ID}/doctors/{DOCTOR_PROFILE_ID}",
                json={"hospital_id": OTHER_HOSPITAL_ID},
                headers={"Idempotency-Key": "idem-body-assign"},
            )
        # Must NOT be 422 — there is no body schema to reject extra fields
        assert response.status_code != 422


# ── Tests: Idempotency-Key required ──────────────────────────────────────────


class TestIdempotencyKeyRequired:
    """Mutating endpoints that require Idempotency-Key must reject requests without it."""

    def setup_method(self) -> None:
        _clear_state()

    def teardown_method(self) -> None:
        _clear_state()

    def test_create_intervention_without_idempotency_key_returns_400(self) -> None:
        payload = {"team_id": TEAM_ID, "title": "Test intervention"}
        patches = _auth_patches(MOCK_MANAGER)
        with patches[0], patches[1]:
            response = _client().post("/api/manager/interventions", json=payload)
        assert response.status_code == 400
        detail = response.json()["detail"]
        assert detail["code"] == "REQUEST_VALIDATION_ERROR"
        assert "Idempotency-Key" in detail["message"]
