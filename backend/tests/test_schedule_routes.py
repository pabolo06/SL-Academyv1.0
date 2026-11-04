"""
Route contract tests for /api/schedule slots.
"""

import os
import sys
from datetime import date, datetime, timedelta
from io import BytesIO
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

from openpyxl import load_workbook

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
from services.schedule_billing_export_service import (  # noqa: E402
    EXPORT_HEADERS,
    ExportRowLimitExceededError,
    ScheduleBillingExportResult,
)
from utils.rate_limiter import RateLimiterUnavailable  # noqa: E402
from utils.rate_limiter import settings as rate_limit_settings  # noqa: E402
from utils.session import get_current_user  # noqa: E402


MANAGER = {
    "user_id": "30000000-0000-0000-0000-000000000001",
    "email": "manager@test.com",
    "role": "manager",
    "hospital_id": "00000000-0000-0000-0000-000000000001",
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

VALID_SLOT_PAYLOAD = {
    "doctor_id": "20000000-0000-0000-0000-000000000001",
    "team_id": "10000000-0000-0000-0000-000000000001",
    "slot_date": "2026-07-13",
    "shift_type": "morning",
    "notes": "Coverage confirmed",
}

client = TestClient(app, raise_server_exceptions=False)


def _override_auth_and_db(db: MagicMock) -> None:
    app.dependency_overrides[get_current_user] = lambda: MANAGER
    app.dependency_overrides[get_db] = lambda: db


def _authenticated_get(path: str, user: dict) -> object:
    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=user,
    ):
        return client.get(path)


def teardown_function() -> None:
    app.dependency_overrides.clear()


def test_post_schedule_slots_requires_team_id_before_writing() -> None:
    db = MagicMock()
    _override_auth_and_db(db)
    payload = dict(VALID_SLOT_PAYLOAD)
    payload.pop("team_id")

    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ):
        response = client.post(
            "/api/schedule/slots",
            json=payload,
            headers={"Origin": "https://app.test"},
        )

    assert response.status_code == 422
    db.table.assert_not_called()


def test_post_schedule_slots_requires_origin_or_referer_before_writing() -> None:
    db = MagicMock()
    _override_auth_and_db(db)

    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ):
        response = client.post("/api/schedule/slots", json=VALID_SLOT_PAYLOAD)

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "CSRF_REJECTED"
    assert response.json()["detail"]["message"] == "Request origin is required"
    db.table.assert_not_called()


class _NextShiftChain:
    def __init__(self, data: list[dict]) -> None:
        self.data = data

    def select(self, *args, **kwargs):
        return self

    def eq(self, *args, **kwargs):
        return self

    def gte(self, *args, **kwargs):
        return self

    def is_(self, *args, **kwargs):
        return self

    def limit(self, *args, **kwargs):
        return self

    def order(self, *args, **kwargs):
        return self

    def execute(self):
        response = MagicMock()
        response.data = self.data
        return response


DOCTOR = {
    "user_id": "20000000-0000-0000-0000-000000000001",
    "email": "doctor@test.com",
    "role": "doctor",
    "hospital_id": MANAGER["hospital_id"],
}


def _next_shift_db(slots: list[dict]) -> MagicMock:
    db = MagicMock()
    tables = {
        "hospitals": [{"timezone": "America/Sao_Paulo"}],
        "schedule_slots": slots,
        "hospital_teams": [
            {
                "id": "10000000-0000-0000-0000-000000000001",
                "name": "UTI",
                "sector_id": "40000000-0000-0000-0000-000000000001",
            }
        ],
        "hospital_sectors": [
            {
                "id": "40000000-0000-0000-0000-000000000001",
                "name": "Terapia intensiva",
            }
        ],
        # Shift hours are hospital configuration now, so the windows these tests
        # assert against are declared here instead of being implied by a constant.
        "hospital_shifts": [
            {
                "id": "60000000-0000-0000-0000-000000000001",
                "key": "morning",
                "start_time": "07:00:00",
                "end_time": "13:00:00",
                "position": 0,
            },
            {
                "id": "60000000-0000-0000-0000-000000000002",
                "key": "afternoon",
                "start_time": "13:00:00",
                "end_time": "19:00:00",
                "position": 1,
            },
            {
                "id": "60000000-0000-0000-0000-000000000003",
                "key": "night",
                "start_time": "19:00:00",
                "end_time": "07:00:00",
                "position": 2,
            },
        ],
    }
    db.table.side_effect = lambda name: _NextShiftChain(tables.get(name, []))
    return db


