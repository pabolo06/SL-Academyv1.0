"""Contract tests for hospital shifts and on-call bulk assignment inputs."""

import os
import sys
from datetime import date
from unittest.mock import MagicMock, patch

import pytest
from pydantic import ValidationError

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-48-characters-long-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

with patch("core.database.Database") as _mock_database:
    _mock_database.get_client.return_value = MagicMock()
    _mock_database.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient  # noqa: E402
    from main import app  # noqa: E402

from core.database import get_db  # noqa: E402
from models.on_call import (  # noqa: E402
    OnCallAssignmentsBulkCreate,
    OnCallAssignmentsBulkResponse,
)
from utils.session import get_current_user  # noqa: E402

HOSPITAL_ID = "00000000-0000-0000-0000-000000000001"
OTHER_HOSPITAL_ID = "00000000-0000-0000-0000-000000000002"
CONTACT_ID = "10000000-0000-0000-0000-000000000001"
SHIFT_ID = "20000000-0000-0000-0000-000000000001"
OTHER_SHIFT_ID = "20000000-0000-0000-0000-000000000002"
MANAGER = {
    "user_id": "30000000-0000-0000-0000-000000000001",
    "email": "manager@example.test",
    "role": "manager",
    "hospital_id": HOSPITAL_ID,
}

client = TestClient(app, raise_server_exceptions=False)


class _ShiftQuery:
    """Small PostgREST fake that applies the query built by ShiftService."""

    def __init__(self, rows: list[dict], calls: list[tuple]) -> None:
        self.rows = [dict(row) for row in rows]
        self.calls = calls
        self.orders: list[tuple[str, bool]] = []
        self.row_limit: int | None = None

    def select(self, fields: str):
        self.calls.append(("select", fields))
        return self

    def eq(self, field: str, value: object):
        self.calls.append(("eq", field, value))
        self.rows = [row for row in self.rows if str(row.get(field)) == str(value)]
        return self

    def is_(self, field: str, value: object):
        self.calls.append(("is", field, value))
        if value == "null":
            self.rows = [row for row in self.rows if row.get(field) is None]
        return self

    def order(self, field: str, desc: bool = False):
        self.calls.append(("order", field, desc))
        self.orders.append((field, desc))
        return self

    def limit(self, value: int):
        self.calls.append(("limit", value))
        self.row_limit = value
        return self

    def execute(self):
        for field, desc in reversed(self.orders):
            self.rows.sort(key=lambda row: row[field], reverse=desc)
        response = MagicMock()
        response.data = self.rows[: self.row_limit]
        return response


def _shift(index: int, hospital_id: str = HOSPITAL_ID, **overrides: object) -> dict:
    row = {
        "id": f"40000000-0000-0000-0000-{index + 1:012d}",
        "hospital_id": hospital_id,
        "key": f"shift-{index}",
        "label": f"Shift {index}",
        "start_time": f"{index % 24:02d}:00:00",
        "end_time": f"{(index + 1) % 24:02d}:00:00",
        "color": "blue",
        "position": index,
        "is_active": True,
        "created_at": "2026-09-20T10:00:00+00:00",
        "updated_at": "2026-09-20T11:00:00+00:00",
        "deleted_at": None,
    }
    row.update(overrides)
    return row


def _authenticated_get(path: str):
    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ):
        return client.get(path)


def _authenticated_post(path: str, body: dict, user: dict = MANAGER, headers: dict | None = None):
    request_headers = {"Origin": "http://localhost:3000"}
    if headers:
        request_headers.update(headers)
    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=user,
    ):
        return client.post(path, json=body, headers=request_headers)


def teardown_function() -> None:
    app.dependency_overrides.clear()


