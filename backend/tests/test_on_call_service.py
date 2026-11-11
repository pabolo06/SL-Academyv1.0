"""
Tests for the on-call (sobreaviso) roster.

Coverage:
  - phone normalization into E.164, which is what makes tel:/wa.me links work
  - the period boundary in the hospital timezone (a 07h→07h sobreaviso queried
    at 06h59 and at 07h01)
  - specialties with no coverage still appear, so the doctor can tell "ninguém
    de sobreaviso" from "ninguém cadastrou"
  - roster window validation (inverted and absurdly long)
  - soft delete cascades from specialty to contacts and assignments
"""

from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from models.on_call import (
    OnCallAssignmentCreate,
    OnCallAssignmentsBulkCreate,
    OnCallContactCreate,
    normalize_phone,
)
from services.on_call_service import MAX_ROSTER_DAYS, OnCallService

HOSPITAL_ID = "11111111-1111-1111-1111-111111111111"
OTHER_HOSPITAL_ID = "22222222-2222-2222-2222-222222222222"
SPECIALTY_ID = "33333333-3333-3333-3333-333333333333"
CONTACT_ID = "44444444-4444-4444-4444-444444444444"
ASSIGNMENT_ID = "55555555-5555-5555-5555-555555555555"

SAO_PAULO = ZoneInfo("America/Sao_Paulo")


def _resolve(row: dict, field: str):
    value: object = row
    for part in field.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(part)
    return value


class _Chain:
    """Fake PostgREST chain that honours the filters the service relies on."""

    def __init__(self, rows: list[dict], sink: list[tuple]) -> None:
        self._rows = [dict(row) for row in rows]
        self._sink = sink

    def select(self, *args, **kwargs):
        return self

    def insert(self, payload, *args, **kwargs):
        self._sink.append(("insert", payload))
        inserted_rows = [dict(row) for row in payload] if isinstance(payload, list) else [dict(payload)]
        for row in inserted_rows:
            row.setdefault("id", ASSIGNMENT_ID)
        self._rows = inserted_rows
        return self

    def update(self, payload, *args, **kwargs):
        self._sink.append(("update", payload))
        self._rows = [{**row, **payload} for row in self._rows]
        return self

    def eq(self, field, value):
        self._rows = [r for r in self._rows if str(_resolve(r, field)) == str(value)]
        return self

    def lt(self, field, value):
        self._rows = [r for r in self._rows if str(_resolve(r, field)) < str(value)]
        return self

    def lte(self, field, value):
        self._rows = [r for r in self._rows if str(_resolve(r, field)) <= str(value)]
        return self

    def gt(self, field, value):
        self._rows = [r for r in self._rows if str(_resolve(r, field)) > str(value)]
        return self

    def is_(self, field, value):
        if value == "null":
            self._rows = [row for row in self._rows if _resolve(row, field) is None]
        return self

    def in_(self, field, values):
        allowed = {str(value) for value in values}
        self._rows = [row for row in self._rows if str(_resolve(row, field)) in allowed]
        return self

    def order(self, *args, **kwargs):
        return self

    def limit(self, *args, **kwargs):
        return self

    def execute(self):
        response = MagicMock()
        response.data = self._rows
        return response


def _db(tables: dict[str, list[dict]], sink: list[tuple] | None = None) -> MagicMock:
    # `sink if sink is not None` e não `sink or []`: a lista de writes começa
    # vazia, que é falsy, e o `or` a trocaria por outra lista, perdendo o registro.
    writes = sink if sink is not None else []
    db = MagicMock()
    db.table.side_effect = lambda name: _Chain(tables.get(name, []), writes)
    return db


def _specialty(name: str = "Pediatria", **overrides) -> dict:
    row = {
        "id": SPECIALTY_ID,
        "hospital_id": HOSPITAL_ID,
        "name": name,
        "position": 0,
        "is_active": True,
    }
    row.update(overrides)
    return row


def _contact(**overrides) -> dict:
    row = {
        "id": CONTACT_ID,
        "hospital_id": HOSPITAL_ID,
        "specialty_id": SPECIALTY_ID,
        "full_name": "Dra. Ana Pediatra",
        "phone": "+5511999998888",
        "crm": "CRM-SP 123456",
        "notes": None,
        "profile_id": None,
        "is_active": True,
    }
    row.update(overrides)
    return row