class _FrozenDateTime(datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 7, 19, 14, 0, tzinfo=ZoneInfo("America/Sao_Paulo"))
        return value.astimezone(tz) if tz else value


class _ExactStartDateTime(datetime):
    @classmethod
    def now(cls, tz=None):
        value = cls(2026, 7, 19, 13, 0, tzinfo=ZoneInfo("America/Sao_Paulo"))
        return value.astimezone(tz) if tz else value


def test_next_shift_uses_future_published_slots_and_canonical_order() -> None:
    db = _next_shift_db(
        [
            {
                "id": "50000000-0000-0000-0000-000000000001",
                "slot_date": "2026-07-20",
                "shift": "morning",
                "team_id": "10000000-0000-0000-0000-000000000001",
            },
            {
                "id": "50000000-0000-0000-0000-000000000002",
                "slot_date": "2026-07-19",
                "shift": "night",
                "team_id": "10000000-0000-0000-0000-000000000001",
            },
            {
                "id": "50000000-0000-0000-0000-000000000003",
                "slot_date": "2026-07-19",
                "shift": "morning",
                "team_id": None,
            },
        ]
    )
    _override_auth_and_db(db)
    app.dependency_overrides[get_current_user] = lambda: DOCTOR

    with patch("api.routes.schedule.datetime", _FrozenDateTime):
        response = _authenticated_get("/api/schedule/my-next-shift", DOCTOR)

    assert response.status_code == 200
    assert response.json() == {
        "slot": {
            "id": "50000000-0000-0000-0000-000000000002",
            "slot_date": "2026-07-19",
            "shift": "night",
            "team": {
                "id": "10000000-0000-0000-0000-000000000001",
                "name": "UTI",
            },
            "sector": {
                "id": "40000000-0000-0000-0000-000000000001",
                "name": "Terapia intensiva",
            },
        }
    }


def test_next_shift_excludes_slot_at_exact_start_time() -> None:
    db = _next_shift_db(
        [
            {
                "id": "50000000-0000-0000-0000-000000000004",
                "slot_date": "2026-07-19",
                "shift": "afternoon",
                "team_id": None,
            }
        ]
    )
    _override_auth_and_db(db)
    app.dependency_overrides[get_current_user] = lambda: DOCTOR

    with patch("api.routes.schedule.datetime", _ExactStartDateTime):
        response = _authenticated_get("/api/schedule/my-next-shift", DOCTOR)

    assert response.status_code == 200
    assert response.json() == {"slot": None}


def test_next_shift_requires_doctor_role() -> None:
    _override_auth_and_db(MagicMock())
    app.dependency_overrides[get_current_user] = lambda: MANAGER

    response = _authenticated_get("/api/schedule/my-next-shift", MANAGER)

    assert response.status_code == 403


class _ExportResponse:
    def __init__(self, data: list[dict[str, Any]]) -> None:
        self.data = data


class _ExportQuery:
    def __init__(self, db: "_ExportDatabase", table_name: str) -> None:
        self.db = db
        self.table_name = table_name
        self.filters: list[tuple[str, tuple[Any, ...]]] = []
        self.page: tuple[int, int] | None = None

    def select(self, *args: Any) -> "_ExportQuery":
        return self

    def eq(self, *args: Any) -> "_ExportQuery":
        self.filters.append(("eq", args))
        return self

    def gte(self, *args: Any) -> "_ExportQuery":
        self.filters.append(("gte", args))
        return self

    def lte(self, *args: Any) -> "_ExportQuery":
        self.filters.append(("lte", args))
        return self

    def in_(self, *args: Any) -> "_ExportQuery":
        self.filters.append(("in", args))
        return self

    def order(self, *args: Any, **kwargs: Any) -> "_ExportQuery":
        self.filters.append(("order", args))
        return self

    def range(self, start: int, end: int) -> "_ExportQuery":
        self.page = (start, end)
        return self

    def execute(self) -> _ExportResponse:
        rows = self.db.resolve(self)
        if self.page is not None:
            start, end = self.page
            rows = rows[start : end + 1]
        return _ExportResponse(rows)


