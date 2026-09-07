"""
Tests for the external calendar (.ics) subscription.

Coverage:
  - the token is persisted only as a SHA-256 hash
  - issuing a token rotates (revokes) the previous one
  - revoked and unknown tokens both resolve to nothing
  - .ics events use the hospital's configured shift hours, converted to UTC
  - shifts that cross midnight end on the following day
  - RFC 5545 escaping of user-supplied text
  - the public feed prefix does not expose token management
"""

from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

from services.calendar_feed_service import CalendarFeedService, hash_token

HOSPITAL_ID = "11111111-1111-1111-1111-111111111111"
DOCTOR_ID = "33333333-3333-3333-3333-333333333333"
SAO_PAULO = ZoneInfo("America/Sao_Paulo")


def _resolve(row: dict, field: str):
    value: object = row
    for part in field.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(part)
    return value


class _StatefulChain:
    """Mutates the backing store so token rotation is observable across calls."""

    def __init__(self, store: dict, table: str) -> None:
        self._store = store
        self._table = table
        self._rows = list(store.setdefault(table, []))
        self._pending = None

    def select(self, *args, **kwargs):
        return self

    def insert(self, payload, *args, **kwargs):
        row = {"id": f"tok-{len(self._store[self._table])}", **payload}
        self._store[self._table].append(row)
        self._rows = [row]
        return self

    def update(self, payload, *args, **kwargs):
        self._pending = payload
        return self

    def eq(self, field, value):
        self._rows = [r for r in self._rows if str(_resolve(r, field)) == str(value)]
        return self

    def gte(self, field, value):
        self._rows = [r for r in self._rows if str(_resolve(r, field) or "") >= str(value)]
        return self

    def lte(self, field, value):
        self._rows = [r for r in self._rows if str(_resolve(r, field) or "") <= str(value)]
        return self

    def in_(self, field, values):
        allowed = {str(v) for v in values}
        self._rows = [r for r in self._rows if str(_resolve(r, field)) in allowed]
        return self

    def is_(self, field, _value):
        # Only ever called as .is_(field, "null") in this codebase.
        self._rows = [r for r in self._rows if r.get(field) is None]
        return self

    def order(self, *args, **kwargs):
        return self

    def limit(self, *args, **kwargs):
        return self

    def execute(self):
        if self._pending is not None:
            for row in self._rows:
                row.update(self._pending)
            self._pending = None
        response = MagicMock()
        response.data = self._rows
        return response


def _db(store: dict) -> MagicMock:
    db = MagicMock()
    db.table.side_effect = lambda name: _StatefulChain(store, name)
    return db


def _store(**tables) -> dict:
    base = {
        "calendar_feed_tokens": [],
        "schedule_slots": [],
        "hospital_shifts": [],
        "hospital_teams": [],
    }
    base.update(tables)
    return base


def _shift(key: str, label: str, start: str, end: str) -> dict:
    return {
        "id": f"shift-{key}",
        "hospital_id": HOSPITAL_ID,
        "key": key,
        "label": label,
        "start_time": start,
        "end_time": end,
        "color": "amber",
        "position": 0,
        "is_active": True,
    }


def _slot(slot_date: str, shift: str, **overrides) -> dict:
    row = {
        "id": f"slot-{slot_date}-{shift}",
        "doctor_id": DOCTOR_ID,
        "slot_date": slot_date,
        "shift": shift,
        "notes": None,
        "team_id": None,
        "schedules": {"hospital_id": HOSPITAL_ID, "status": "published"},
    }
    row.update(overrides)
    return row


def _events(ics: str) -> list[dict]:
    """Parse the generated calendar into a list of property dicts per VEVENT."""
    events: list[dict] = []
    current: dict | None = None
    for line in ics.split("\r\n"):
        if line == "BEGIN:VEVENT":
            current = {}
        elif line == "END:VEVENT":
            events.append(current or {})
            current = None
        elif current is not None and ":" in line:
            key, _, value = line.partition(":")
            current[key] = value
    return events