def _assignment(starts_at: str, ends_at: str, **overrides) -> dict:
    row = {
        "id": ASSIGNMENT_ID,
        "hospital_id": HOSPITAL_ID,
        "specialty_id": SPECIALTY_ID,
        "contact_id": CONTACT_ID,
        "starts_at": starts_at,
        "ends_at": ends_at,
        "notes": None,
    }
    row.update(overrides)
    return row


def _hospital_shift(index: int = 1, **overrides) -> dict:
    row = {
        "id": f"66666666-6666-6666-6666-{index:012d}",
        "hospital_id": HOSPITAL_ID,
        "start_time": "07:00:00",
        "end_time": "19:00:00",
        "is_active": True,
        "deleted_at": None,
    }
    row.update(overrides)
    return row


# ── Phone normalization ──────────────────────────────────────────────────────


class TestNormalizePhone:
    @pytest.mark.parametrize(
        "typed,expected",
        [
            ("(11) 99999-8888", "+5511999998888"),
            ("11999998888", "+5511999998888"),
            ("+55 11 99999-8888", "+5511999998888"),
            ("1133334444", "+551133334444"),  # fixo, 10 dígitos
            ("+1 202 555 0143", "+12025550143"),
        ],
    )
    def test_accepted_formats_become_e164(self, typed, expected):
        """O gestor transcreve a escala como recebeu; o link tel: exige E.164."""
        assert normalize_phone(typed) == expected

    @pytest.mark.parametrize("typed", ["", "   ", "abc", "+", "12"])
    def test_rejects_unusable_input(self, typed):
        with pytest.raises(ValueError):
            normalize_phone(typed)

    def test_contact_model_normalizes_on_create(self):
        payload = OnCallContactCreate(
            specialty_id=SPECIALTY_ID,
            full_name="  Dra. Ana  ",
            phone="(11) 99999-8888",
        )
        assert payload.phone == "+5511999998888"
        assert payload.full_name == "Dra. Ana"


# ── Period validation ────────────────────────────────────────────────────────


class TestAssignmentPeriod:
    def test_end_before_start_is_rejected(self):
        with pytest.raises(ValidationError):
            OnCallAssignmentCreate(
                contact_id=CONTACT_ID,
                starts_at=datetime(2026, 9, 20, 7, tzinfo=timezone.utc),
                ends_at=datetime(2026, 9, 20, 6, tzinfo=timezone.utc),
            )

    def test_twenty_four_hour_period_is_accepted(self):
        """07h→07h do dia seguinte é o formato mais comum de sobreaviso."""
        payload = OnCallAssignmentCreate(
            contact_id=CONTACT_ID,
            starts_at=datetime(2026, 9, 20, 7, tzinfo=SAO_PAULO),
            ends_at=datetime(2026, 9, 21, 7, tzinfo=SAO_PAULO),
        )
        assert payload.ends_at - payload.starts_at == timedelta(hours=24)


# ── /now boundary in the hospital timezone ───────────────────────────────────