class _ExportDatabase:
    def __init__(self, rows_by_table: dict[str, list[dict[str, Any]]]) -> None:
        self.rows_by_table = rows_by_table
        self.queries: list[_ExportQuery] = []

    def table(self, table_name: str) -> _ExportQuery:
        query = _ExportQuery(self, table_name)
        self.queries.append(query)
        return query

    def resolve(self, query: _ExportQuery) -> list[dict[str, Any]]:
        rows = list(self.rows_by_table.get(query.table_name, []))
        if query.table_name != "schedule_slots":
            return rows

        for operator, arguments in query.filters:
            if operator not in {"eq", "gte", "lte"}:
                continue
            field, value = arguments
            if operator == "eq":
                if field.startswith("schedules."):
                    schedule_field = field.removeprefix("schedules.")
                    rows = [
                        row for row in rows if row.get("schedules", {}).get(schedule_field) == value
                    ]
                else:
                    rows = [row for row in rows if row.get(field) == value]
            elif operator == "gte":
                rows = [row for row in rows if str(row.get(field, "")) >= value]
            elif operator == "lte":
                rows = [row for row in rows if str(row.get(field, "")) <= value]
        return rows


def _billing_export_request(path: str, user: dict = MANAGER):
    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=user,
    ), patch(
        "utils.rate_limiter.rate_limiter.check_rate_limit",
        new=AsyncMock(return_value=(True, 0)),
    ):
        return client.get(path)


def test_billing_export_returns_real_private_xlsx_with_the_contracted_columns() -> None:
    db = _ExportDatabase(
        {
            "schedule_slots": [
                {
                    "id": "slot-2",
                    "hospital_id": MANAGER["hospital_id"],
                    "doctor_id": "doctor-2",
                    "team_id": None,
                    "slot_date": "2028-02-29",
                    "shift": "+night",
                    "schedules": {
                        "hospital_id": MANAGER["hospital_id"],
                        "status": "published",
                    },
                },
                {
                    "id": "slot-1",
                    "hospital_id": MANAGER["hospital_id"],
                    "doctor_id": "doctor-1",
                    "team_id": "team-1",
                    "slot_date": "2028-02-28",
                    "shift": "morning",
                    "schedules": {
                        "hospital_id": MANAGER["hospital_id"],
                        "status": "published",
                    },
                },
            ],
            "profiles": [
                {"id": "doctor-1", "full_name": "Ana"},
                {"id": "doctor-2", "full_name": "=SUM(1,1)"},
            ],
            "hospital_teams": [{"id": "team-1", "name": "UTI", "sector_id": "sector-1"}],
            "hospital_sectors": [{"id": "sector-1", "name": "Crítico"}],
        }
    )
    app.dependency_overrides[get_db] = lambda: db

    response = _billing_export_request("/api/schedule/export/billing?year=2028&month=2")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert response.headers["content-disposition"] == (
        'attachment; filename="escala-faturamento-2028-02.xlsx"'
    )
    assert response.headers["cache-control"] == "no-store, private"

    workbook = load_workbook(BytesIO(response.content), data_only=False)
    worksheet = workbook.active
    assert tuple(cell.value for cell in worksheet[1]) == EXPORT_HEADERS
    assert worksheet.max_column == 6
    assert worksheet["A2"].value == "Ana"
    assert worksheet["B2"].value == datetime(2028, 2, 28)
    assert worksheet["B2"].number_format == "dd/mm/aaaa"
    assert [worksheet.cell(2, column).value for column in range(3, 7)] == [
        "morning",
        "UTI",
        "Crítico",
        "Publicada",
    ]
    assert worksheet["A3"].value == "=SUM(1,1)"
    assert worksheet["A3"].data_type == "s"
    assert worksheet["C3"].value == "+night"
    assert worksheet["D3"].value == "Não informado"
    assert worksheet["E3"].value == "Não informado"
    assert "hospital_id" not in " ".join(str(cell.value) for row in worksheet for cell in row)

    slot_query = next(query for query in db.queries if query.table_name == "schedule_slots")
    assert ("eq", ("hospital_id", MANAGER["hospital_id"])) in slot_query.filters
    assert ("eq", ("schedules.status", "published")) in slot_query.filters
    assert ("gte", ("slot_date", "2028-02-01")) in slot_query.filters
    assert ("lte", ("slot_date", "2028-02-29")) in slot_query.filters


