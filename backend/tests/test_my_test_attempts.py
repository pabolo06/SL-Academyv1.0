"""
OSLO-36 A: GET /api/test-attempts/mine returns the doctor's attempts in one call.

The doctor dashboard used to call /lessons/{id}/attempts once per lesson.

Coverage:
  - Only the current user's attempts, newest first, in a single query
  - Pages past the PostgREST 1000-row cap
  - Rows are converted exactly like the per-lesson route
  - Database failure -> generic 500
  - No session -> 401
"""

import os
import sys
from types import SimpleNamespace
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

with patch("core.database.Database") as _mock_db:
    _mock_db.get_client.return_value = MagicMock()
    _mock_db.get_anon_client.return_value = MagicMock()

    from fastapi.testclient import TestClient  # noqa: E402
    from main import app  # noqa: E402

from core.database import get_db  # noqa: E402
from utils.session import get_current_user  # noqa: E402

HOSP_ID = "00000000-0000-0000-0001-000000000001"
DOC_ID = "d0c00001-0000-0000-0000-000000000001"
OTHER_DOC_ID = "d0c00002-0000-0000-0000-000000000002"
LESSON_ID = "1e550001-0000-0000-0000-000000000001"

MOCK_DOCTOR = {
    "user_id": DOC_ID,
    "email": "doctor@test.com",
    "role": "doctor",
    "hospital_id": HOSP_ID,
    "created_at": "2026-01-01T00:00:00",
    "last_activity": "2026-01-01T00:00:00",
}

client = TestClient(app, raise_server_exceptions=False)


def _attempt(n: int, profile_id: str = DOC_ID, **overrides) -> dict:
    row = {
        "id": f"a0000000-0000-0000-0000-{n:012d}",
        "profile_id": profile_id,
        "lesson_id": LESSON_ID,
        "type": "post",
        "score": 80.0,
        "answers": {"q1": 1},
        "started_at": f"2026-10-01T00:00:{n % 60:02d}",
    }
    row.update(overrides)
    return row


class _Query:
    def __init__(self, db: "_FakeDb") -> None:
        self.db = db
        self.filters: dict = {}
        self.orders: list = []
        self.window = None

    def select(self, *_args, **_kwargs) -> "_Query":
        return self

    def eq(self, column: str, value) -> "_Query":
        self.filters[column] = value
        return self

    def order(self, column: str, desc: bool = False) -> "_Query":
        self.orders.append((column, desc))
        return self

    def range(self, start: int, end: int) -> "_Query":
        self.window = (start, end)
        return self

    def execute(self) -> SimpleNamespace:
        self.db.executed.append(self)
        rows = [
            row
            for row in self.db.rows
            if all(row.get(column) == value for column, value in self.filters.items())
        ]
        if self.window is not None:
            start, end = self.window
            rows = rows[start : end + 1]
        return SimpleNamespace(data=rows)


class _FakeDb:
    def __init__(self, rows: list) -> None:
        self.rows = rows
        self.tables: list = []
        self.executed: list = []

    def table(self, name: str) -> _Query:
        self.tables.append(name)
        return _Query(self)


def _auth_patches(user: dict):
    return [
        patch("middleware.auth.session_manager.get_session", return_value=None),
        patch(
            "middleware.auth.SessionValidationMiddleware._get_session_from_bearer",
            return_value=user,
        ),
    ]


def _get(path: str, db) -> object:
    app.dependency_overrides[get_current_user] = lambda: MOCK_DOCTOR
    app.dependency_overrides[get_db] = lambda: db
    patches = _auth_patches(MOCK_DOCTOR)
    with patches[0], patches[1]:
        return client.get(path)


class TestMyTestAttempts:
    def teardown_method(self) -> None:
        app.dependency_overrides.clear()

    def test_returns_only_current_user_attempts_in_one_query(self) -> None:
        db = _FakeDb([_attempt(1), _attempt(2, profile_id=OTHER_DOC_ID), _attempt(3)])

        resp = _get("/api/test-attempts/mine", db)

        assert resp.status_code == 200
        assert [row["id"] for row in resp.json()] == [
            _attempt(1)["id"],
            _attempt(3)["id"],
        ]
        assert db.tables == ["test_attempts"]
        assert len(db.executed) == 1
        query = db.executed[0]
        assert query.filters == {"profile_id": DOC_ID}
        assert query.orders == [("started_at", True), ("id", True)]
        assert query.window == (0, 999)

    def test_reads_every_page_past_the_postgrest_cap(self) -> None:
        db = _FakeDb([_attempt(n) for n in range(1005)])

        resp = _get("/api/test-attempts/mine", db)

        assert resp.status_code == 200
        assert len(resp.json()) == 1005
        assert [query.window for query in db.executed] == [(0, 999), (1000, 1999)]

    def test_rows_are_converted_like_the_per_lesson_route(self) -> None:
        legacy_row = _attempt(
            7,
            type=None,
            score=None,
            answers='{"q1": 2.0, "q2": null}',
            started_at="2026-10-02T10:00:00",
        )
        db = _FakeDb([legacy_row])

        mine = _get("/api/test-attempts/mine", db)
        per_lesson = _get(f"/api/test-attempts/lessons/{LESSON_ID}/attempts", db)

        assert mine.status_code == 200
        assert per_lesson.status_code == 200
        assert mine.json() == per_lesson.json()
        assert mine.json()[0]["answers"] == {"q1": 2}
        assert mine.json()[0]["type"] == "pre"
        assert mine.json()[0]["score"] == 0.0

    def test_database_failure_returns_generic_500(self) -> None:
        db = MagicMock()
        db.table.side_effect = RuntimeError("connection refused: db-host:5432")

        resp = _get("/api/test-attempts/mine", db)

        assert resp.status_code == 500
        assert "db-host" not in resp.text

    def test_requires_a_session(self) -> None:
        with patch("middleware.auth.session_manager.get_session", return_value=None):
            resp = client.get("/api/test-attempts/mine")

        assert resp.status_code == 401