class TestGetNow:
    def _service(self, assignments: list[dict], specialties: list[dict] | None = None):
        return OnCallService(
            db=_db(
                {
                    "hospitals": [{"timezone": "America/Sao_Paulo"}],
                    "on_call_specialties": (
                        specialties if specialties is not None else [_specialty()]
                    ),
                    "on_call_contacts": [_contact()],
                    "on_call_assignments": assignments,
                }
            ),
            admin_db=_db({}),
        )

    def test_covered_moment_returns_the_contact(self):
        # Sobreaviso de 20/09 07h a 21/09 07h, horário de São Paulo.
        service = self._service(
            [
                _assignment(
                    "2026-09-20T07:00:00-03:00",
                    "2026-09-21T07:00:00-03:00",
                )
            ]
        )

        result = service.get_now(
            hospital_id=HOSPITAL_ID,
            as_of=datetime(2026, 9, 20, 23, 30, tzinfo=SAO_PAULO),
        )

        entry = result["specialties"][0]
        assert entry["specialty_name"] == "Pediatria"
        assert len(entry["on_call"]) == 1
        assert entry["on_call"][0]["phone"] == "+5511999998888"
        assert result["timezone"] == "America/Sao_Paulo"

    def test_one_minute_before_start_has_no_coverage(self):
        service = self._service(
            [_assignment("2026-09-20T07:00:00-03:00", "2026-09-21T07:00:00-03:00")]
        )

        result = service.get_now(
            hospital_id=HOSPITAL_ID,
            as_of=datetime(2026, 9, 20, 6, 59, tzinfo=SAO_PAULO),
        )

        assert result["specialties"][0]["on_call"] == []

    def test_end_boundary_is_exclusive(self):
        """Às 07h em ponto quem entra é o próximo, não quem saiu."""
        service = self._service(
            [_assignment("2026-09-20T07:00:00-03:00", "2026-09-21T07:00:00-03:00")]
        )

        result = service.get_now(
            hospital_id=HOSPITAL_ID,
            as_of=datetime(2026, 9, 21, 7, 0, tzinfo=SAO_PAULO),
        )

        assert result["specialties"][0]["on_call"] == []

    def test_specialty_without_coverage_is_still_listed(self):
        """Distinguir 'ninguém de sobreaviso' de 'ninguém cadastrou a escala'."""
        service = self._service([], specialties=[_specialty(name="Ortopedia")])

        result = service.get_now(
            hospital_id=HOSPITAL_ID,
            as_of=datetime(2026, 9, 20, 12, tzinfo=SAO_PAULO),
        )

        assert len(result["specialties"]) == 1
        assert result["specialties"][0]["specialty_name"] == "Ortopedia"
        assert result["specialties"][0]["on_call"] == []


# ── Roster window ────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "contact_active,specialty_active",
    [(False, True), (True, False), (False, False), (True, True)],
)
def test_inactive_links_remain_visible_and_flagged_in_both_views(
    contact_active, specialty_active
):
    service = OnCallService(
        db=_db(
            {
                "hospitals": [{"timezone": "America/Sao_Paulo"}],
                "on_call_specialties": [_specialty(is_active=specialty_active)],
                "on_call_contacts": [_contact(is_active=contact_active)],
                "on_call_assignments": [
                    _assignment(
                        "2026-09-20T00:00:00+00:00", "2026-09-21T00:00:00+00:00"
                    )
                ],
            }
        ),
        admin_db=_db({}),
    )
    start = datetime(2026, 9, 20, tzinfo=timezone.utc)
    end = start + timedelta(days=1)
    roster = service.list_assignments(hospital_id=HOSPITAL_ID, start=start, end=end)
    now = service.get_now(hospital_id=HOSPITAL_ID, as_of=start + timedelta(hours=12))
    assert len(roster) == 1
    assert now["specialties"][0]["specialty_is_active"] is specialty_active
    assert now["specialties"][0]["on_call"] == roster
    assert roster[0]["contact_is_active"] is contact_active
    assert roster[0]["specialty_is_active"] is specialty_active


@pytest.mark.parametrize(
    "deleted_table", ["on_call_contacts", "on_call_specialties", "on_call_assignments"]
)
def test_soft_deleted_links_are_omitted_from_both_views(deleted_table):
    tables = {
        "hospitals": [{"timezone": "America/Sao_Paulo"}],
        "on_call_specialties": [_specialty(is_active=False)],
        "on_call_contacts": [_contact(is_active=False)],
        "on_call_assignments": [
            _assignment("2026-09-20T00:00:00+00:00", "2026-09-21T00:00:00+00:00")
        ],
    }
    tables[deleted_table][0]["deleted_at"] = "2026-09-19T00:00:00+00:00"
    service = OnCallService(db=_db(tables), admin_db=_db({}))
    start = datetime(2026, 9, 20, tzinfo=timezone.utc)
    assert (
        service.list_assignments(
            hospital_id=HOSPITAL_ID, start=start, end=start + timedelta(days=1)
        )
        == []
    )
    now = service.get_now(hospital_id=HOSPITAL_ID, as_of=start + timedelta(hours=12))
    assert all(entry["on_call"] == [] for entry in now["specialties"])