def test_billing_export_filters_scoped_slots_and_pages_after_one_thousand_rows() -> None:
    eligible_slots = [
        {
            "id": f"eligible-{index:04d}",
            "hospital_id": MANAGER["hospital_id"],
            "doctor_id": "eligible-doctor",
            "team_id": None,
            "slot_date": "2028-02-29",
            "shift": "night",
            "schedules": {
                "hospital_id": MANAGER["hospital_id"],
                "status": "published",
            },
        }
        for index in range(1_001)
    ]
    excluded_slots = [
        {
            "id": "other-hospital",
            "hospital_id": "00000000-0000-0000-0000-000000000099",
            "doctor_id": "other-hospital-doctor",
            "team_id": None,
            "slot_date": "2028-02-29",
            "shift": "night",
            "schedules": {
                "hospital_id": "00000000-0000-0000-0000-000000000099",
                "status": "published",
            },
        },
        {
            "id": "draft-schedule",
            "hospital_id": MANAGER["hospital_id"],
            "doctor_id": "draft-doctor",
            "team_id": None,
            "slot_date": "2028-02-29",
            "shift": "night",
            "schedules": {
                "hospital_id": MANAGER["hospital_id"],
                "status": "draft",
            },
        },
        {
            "id": "previous-month-week",
            "hospital_id": MANAGER["hospital_id"],
            "doctor_id": "previous-month-doctor",
            "team_id": None,
            "slot_date": "2028-01-31",
            "shift": "night",
            "schedules": {
                "hospital_id": MANAGER["hospital_id"],
                "status": "published",
            },
        },
        {
            "id": "next-month-week",
            "hospital_id": MANAGER["hospital_id"],
            "doctor_id": "next-month-doctor",
            "team_id": None,
            "slot_date": "2028-03-01",
            "shift": "night",
            "schedules": {
                "hospital_id": MANAGER["hospital_id"],
                "status": "published",
            },
        },
    ]
    db = _ExportDatabase(
        {
            "schedule_slots": [*eligible_slots, *excluded_slots],
            "profiles": [
                {"id": "eligible-doctor", "full_name": "Eligible professional"},
                {
                    "id": "other-hospital-doctor",
                    "full_name": "Other hospital professional",
                },
                {"id": "draft-doctor", "full_name": "Draft professional"},
                {
                    "id": "previous-month-doctor",
                    "full_name": "Previous month professional",
                },
                {"id": "next-month-doctor", "full_name": "Next month professional"},
            ],
        }
    )
    app.dependency_overrides[get_db] = lambda: db

    response = _billing_export_request("/api/schedule/export/billing?year=2028&month=2")

    assert response.status_code == 200
    worksheet = load_workbook(BytesIO(response.content)).active
    assert worksheet.max_row == 1_002
    assert worksheet["A2"].value == "Eligible professional"
    exported_names = {row[0] for row in worksheet.iter_rows(min_row=2, values_only=True)}
    assert exported_names == {"Eligible professional"}

    slot_queries = [query for query in db.queries if query.table_name == "schedule_slots"]
    assert [query.page for query in slot_queries] == [(0, 999), (1000, 1999)]


def test_billing_export_enforces_the_contracted_fifty_thousand_slot_limit() -> None:
    slots = [
        {
            "id": f"slot-{index:05d}",
            "hospital_id": MANAGER["hospital_id"],
            "doctor_id": "eligible-doctor",
            "team_id": None,
            "slot_date": "2028-02-29",
            "shift": "night",
            "schedules": {
                "hospital_id": MANAGER["hospital_id"],
                "status": "published",
            },
        }
        for index in range(50_001)
    ]
    db = _ExportDatabase({"schedule_slots": slots})
    app.dependency_overrides[get_db] = lambda: db

    response = _billing_export_request("/api/schedule/export/billing?year=2028&month=2")

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "EXPORT_ROW_LIMIT_EXCEEDED"
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers
    slot_queries = [query for query in db.queries if query.table_name == "schedule_slots"]
    assert len(slot_queries) == 51
    assert slot_queries[0].page == (0, 999)
    assert slot_queries[-1].page == (50_000, 50_000)


def test_billing_export_requires_an_authenticated_manager_without_file_headers() -> None:
    response = client.get("/api/schedule/export/billing?year=2026&month=7")

    assert response.status_code == 401
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


def test_billing_export_rejects_doctor_without_file_headers() -> None:
    response = _billing_export_request("/api/schedule/export/billing?year=2026&month=7", DOCTOR)

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "AUTH_FORBIDDEN"
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