def test_list_hospital_shifts_is_scoped_ordered_and_capped() -> None:
    rows = [_shift(index) for index in range(24, -1, -1)]
    rows.extend(
        [
            _shift(-1, OTHER_HOSPITAL_ID),
            _shift(-2, HOSPITAL_ID, deleted_at="2026-09-01T00:00:00+00:00"),
        ]
    )
    calls: list[tuple] = []
    db = MagicMock()
    db.table.side_effect = lambda name: _ShiftQuery(rows, calls)
    app.dependency_overrides[get_current_user] = lambda: MANAGER
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get(f"/api/schedule/shifts?hospital_id={OTHER_HOSPITAL_ID}")

    assert response.status_code == 200
    payload = response.json()
    assert list(payload) == ["shifts"]
    assert len(payload["shifts"]) == 24
    assert [shift["position"] for shift in payload["shifts"]] == list(range(24))
    assert all(shift["key"] != "shift--1" for shift in payload["shifts"])
    assert all(
        set(shift)
        == {
            "id",
            "key",
            "label",
            "start_time",
            "end_time",
            "color",
            "position",
            "is_active",
            "created_at",
            "updated_at",
        }
        for shift in payload["shifts"]
    )
    assert ("eq", "hospital_id", HOSPITAL_ID) in calls
    assert ("eq", "hospital_id", OTHER_HOSPITAL_ID) not in calls
    assert ("is", "deleted_at", "null") in calls
    assert ("order", "position", False) in calls
    assert ("limit", 24) in calls


class TestOnCallAssignmentsBulkCreate:
    def test_accepts_only_the_contract_fields(self) -> None:
        payload = OnCallAssignmentsBulkCreate.model_validate(
            {
                "contact_id": CONTACT_ID,
                "dates": ["2026-09-20", "2026-09-21"],
                "shift_ids": [SHIFT_ID, OTHER_SHIFT_ID],
            }
        )

        assert payload.model_dump(mode="json") == {
            "contact_id": CONTACT_ID,
            "dates": ["2026-09-20", "2026-09-21"],
            "shift_ids": [SHIFT_ID, OTHER_SHIFT_ID],
        }

    @pytest.mark.parametrize(
        "field, value",
        [("dates", []), ("shift_ids", [])],
    )
    def test_rejects_empty_lists(self, field: str, value: list) -> None:
        data = {"contact_id": CONTACT_ID, "dates": ["2026-09-20"], "shift_ids": [SHIFT_ID]}
        data[field] = value

        with pytest.raises(ValidationError):
            OnCallAssignmentsBulkCreate.model_validate(data)

    @pytest.mark.parametrize(
        "invalid_date", ["20-09-2026", "2026/09/20", "2026-02-30", date(2026, 9, 20)]
    )
    def test_rejects_non_iso_or_invalid_calendar_dates(self, invalid_date: object) -> None:
        with pytest.raises(ValidationError):
            OnCallAssignmentsBulkCreate.model_validate(
                {"contact_id": CONTACT_ID, "dates": [invalid_date], "shift_ids": [SHIFT_ID]}
            )

    def test_rejects_duplicate_dates_and_shift_ids(self) -> None:
        with pytest.raises(ValidationError, match="Duplicate dates"):
            OnCallAssignmentsBulkCreate.model_validate(
                {
                    "contact_id": CONTACT_ID,
                    "dates": ["2026-09-20", "2026-09-20"],
                    "shift_ids": [SHIFT_ID],
                }
            )
        with pytest.raises(ValidationError, match="Duplicate shift IDs"):
            OnCallAssignmentsBulkCreate.model_validate(
                {
                    "contact_id": CONTACT_ID,
                    "dates": ["2026-09-20"],
                    "shift_ids": [SHIFT_ID, SHIFT_ID],
                }
            )

    def test_rejects_extra_fields(self) -> None:
        with pytest.raises(ValidationError):
            OnCallAssignmentsBulkCreate.model_validate(
                {
                    "contact_id": CONTACT_ID,
                    "dates": ["2026-09-20"],
                    "shift_ids": [SHIFT_ID],
                    "hospital_id": OTHER_HOSPITAL_ID,
                }
            )


def test_bulk_response_requires_at_least_one_created_assignment() -> None:
    assert OnCallAssignmentsBulkResponse(created_count=1).created_count == 1

    with pytest.raises(ValidationError):
        OnCallAssignmentsBulkResponse(created_count=0)