class TestListAssignments:
    def _service(self, assignments: list[dict]):
        return OnCallService(
            db=_db(
                {
                    "hospitals": [{"timezone": "America/Sao_Paulo"}],
                    "on_call_specialties": [_specialty()],
                    "on_call_contacts": [_contact()],
                    "on_call_assignments": assignments,
                }
            ),
            admin_db=_db({}),
        )

    def test_assignment_starting_before_the_window_still_shows(self):
        """Um sobreaviso de sexta a segunda precisa aparecer na consulta de sábado."""
        service = self._service(
            [_assignment("2026-09-18T07:00:00-03:00", "2026-09-21T07:00:00-03:00")]
        )

        result = service.list_assignments(
            hospital_id=HOSPITAL_ID,
            start=datetime(2026, 9, 19, 0, tzinfo=SAO_PAULO),
            end=datetime(2026, 9, 20, 0, tzinfo=SAO_PAULO),
        )

        assert len(result) == 1
        assert result[0]["contact_name"] == "Dra. Ana Pediatra"

    def test_inverted_window_is_rejected(self):
        service = self._service([])

        with pytest.raises(HTTPException) as exc:
            service.list_assignments(
                hospital_id=HOSPITAL_ID,
                start=datetime(2026, 9, 20, tzinfo=timezone.utc),
                end=datetime(2026, 9, 19, tzinfo=timezone.utc),
            )

        assert exc.value.status_code == 422

    def test_absurdly_long_window_is_rejected(self):
        """Erro de digitação no ano não pode virar varredura da tabela inteira."""
        service = self._service([])
        start = datetime(2026, 9, 20, tzinfo=timezone.utc)

        with pytest.raises(HTTPException) as exc:
            service.list_assignments(
                hospital_id=HOSPITAL_ID,
                start=start,
                end=start + timedelta(days=MAX_ROSTER_DAYS + 1),
            )

        assert exc.value.status_code == 422


# ── Tenant isolation ─────────────────────────────────────────────────────────


class TestTenantIsolation:
    def test_specialty_from_another_hospital_is_not_found(self):
        service = OnCallService(
            db=_db(
                {
                    "on_call_specialties": [
                        _specialty(hospital_id=OTHER_HOSPITAL_ID),
                    ]
                }
            ),
            admin_db=_db({}),
        )

        with pytest.raises(HTTPException) as exc:
            service.get_specialty_or_404(SPECIALTY_ID, HOSPITAL_ID)

        assert exc.value.status_code == 404

    def test_contact_from_another_hospital_is_not_found(self):
        service = OnCallService(
            db=_db({"on_call_contacts": [_contact(hospital_id=OTHER_HOSPITAL_ID)]}),
            admin_db=_db({}),
        )

        with pytest.raises(HTTPException) as exc:
            service.get_contact_or_404(CONTACT_ID, HOSPITAL_ID)

        assert exc.value.status_code == 404


# ── Bulk assignments ────────────────────────────────────────────────────────