def test_billing_export_validates_the_fixed_query_contract_before_database_access() -> None:
    db = MagicMock()
    app.dependency_overrides[get_db] = lambda: db

    limiter = AsyncMock(return_value=(True, 0))
    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ), patch("utils.rate_limiter.rate_limiter.check_rate_limit", new=limiter):
        for path in (
            "/api/schedule/export/billing?month=7",
            "/api/schedule/export/billing?year=2026&month=0",
            "/api/schedule/export/billing?year=2026.5&month=7",
            "/api/schedule/export/billing?year=2026&month=7&hospital_id=other-hospital",
            "/api/schedule/export/billing?year=2026&year=2027&month=7",
        ):
            response = client.get(path)
            assert response.status_code == 422
            assert response.json()["detail"]["code"] == "REQUEST_VALIDATION_ERROR"

    db.table.assert_not_called()
    limiter.assert_not_awaited()


def test_billing_export_uses_february_bounds_for_common_and_leap_years() -> None:
    db = MagicMock()
    app.dependency_overrides[get_db] = lambda: db

    with patch("api.routes.schedule.ScheduleBillingExportService") as service_class, patch(
        "middleware.auth.session_manager.get_session", return_value=None
    ), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ), patch(
        "utils.rate_limiter.rate_limiter.check_rate_limit",
        new=AsyncMock(return_value=(True, 0)),
    ):
        service_class.return_value.export.return_value = ScheduleBillingExportResult(
            content=None,
            row_count=0,
        )
        leap_response = client.get("/api/schedule/export/billing?year=2028&month=2")
        common_response = client.get("/api/schedule/export/billing?year=2027&month=2")

    assert leap_response.status_code == 204
    assert common_response.status_code == 204
    assert service_class.return_value.export.call_args_list[0].kwargs == {
        "period_start": date(2028, 2, 1),
        "period_end": date(2028, 2, 29),
    }
    assert service_class.return_value.export.call_args_list[1].kwargs == {
        "period_start": date(2027, 2, 1),
        "period_end": date(2027, 2, 28),
    }


def test_billing_export_returns_204_without_file_headers_when_no_slot_is_eligible() -> None:
    db = MagicMock()
    app.dependency_overrides[get_db] = lambda: db

    with patch("api.routes.schedule.ScheduleBillingExportService") as service_class:
        service_class.return_value.export.return_value = ScheduleBillingExportResult(
            content=None,
            row_count=0,
        )
        response = _billing_export_request("/api/schedule/export/billing?year=2026&month=7")

    assert response.status_code == 204
    assert response.content == b""
    assert "content-type" not in response.headers
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


def test_billing_export_maps_the_row_limit_domain_error_without_file_headers() -> None:
    db = MagicMock()
    app.dependency_overrides[get_db] = lambda: db

    with patch("api.routes.schedule.ScheduleBillingExportService") as service_class:
        service_class.return_value.export.side_effect = ExportRowLimitExceededError()
        response = _billing_export_request("/api/schedule/export/billing?year=2026&month=7")

    assert response.status_code == 422
    assert response.json()["detail"] == {
        "code": "EXPORT_ROW_LIMIT_EXCEEDED",
        "message": (
            "Esta competência possui mais de 50.000 plantões publicados e não pode ser "
            "exportada em um único arquivo."
        ),
    }
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


def test_billing_export_fails_closed_when_rate_limiting_is_unavailable(
    monkeypatch,
) -> None:
    monkeypatch.setattr(rate_limit_settings, "rate_limit_enabled", True)
    app.dependency_overrides[get_db] = lambda: MagicMock()

    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ), patch(
        "utils.rate_limiter.rate_limiter.check_rate_limit",
        new=AsyncMock(side_effect=RateLimiterUnavailable("unavailable")),
    ):
        response = client.get("/api/schedule/export/billing?year=2026&month=7")

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "RATE_LIMITER_UNAVAILABLE"
    assert response.headers["retry-after"] == "30"
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