class TestOnCallAssignmentsBulkRoute:
    path = "/api/on-call/assignments/bulk"
    body = {
        "contact_id": CONTACT_ID,
        "dates": ["2026-09-20"],
        "shift_ids": [SHIFT_ID],
    }

    def setup_method(self) -> None:
        app.dependency_overrides[get_db] = lambda: MagicMock()

    def test_unauthenticated_request_is_rejected(self) -> None:
        response = client.post(
            self.path, json=self.body, headers={"Origin": "http://localhost:3000"}
        )

        assert response.status_code == 401

    def test_doctor_is_forbidden(self) -> None:
        response = _authenticated_post(self.path, self.body, {**MANAGER, "role": "doctor"})

        assert response.status_code == 403

    def test_invalid_origin_is_rejected_before_service(self) -> None:
        with patch("api.routes.on_call.OnCallService") as service_type:
            response = _authenticated_post(
                self.path,
                self.body,
                headers={"Origin": "https://untrusted.example", "Idempotency-Key": "key-1"},
            )

        assert response.status_code == 403
        service_type.assert_not_called()

    def test_invalid_csrf_token_is_rejected_before_service(self) -> None:
        session = {**MANAGER, "session_id": "csrf-bulk-route-session"}
        csrf_record = {
            "session_id": session["session_id"],
            "jti": None,
            "current_hash": "different-token-hash",
            "current_issued_at": 1_790_000_000,
            "previous_hash": None,
            "previous_issued_at": None,
        }
        headers = {
            "Origin": "http://localhost:3000",
            "Idempotency-Key": "key-1",
            "X-CSRF-Token": "invalid-token",
            "Cookie": "sl_academy_session=test-session",
        }

        with (
            patch("middleware.auth.session_manager.get_session", return_value=session),
            patch("utils.csrf._load_record", return_value=csrf_record),
            patch("api.routes.on_call.OnCallService") as service_type,
        ):
            response = client.post(self.path, json=self.body, headers=headers)

        assert response.status_code == 403
        assert response.json()["detail"]["code"] == "CSRF_REJECTED"
        service_type.assert_not_called()

    @pytest.mark.parametrize("key", [None, "   ", "x" * 256])
    def test_idempotency_key_is_mandatory_and_bounded(self, key: str | None) -> None:
        headers = {} if key is None else {"Idempotency-Key": key}
        with patch("api.routes.on_call.OnCallService") as service_type:
            response = _authenticated_post(self.path, self.body, headers=headers)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "REQUEST_VALIDATION_ERROR"
        service_type.assert_not_called()

    @pytest.mark.parametrize("field", ["hospital_id", "actor_id", "specialty_id", "starts_at"])
    def test_extra_client_controlled_fields_are_rejected(self, field: str) -> None:
        body = {**self.body, field: HOSPITAL_ID}
        with patch("api.routes.on_call.OnCallService") as service_type:
            response = _authenticated_post(
                self.path,
                body,
                headers={"Idempotency-Key": "key-1"},
            )

        assert response.status_code == 422
        service_type.assert_not_called()

    def test_valid_request_uses_only_session_identity_and_returns_created_count(self) -> None:
        with (
            patch("api.routes.on_call.OnCallService") as service_type,
            patch("api.routes.on_call.OnCallBulkIdempotencyService") as idempotency_type,
        ):
            service = service_type.return_value
            service.create_assignments_bulk.return_value = 1
            idempotency_type.return_value.execute.side_effect = lambda **kwargs: (
                kwargs["handler"]() and {"created_count": kwargs["requested_count"]}
            )
            response = _authenticated_post(
                self.path,
                self.body,
                headers={"Idempotency-Key": "key-1"},
            )

        assert response.status_code == 200
        assert response.json() == {"created_count": 1}
        service.create_assignments_bulk.assert_called_once()
        kwargs = service.create_assignments_bulk.call_args.kwargs
        assert kwargs["hospital_id"] == HOSPITAL_ID
        assert kwargs["actor_id"] == MANAGER["user_id"]