# ── Token lifecycle ──────────────────────────────────────────────────────────


class TestTokenLifecycle:
    def test_plaintext_token_is_never_persisted(self):
        store = _store()
        token = CalendarFeedService(db=_db(store)).issue_token(
            hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID
        )

        rows = store["calendar_feed_tokens"]
        assert len(rows) == 1
        assert rows[0]["token_hash"] == hash_token(token)
        assert token not in str(rows[0])

    def test_issuing_again_revokes_the_previous_token(self):
        store = _store()
        db = _db(store)
        service = CalendarFeedService(db=db)

        first = service.issue_token(hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID)
        second = service.issue_token(hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID)

        assert first != second
        assert service.resolve_token(first) is None, "old link must stop working"
        assert service.resolve_token(second) is not None

    def test_revoked_token_stops_resolving(self):
        store = _store()
        service = CalendarFeedService(db=_db(store))
        token = service.issue_token(hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID)

        service.revoke_token(hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID)

        assert service.resolve_token(token) is None

    def test_unknown_token_resolves_to_nothing(self):
        service = CalendarFeedService(db=_db(_store()))

        assert service.resolve_token("not-a-real-token") is None

    def test_revoke_is_idempotent(self):
        store = _store()
        service = CalendarFeedService(db=_db(store))
        service.issue_token(hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID)

        assert service.revoke_token(hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID) is True
        assert service.revoke_token(hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID) is False


# ── ICS generation ───────────────────────────────────────────────────────────


class TestIcsGeneration:
    def _build(self, store: dict) -> str:
        return CalendarFeedService(db=_db(store)).build_ics(
            hospital_id=HOSPITAL_ID, doctor_id=DOCTOR_ID, timezone_info=SAO_PAULO
        )

    def _future(self, days: int = 3) -> str:
        return (datetime.now(timezone.utc).date() + timedelta(days=days)).isoformat()

    def test_event_uses_configured_hours_converted_to_utc(self):
        slot_date = self._future()
        ics = self._build(
            _store(
                hospital_shifts=[_shift("morning", "Manhã", "06:00:00", "14:00:00")],
                schedule_slots=[_slot(slot_date, "morning")],
            )
        )

        event = _events(ics)[0]
        # America/Sao_Paulo é UTC-3: 06:00 local = 09:00Z, 14:00 local = 17:00Z.
        assert event["DTSTART"] == f"{slot_date.replace('-', '')}T090000Z"
        assert event["DTEND"] == f"{slot_date.replace('-', '')}T170000Z"

    def test_overnight_shift_ends_on_the_next_day(self):
        slot_date = self._future()
        next_day = (datetime.fromisoformat(slot_date).date() + timedelta(days=1)).isoformat()
        ics = self._build(
            _store(
                hospital_shifts=[_shift("night", "Noite", "22:00:00", "06:00:00")],
                schedule_slots=[_slot(slot_date, "night")],
            )
        )

        event = _events(ics)[0]
        # 22:00 local vira 01:00Z do dia seguinte; o fim é 06:00 local do dia+1.
        assert event["DTSTART"] == f"{next_day.replace('-', '')}T010000Z"
        assert event["DTEND"] == f"{next_day.replace('-', '')}T090000Z"

    def test_half_hour_start_is_preserved(self):
        slot_date = self._future()
        ics = self._build(
            _store(
                hospital_shifts=[_shift("p12", "Plantão 12h", "06:30:00", "18:30:00")],
                schedule_slots=[_slot(slot_date, "p12")],
            )
        )

        event = _events(ics)[0]
        assert event["DTSTART"] == f"{slot_date.replace('-', '')}T093000Z"

    def test_summary_uses_the_configured_label(self):
        slot_date = self._future()
        ics = self._build(
            _store(
                hospital_shifts=[_shift("p12", "Plantão 12h", "07:00:00", "19:00:00")],
                schedule_slots=[_slot(slot_date, "p12")],
            )
        )

        assert _events(ics)[0]["SUMMARY"] == "Plantão 12h"

    def test_special_characters_are_escaped(self):
        slot_date = self._future()
        ics = self._build(
            _store(
                hospital_shifts=[_shift("morning", "Manhã", "06:00:00", "14:00:00")],
                schedule_slots=[_slot(slot_date, "morning", notes="Levar EPI; sala 3, ala B")],
            )
        )

        # RFC 5545: ';' e ',' precisam de escape para não virar separador de campo.
        assert "DESCRIPTION:Levar EPI\\; sala 3\\, ala B" in ics

    def test_calendar_envelope_is_well_formed(self):
        ics = self._build(_store())

        assert ics.startswith("BEGIN:VCALENDAR\r\n")
        assert ics.endswith("END:VCALENDAR\r\n")
        assert "VERSION:2.0" in ics
        # Sem eventos, mas ainda um calendário válido para o cliente assinar.
        assert _events(ics) == []

    def test_unconfigured_shift_still_produces_an_event(self):
        slot_date = self._future()
        ics = self._build(
            _store(
                hospital_shifts=[],
                # Turno em texto livre gravado pelo rostering por IA.
                schedule_slots=[_slot(slot_date, "plantão")],
            )
        )

        events = _events(ics)
        assert len(events) == 1, "o médico não pode perder um plantão do calendário"