def test_billing_export_returns_rate_limit_response_without_file_headers(
    monkeypatch,
) -> None:
    monkeypatch.setattr(rate_limit_settings, "rate_limit_enabled", True)
    app.dependency_overrides[get_db] = lambda: MagicMock()

    with patch("middleware.auth.session_manager.get_session", return_value=None), patch(
        "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
        return_value=MANAGER,
    ), patch(
        "utils.rate_limiter.rate_limiter.check_rate_limit",
        new=AsyncMock(return_value=(False, 173)),
    ):
        response = client.get("/api/schedule/export/billing?year=2026&month=7")

    assert response.status_code == 429
    assert response.json()["detail"]["code"] == "RATE_LIMITED"
    assert response.headers["retry-after"] == "173"
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


def test_billing_export_fails_closed_when_profile_revalidation_is_unavailable() -> None:
    cookie_session = {**MANAGER, "has_access_token": False, "has_refresh_token": False}

    with patch(
        "middleware.auth.session_manager.get_session",
        return_value=cookie_session,
    ), patch(
        "middleware.auth.Database.get_client",
        side_effect=RuntimeError("profile lookup unavailable"),
    ):
        response = client.get(
            "/api/schedule/export/billing?year=2026&month=7",
            cookies={"sl_academy_session": "test-session"},
        )

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "AUTH_PROFILE_LOOKUP_UNAVAILABLE"
    assert response.headers["retry-after"] == "30"
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


def test_billing_export_returns_a_centralized_500_without_file_headers() -> None:
    db = MagicMock()
    app.dependency_overrides[get_db] = lambda: db

    with patch("api.routes.schedule.ScheduleBillingExportService") as service_class:
        service_class.return_value.export.side_effect = RuntimeError("database failure")
        response = _billing_export_request("/api/schedule/export/billing?year=2026&month=7")

    assert response.status_code == 500
    assert response.json()["detail"]["code"] == "INTERNAL_ERROR"
    assert "content-disposition" not in response.headers
    assert "cache-control" not in response.headers


# ── Doctor agenda: date range and month calendar ─────────────────────────────


class _RecordingChain:
    """Chain that returns fixed rows while recording the filters it received."""

    def __init__(self, table: str, data: list[dict], calls: list[tuple]) -> None:
        self.table = table
        self.data = data
        self.calls = calls

    def _record(self, name, *args):
        self.calls.append((self.table, name, *args))
        return self

    def select(self, *args, **kwargs):
        return self._record("select", *args)

    def eq(self, *args, **kwargs):
        return self._record("eq", *args)

    def gte(self, *args, **kwargs):
        return self._record("gte", *args)

    def lte(self, *args, **kwargs):
        return self._record("lte", *args)

    def lt(self, *args, **kwargs):
        return self._record("lt", *args)

    def in_(self, *args, **kwargs):
        return self._record("in_", *args)

    def is_(self, *args, **kwargs):
        return self._record("is_", *args)

    def limit(self, *args, **kwargs):
        return self._record("limit", *args)

    def order(self, *args, **kwargs):
        return self._record("order", *args)

    def execute(self):
        response = MagicMock()
        response.data = self.data
        return response


def _recording_db(tables: dict[str, list[dict]]) -> tuple[MagicMock, list[tuple]]:
    calls: list[tuple] = []
    db = MagicMock()
    db.table.side_effect = lambda name: _RecordingChain(name, tables.get(name, []), calls)
    return db, calls


_AGENDA_SLOT = {
    "id": "50000000-0000-0000-0000-00000000000a",
    "schedule_id": "70000000-0000-0000-0000-00000000000a",
    "doctor_id": DOCTOR["user_id"],
    "team_id": "10000000-0000-0000-0000-000000000001",
    "slot_date": "2026-10-05",
    "shift": "morning",
    "notes": None,
    "created_at": "2026-09-01T12:00:00+00:00",
}


def test_my_shifts_accepts_an_explicit_range_and_filters_unpublished() -> None:
    db, calls = _recording_db({"schedule_slots": [_AGENDA_SLOT]})
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule/my-shifts?start=2026-10-01&end=2026-10-31", DOCTOR)

    assert response.status_code == 200
    assert [slot["id"] for slot in response.json()] == [_AGENDA_SLOT["id"]]
    assert ("schedule_slots", "gte", "slot_date", "2026-10-01") in calls
    assert ("schedule_slots", "lte", "slot_date", "2026-10-31") in calls
    # Without `!inner` PostgREST filters the embed, not the row, and drafts leak.
    assert any(call[1] == "select" and "schedules!inner" in call[2] for call in calls)
    assert ("schedule_slots", "eq", "schedules.status", "published") in calls