class TestCreateAssignmentsBulk:
    def _payload(self, dates: list[date], shift_ids: list[str]) -> OnCallAssignmentsBulkCreate:
        return OnCallAssignmentsBulkCreate.model_validate(
            {
                "contact_id": CONTACT_ID,
                "dates": [assignment_date.isoformat() for assignment_date in dates],
                "shift_ids": shift_ids,
            }
        )

    def _service(
        self,
        shifts: list[dict],
        *,
        contact: dict | None = None,
        hospital_timezone: str | None = "America/Sao_Paulo",
        writes: list[tuple] | None = None,
    ) -> OnCallService:
        return OnCallService(
            db=_db(
                {
                    "hospitals": [{"timezone": hospital_timezone}],
                    "on_call_contacts": [_contact() if contact is None else contact],
                    "hospital_shifts": shifts,
                    "on_call_assignments": [],
                },
                writes,
            ),
            admin_db=_db({}),
        )

    def test_creates_one_assignment_with_derived_session_and_contact_fields(self):
        writes: list[tuple] = []
        shift = _hospital_shift()
        service = self._service([shift], writes=writes)

        created = service.create_assignments_bulk(
            HOSPITAL_ID,
            "77777777-7777-7777-7777-777777777777",
            self._payload([date(2026, 9, 20)], [shift["id"]]),
        )

        assert created == 1
        assert len(writes) == 1
        table, rows = writes[0]
        assert table == "insert"
        assert rows == [
            {
                "hospital_id": HOSPITAL_ID,
                "specialty_id": SPECIALTY_ID,
                "contact_id": CONTACT_ID,
                "starts_at": "2026-09-20T07:00:00-03:00",
                "ends_at": "2026-09-20T19:00:00-03:00",
                "notes": None,
                "created_by": "77777777-7777-7777-7777-777777777777",
            }
        ]

    def test_bulk_insert_uses_only_the_injected_rls_client(self):
        writes: list[tuple] = []
        shift = _hospital_shift()
        db = _db(
            {
                "hospitals": [{"timezone": "America/Sao_Paulo"}],
                "on_call_contacts": [_contact()],
                "hospital_shifts": [shift],
                "on_call_assignments": [],
            },
            writes,
        )
        admin_db = MagicMock()
        service = OnCallService(db=db, admin_db=admin_db)

        created = service.create_assignments_bulk(
            HOSPITAL_ID,
            "77777777-7777-7777-7777-777777777777",
            self._payload([date(2026, 9, 20)], [shift["id"]]),
        )

        assert created == 1
        assert len(writes) == 1
        admin_db.table.assert_not_called()

    def test_existing_individual_assignment_creation_keeps_its_contract(self):
        writes: list[tuple] = []
        service = OnCallService(
            db=_db(
                {
                    "on_call_contacts": [_contact()],
                    "on_call_specialties": [_specialty()],
                    "on_call_assignments": [],
                },
                writes,
            ),
            admin_db=_db({}),
        )

        created = service.create_assignment(
            hospital_id=HOSPITAL_ID,
            actor_id="77777777-7777-7777-7777-777777777777",
            payload=OnCallAssignmentCreate(
                contact_id=CONTACT_ID,
                starts_at=datetime(2026, 9, 20, 7, tzinfo=SAO_PAULO),
                ends_at=datetime(2026, 9, 20, 19, tzinfo=SAO_PAULO),
                notes="Cobertura regular",
            ),
        )

        assert created["contact_id"] == CONTACT_ID
        assert created["specialty_id"] == SPECIALTY_ID
        assert writes == [
            (
                "insert",
                {
                    "hospital_id": HOSPITAL_ID,
                    "specialty_id": SPECIALTY_ID,
                    "contact_id": CONTACT_ID,
                    "starts_at": "2026-09-20T07:00:00-03:00",
                    "ends_at": "2026-09-20T19:00:00-03:00",
                    "notes": "Cobertura regular",
                    "created_by": "77777777-7777-7777-7777-777777777777",
                },
            )
        ]

    def test_creates_dates_then_shift_ids_in_one_insert_and_allows_overlap(self):
        writes: list[tuple] = []
        day_shift = _hospital_shift(1, start_time="07:00:00", end_time="19:00:00")
        overlapping_shift = _hospital_shift(2, start_time="12:00:00", end_time="22:00:00")
        service = self._service([day_shift, overlapping_shift], writes=writes)

        created = service.create_assignments_bulk(
            HOSPITAL_ID,
            "77777777-7777-7777-7777-777777777777",
            self._payload(
                [date(2026, 9, 20), date(2026, 9, 21)],
                [day_shift["id"], overlapping_shift["id"]],
            ),
        )

        assert created == 4
        rows = writes[0][1]
        assert [(row["starts_at"], row["ends_at"]) for row in rows] == [
            ("2026-09-20T07:00:00-03:00", "2026-09-20T19:00:00-03:00"),
            ("2026-09-20T12:00:00-03:00", "2026-09-20T22:00:00-03:00"),
            ("2026-09-21T07:00:00-03:00", "2026-09-21T19:00:00-03:00"),
            ("2026-09-21T12:00:00-03:00", "2026-09-21T22:00:00-03:00"),
        ]

    def test_night_shift_ends_on_the_following_day(self):
        writes: list[tuple] = []
        shift = _hospital_shift(start_time="22:00:00", end_time="06:00:00")
        service = self._service([shift], writes=writes)

        service.create_assignments_bulk(
            HOSPITAL_ID,
            "77777777-7777-7777-7777-777777777777",
            self._payload([date(2026, 9, 20)], [shift["id"]]),
        )

        row = writes[0][1][0]
        assert row["starts_at"] == "2026-09-20T22:00:00-03:00"
        assert row["ends_at"] == "2026-09-21T06:00:00-03:00"

    @pytest.mark.parametrize("hospital_timezone", [None, "Invalid/Timezone"])
    def test_uses_sao_paulo_when_hospital_timezone_is_missing_or_invalid(self, hospital_timezone):
        writes: list[tuple] = []
        shift = _hospital_shift()
        service = self._service([shift], hospital_timezone=hospital_timezone, writes=writes)

        service.create_assignments_bulk(
            HOSPITAL_ID,
            "77777777-7777-7777-7777-777777777777",
            self._payload([date(2026, 9, 20)], [shift["id"]]),
        )

        assert writes[0][1][0]["starts_at"].endswith("-03:00")

    @pytest.mark.parametrize("count", [93, 248])
    def test_accepts_large_valid_batches_in_one_insert(self, count):
        writes: list[tuple] = []
        shifts = [_hospital_shift(index) for index in range(1, count + 1)]
        service = self._service(shifts, writes=writes)

        created = service.create_assignments_bulk(
            HOSPITAL_ID,
            "77777777-7777-7777-7777-777777777777",
            self._payload([date(2026, 9, 20)], [shift["id"] for shift in shifts]),
        )

        assert created == count
        assert len(writes) == 1
        assert len(writes[0][1]) == count

    def test_rejects_251_combinations_before_any_query_or_insert(self):
        db = MagicMock()
        service = OnCallService(db=db, admin_db=MagicMock())
        payload = self._payload(
            [date(2026, 9, 20)],
            [f"88888888-8888-8888-8888-{index:012d}" for index in range(251)],
        )

        with pytest.raises(HTTPException) as exc:
            service.create_assignments_bulk(HOSPITAL_ID, "actor", payload)

        assert exc.value.status_code == 422
        assert exc.value.detail["code"] == "REQUEST_VALIDATION_ERROR"
        assert "250 combinações" in exc.value.detail["message"]
        db.table.assert_not_called()

    @pytest.mark.parametrize(
        "contact,shifts",
        [
            (_contact(is_active=False), [_hospital_shift()]),
            (_contact(deleted_at="2026-09-01T00:00:00+00:00"), [_hospital_shift()]),
            (_contact(hospital_id=OTHER_HOSPITAL_ID), [_hospital_shift()]),
            (_contact(), [_hospital_shift(is_active=False)]),
            (_contact(), [_hospital_shift(hospital_id=OTHER_HOSPITAL_ID)]),
        ],
    )
    def test_rejects_invalid_contact_or_shift_before_insert(self, contact, shifts):
        writes: list[tuple] = []
        service = self._service(shifts, contact=contact, writes=writes)

        with pytest.raises(HTTPException) as exc:
            service.create_assignments_bulk(
                HOSPITAL_ID,
                "77777777-7777-7777-7777-777777777777",
                self._payload([date(2026, 9, 20)], [shifts[0]["id"]]),
            )

        assert exc.value.status_code == 404
        assert writes == []

    def test_rejects_missing_contact_before_insert(self):
        writes: list[tuple] = []
        shift = _hospital_shift()
        service = OnCallService(
            db=_db(
                {
                    "hospitals": [{"timezone": "America/Sao_Paulo"}],
                    "on_call_contacts": [],
                    "hospital_shifts": [shift],
                    "on_call_assignments": [],
                },
                writes,
            ),
            admin_db=MagicMock(),
        )

        with pytest.raises(HTTPException) as exc:
            service.create_assignments_bulk(
                HOSPITAL_ID,
                "77777777-7777-7777-7777-777777777777",
                self._payload([date(2026, 9, 20)], [shift["id"]]),
            )

        assert exc.value.status_code == 404
        assert writes == []


# ── Soft delete cascade ──────────────────────────────────────────────────────


class TestDeleteSpecialty:
    def test_delete_cascades_to_contacts_and_assignments(self):
        """A FK é ON DELETE CASCADE, que não dispara em soft delete.

        Sem a cascata explícita, o contato e a escala ficariam órfãos e ainda
        visíveis na tela do plantonista.
        """
        writes: list[tuple] = []
        tables = {
            "on_call_specialties": [_specialty()],
            "on_call_contacts": [_contact()],
            "on_call_assignments": [
                _assignment("2026-09-20T07:00:00-03:00", "2026-09-21T07:00:00-03:00")
            ],
        }
        admin = _db(tables, writes)
        service = OnCallService(db=_db(tables), admin_db=admin)

        service.delete_specialty(SPECIALTY_ID, HOSPITAL_ID)

        assert len(writes) == 3
        assert all(payload.get("deleted_at") for _, payload in writes)