# ── Route isolation ──────────────────────────────────────────────────────────


class TestPublicPrefixIsolation:
    def test_only_the_feed_is_public(self):
        from middleware.auth import SessionValidationMiddleware

        middleware = SessionValidationMiddleware.__new__(SessionValidationMiddleware)

        assert middleware._is_public_route("/api/calendar/sometoken.ics") is True
        # Emitir e revogar precisam continuar exigindo sessão; se algum dia forem
        # movidos para baixo de /api/calendar/, este teste quebra.
        assert middleware._is_public_route("/api/schedule/calendar-token") is False
        assert middleware._is_public_route("/api/schedule/shifts") is False


# ── Rate limiting ────────────────────────────────────────────────────────────


class TestFeedRateLimitIsPerToken:
    def test_bucket_is_keyed_by_token_and_not_by_ip(self):
        """
        The feed is fetched through the frontend proxy, so every calendar client
        looks like the same IP to the backend (`_get_client_ip` reads the last
        X-Forwarded-For entry). Keying the quota by IP would let one doctor's
        calendar app exhaust the budget for the whole hospital.
        """
        import asyncio
        from unittest.mock import AsyncMock, patch

        from api.routes import calendar as calendar_routes

        checker = AsyncMock(return_value=(True, 0))
        with patch.object(calendar_routes.rate_limiter, "check_rate_limit", checker):
            asyncio.run(calendar_routes._enforce_token_rate_limit("tok-1"))
            asyncio.run(calendar_routes._enforce_token_rate_limit("tok-2"))

        identifiers = [call.kwargs["identifier"] for call in checker.await_args_list]
        assert identifiers == ["calendar_feed:tok-1", "calendar_feed:tok-2"]

    def test_exhausted_token_bucket_returns_429_with_retry_after(self):
        import asyncio
        from unittest.mock import AsyncMock, patch

        import pytest
        from fastapi import HTTPException

        from api.routes import calendar as calendar_routes

        checker = AsyncMock(return_value=(False, 900))
        with patch.object(calendar_routes.rate_limiter, "check_rate_limit", checker):
            with pytest.raises(HTTPException) as excinfo:
                asyncio.run(calendar_routes._enforce_token_rate_limit("tok-1"))

        assert excinfo.value.status_code == 429
        assert excinfo.value.headers["Retry-After"] == "900"