def test_my_shifts_without_range_still_returns_the_current_week() -> None:
    db, calls = _recording_db({"schedule_slots": []})
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule/my-shifts", DOCTOR)

    assert response.status_code == 200
    week_monday = date.today() - timedelta(days=date.today().weekday())
    assert ("schedule_slots", "gte", "slot_date", week_monday.isoformat()) in calls


def test_my_shifts_rejects_an_oversized_range() -> None:
    db, _ = _recording_db({"schedule_slots": []})
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule/my-shifts?start=2024-01-01&end=2026-12-31", DOCTOR)

    assert response.status_code == 400
    db.table.assert_not_called()


def test_month_scope_mine_bounds_the_calendar_month_for_the_caller() -> None:
    db, calls = _recording_db({"schedule_slots": [_AGENDA_SLOT]})
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule/month?year=2026&month=10", DOCTOR)

    assert response.status_code == 200
    assert ("schedule_slots", "gte", "slot_date", "2026-10-01") in calls
    assert ("schedule_slots", "lte", "slot_date", "2026-10-31") in calls
    assert ("schedule_slots", "eq", "doctor_id", DOCTOR["user_id"]) in calls


def test_month_scope_team_is_limited_to_the_doctors_active_teams() -> None:
    team_id = "10000000-0000-0000-0000-000000000001"
    db, calls = _recording_db(
        {
            "schedule_slots": [_AGENDA_SLOT],
            "doctor_team_assignments": [{"team_id": team_id}],
        }
    )
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule/month?year=2026&month=10&scope=team", DOCTOR)

    assert response.status_code == 200
    assert ("schedule_slots", "in_", "team_id", [team_id]) in calls
    # The team calendar shows colleagues, so it must not narrow to the caller.
    assert ("schedule_slots", "eq", "doctor_id", DOCTOR["user_id"]) not in calls


def test_month_team_lists_each_day_in_the_configured_shift_order() -> None:
    """User feedback: the team schedule must read Manhã, Tarde, Cinderela, Noite."""
    team_id = "10000000-0000-0000-0000-000000000001"
    shifts = [
        {"key": "morning", "position": 0},
        {"key": "afternoon", "position": 1},
        {"key": "cinderela", "position": 2},
        {"key": "night", "position": 3},
    ]
    inserted_out_of_order = [
        {**_AGENDA_SLOT, "id": f"50000000-0000-0000-0000-00000000000{i}", "shift": key}
        for i, key in enumerate(["night", "cinderela", "morning", "afternoon"], start=1)
    ]
    db, _ = _recording_db(
        {
            "schedule_slots": inserted_out_of_order,
            "doctor_team_assignments": [{"team_id": team_id}],
            "hospital_shifts": shifts,
        }
    )
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule/month?year=2026&month=10&scope=team", DOCTOR)

    assert response.status_code == 200
    assert [slot["shift_type"] for slot in response.json()] == [
        "morning",
        "afternoon",
        "cinderela",
        "night",
    ]


def test_month_scope_team_returns_empty_when_the_doctor_has_no_team() -> None:
    db, _ = _recording_db({"schedule_slots": [_AGENDA_SLOT], "doctor_team_assignments": []})
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule/month?year=2026&month=10&scope=team", DOCTOR)

    assert response.status_code == 200
    assert response.json() == []


# ── OSLO-29: the weekly view is the manager's draft workspace ────────────────


def test_weekly_schedule_is_forbidden_to_doctors_before_any_query() -> None:
    db, calls = _recording_db(
        {"schedules": [{"id": "70000000-0000-0000-0000-00000000000a", "status": "draft"}]}
    )
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule?week_start=2026-10-05", DOCTOR)

    assert response.status_code == 403
    # No read of the draft and, for a missing week, no INSERT attempt either.
    assert calls == []
    db.table.assert_not_called()


def test_weekly_schedule_is_forbidden_to_doctors_for_a_missing_week() -> None:
    db, calls = _recording_db({"schedules": []})
    app.dependency_overrides[get_current_user] = lambda: DOCTOR
    app.dependency_overrides[get_db] = lambda: db

    response = _authenticated_get("/api/schedule?week_start=2030-01-07", DOCTOR)

    assert response.status_code == 403
    assert not any(call[1] == "insert" for call in calls)
    db.table.assert_not_called()
