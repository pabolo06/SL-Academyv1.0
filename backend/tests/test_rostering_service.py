"""
Unit tests for RosteringService.
All Supabase DB calls are mocked — no network access required.

Each test uses mock_db.table.side_effect as a list so that sequential
.table('x') calls return independent mocks with exactly the right chain.
Patch target: `core.database.Database`.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from unittest.mock import MagicMock, patch  # noqa: E402

import pytest  # noqa: E402


def _clear_service():
    """Remove cached rostering_service module so patch takes effect."""
    for key in list(sys.modules.keys()):
        if "rostering_service" in key:
            del sys.modules[key]


def _mk_exec(data):
    """Return a MagicMock whose .data attribute equals `data`."""
    m = MagicMock()
    m.data = data
    return m


# ── Chain builders ──────────────────────────────────────────────────────────


def _recording_table(data, calls: list):
    """Any-order query chain that records (method, *args) and returns `data`."""
    t = MagicMock()
    for method in ("select", "eq", "gte", "lte", "order"):
        getattr(t, method).side_effect = (
            lambda *args, _m=method, **kwargs: calls.append((_m, *args)) or t
        )
    t.execute.return_value = _mk_exec(data)
    return t


def _table_select_eq_eq_is_exec(data):
    """Chain: .select().eq().eq().is_().execute()"""
    t = MagicMock()
    ex = _mk_exec(data)
    (
        t.select.return_value.eq.return_value.eq.return_value.is_.return_value.execute.return_value
    ) = ex
    return t


def _table_select_eq_eq_exec(data):
    """Chain: .select().eq().eq().execute()"""
    t = MagicMock()
    ex = _mk_exec(data)
    (t.select.return_value.eq.return_value.eq.return_value.execute.return_value) = ex
    return t


def _table_select_eq_eq_eq_order_exec(data):
    """Chain: .select().eq().eq().eq().order().execute()  (status-filtered swaps)"""
    t = MagicMock()
    ex = _mk_exec(data)
    (
        t.select.return_value.eq.return_value.eq.return_value.eq.return_value.order.return_value.execute.return_value
    ) = ex
    return t


def _table_select_eq_single(data):
    """Chain: .select().eq().single().execute()"""
    t = MagicMock()
    ex = _mk_exec(data)
    (
        t.select.return_value.eq.return_value.single.return_value.execute.return_value
    ) = ex
    return t


def _table_select_eq_is_single(data):
    """Chain: .select().eq().is_().single().execute()  (tracks lookup)"""
    t = MagicMock()
    ex = _mk_exec(data)
    (
        t.select.return_value.eq.return_value.is_.return_value.single.return_value.execute.return_value
    ) = ex
    return t


def _table_select_eq_is_exec(data):
    """Chain: .select().eq().is_().execute()  (lessons lookup)"""
    t = MagicMock()
    ex = _mk_exec(data)
    (t.select.return_value.eq.return_value.is_.return_value.execute.return_value) = ex
    return t


def _table_select_eq_eq_in_exec(data):
    """Chain: .select().eq().eq().in_().execute()  (test_attempts)"""
    t = MagicMock()
    ex = _mk_exec(data)
    (
        t.select.return_value.eq.return_value.eq.return_value.in_.return_value.execute.return_value
    ) = ex
    return t


def _table_insert_exec(data):
    """Chain: .insert().execute()"""
    t = MagicMock()
    ex = _mk_exec(data)
    t.insert.return_value.execute.return_value = ex
    return t


def _table_select_eq_eq_order_exec(data):
    """Chain: .select().eq().eq().order().execute()  (swap requests, status=all)"""
    t = MagicMock()
    ex = _mk_exec(data)
    (
        t.select.return_value.eq.return_value.eq.return_value.order.return_value.execute.return_value
    ) = ex
    return t


# ── Tests ───────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_get_doctor_schedule_valid():
    """get_doctor_schedule returns a formatted list of slots."""
    raw = [
        {
            "id": "slot-abc",
            "slot_date": "2026-05-01",
            "shift": "morning",
            "notes": None,
            "schedules": {
                "week_start": "2026-04-28",
                "status": "published",
                "hospital_id": "hosp-1",
            },
        }
    ]
    calls: list = []
    mock_db = MagicMock()
    mock_db.table.side_effect = [_recording_table(raw, calls)]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.get_doctor_schedule("doc-1", "2026-05-01", "2026-05-31")

    assert len(result) == 1
    assert result[0]["slot_id"] == "slot-abc"
    assert result[0]["slot_date"] == "2026-05-01"
    assert result[0]["shift"] == "morning"
    assert result[0]["notes"] is None
    assert result[0]["week_start"] == "2026-04-28"
    mock_db.table.assert_any_call("schedule_slots")
    # Service role ignores RLS: the published filter must be in the query, on
    # an `!inner` embed so it drops the slot row and not just the embed.
    assert any(c[0] == "select" and "schedules!inner" in c[1] for c in calls)
    assert ("eq", "schedules.status", "published") in calls
    assert ("eq", "schedules.hospital_id", "hosp-1") in calls


@pytest.mark.asyncio
async def test_get_doctor_schedule_empty():
    """get_doctor_schedule returns empty list when no slots."""
    mock_db = MagicMock()
    mock_db.table.side_effect = [_recording_table([], [])]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.get_doctor_schedule("doc-1", "2026-05-01", "2026-05-31")

    assert result == []


@pytest.mark.asyncio
async def test_get_doctor_schedule_drops_draft_rows_even_if_returned():
    """Second line of defence: a draft row that slips through is not returned."""
    raw = [
        {
            "id": "slot-draft",
            "slot_date": "2026-05-02",
            "shift": "night",
            "notes": None,
            "schedules": {
                "week_start": "2026-04-28",
                "status": "draft",
                "hospital_id": "hosp-1",
            },
        }
    ]
    mock_db = MagicMock()
    mock_db.table.side_effect = [_recording_table(raw, [])]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.get_doctor_schedule("doc-1", "2026-05-01", "2026-05-31")

    assert result == []


@pytest.mark.asyncio
async def test_get_doctor_schedule_include_drafts_keeps_manager_view():
    """Managers (include_drafts) see draft weeks and no status filter is applied."""
    raw = [
        {
            "id": "slot-draft",
            "slot_date": "2026-05-02",
            "shift": "night",
            "notes": None,
            "schedules": {
                "week_start": "2026-04-28",
                "status": "draft",
                "hospital_id": "hosp-1",
            },
        }
    ]
    calls: list = []
    mock_db = MagicMock()
    mock_db.table.side_effect = [_recording_table(raw, calls)]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="mgr-1")
        result = await service.get_doctor_schedule(
            "doc-1", "2026-05-01", "2026-05-31", include_drafts=True
        )

    assert [row["slot_id"] for row in result] == ["slot-draft"]
    assert not any(c[:2] == ("eq", "schedules.status") for c in calls)


@pytest.mark.asyncio
async def test_get_available_doctors_valid():
    """get_available_doctors returns doctors who are not already scheduled."""
    # Table call order:
    # 1. profiles — .select().eq().eq().is_().execute()
    # 2. schedule_slots (busy) — .select().eq().eq().execute()
    # 3. schedule_slots (credential track) — .select().eq().eq().execute()
    all_docs = [
        {"id": "doc-1", "full_name": "Dr. Alpha", "email": "alpha@test.com"},
        {"id": "doc-2", "full_name": "Dr. Beta", "email": "beta@test.com"},
    ]
    busy_slots = [{"doctor_id": "doc-1", "schedules": {"hospital_id": "hosp-1"}}]
    cred_slots = [{"schedules": {"required_track_id": None}}]

    mock_db = MagicMock()
    mock_db.table.side_effect = [
        _table_select_eq_eq_is_exec(all_docs),
        _table_select_eq_eq_exec(busy_slots),
        _table_select_eq_eq_exec(cred_slots),
    ]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.get_available_doctors("2026-05-01", "morning")

    doctor_ids = [d["doctor_id"] for d in result]
    assert "doc-2" in doctor_ids
    assert "doc-1" not in doctor_ids


@pytest.mark.asyncio
async def test_get_available_doctors_filters_scheduled():
    """get_available_doctors excludes all doctors already scheduled."""
    all_docs = [{"id": "doc-1", "full_name": "Dr. Alpha", "email": "alpha@test.com"}]
    busy_slots = [{"doctor_id": "doc-1", "schedules": {"hospital_id": "hosp-1"}}]

    mock_db = MagicMock()
    mock_db.table.side_effect = [
        _table_select_eq_eq_is_exec(all_docs),
        _table_select_eq_eq_exec(busy_slots),
        _table_select_eq_eq_exec([]),  # no cred track needed
    ]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.get_available_doctors("2026-05-01", "morning")

    assert result == []


@pytest.mark.asyncio
async def test_request_shift_swap_valid():
    """request_shift_swap creates a swap and returns swap_request_id."""
    # Table call order:
    # 1. schedule_slots — slot lookup (.select().eq().single().execute())
    # 2. schedule_slots — full slot for cred check (.select().eq().single().execute())
    # 3. shift_swap_requests — existing pending (.select().eq().eq().execute())
    # 4. shift_swap_requests — insert (.insert().execute())
    slot_data = {
        "id": "slot-1",
        "doctor_id": "doc-1",
        "schedules": {"hospital_id": "hosp-1"},
    }
    slot_full = {"schedules": {"id": "sched-1", "required_track_id": None}}

    mock_db = MagicMock()
    mock_db.table.side_effect = [
        _table_select_eq_single(slot_data),
        _table_select_eq_single(slot_full),
        _table_select_eq_eq_exec([]),  # no existing pending swap
        _table_insert_exec([{"id": "swap-req-1"}]),
    ]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.request_shift_swap(
            requester_id="doc-1",
            slot_id="slot-1",
            target_doctor_id="doc-2",
            reason="Family emergency",
        )

    assert result.get("swap_request_id") == "swap-req-1"
    assert result.get("status") == "PENDING_MANAGER"
    assert "error" not in result
    mock_db.table.assert_any_call("schedule_slots")


@pytest.mark.asyncio
async def test_request_shift_swap_invalid_slot():
    """request_shift_swap returns error when slot doesn't belong to requester."""
    slot_data = {
        "id": "slot-1",
        "doctor_id": "doc-99",
        "schedules": {"hospital_id": "hosp-1"},
    }

    mock_db = MagicMock()
    mock_db.table.side_effect = [_table_select_eq_single(slot_data)]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.request_shift_swap(
            requester_id="doc-1",
            slot_id="slot-1",
            target_doctor_id="doc-2",
        )

    assert "error" in result
    assert "own slots" in result["error"]


@pytest.mark.asyncio
async def test_request_shift_swap_duplicate_pending():
    """request_shift_swap returns error when a pending swap already exists."""
    slot_data = {
        "id": "slot-1",
        "doctor_id": "doc-1",
        "schedules": {"hospital_id": "hosp-1"},
    }
    slot_full = {"schedules": {"id": "sched-1", "required_track_id": None}}

    mock_db = MagicMock()
    mock_db.table.side_effect = [
        _table_select_eq_single(slot_data),
        _table_select_eq_single(slot_full),
        _table_select_eq_eq_exec([{"id": "old-swap-1"}]),  # duplicate pending
    ]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.request_shift_swap(
            requester_id="doc-1",
            slot_id="slot-1",
            target_doctor_id="doc-2",
        )

    assert "error" in result
    assert "pending" in result["error"].lower()


@pytest.mark.asyncio
async def test_get_swap_requests_all():
    """get_swap_requests returns all requests (status='all')."""
    # Chain: .select().eq().eq().order().execute()
    swaps = [
        {
            "id": "sw-1",
            "status": "pending",
            "reason": None,
            "created_at": "2026-05-01T00:00:00",
            "target_id": "doc-2",
            "slot_id": "slot-1",
        },
        {
            "id": "sw-2",
            "status": "approved",
            "reason": "ok",
            "created_at": "2026-04-28T00:00:00",
            "target_id": "doc-3",
            "slot_id": "slot-2",
        },
    ]

    mock_db = MagicMock()
    mock_db.table.side_effect = [_table_select_eq_eq_order_exec(swaps)]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.get_swap_requests("doc-1", status="all")

    assert len(result) == 2
    assert result[0]["id"] == "sw-1"
    assert result[1]["id"] == "sw-2"
    mock_db.table.assert_any_call("shift_swap_requests")


@pytest.mark.asyncio
async def test_get_swap_requests_filtered():
    """get_swap_requests filters by status when status != 'all'."""
    # Chain adds one extra .eq() for status: .select().eq().eq().eq().order().execute()
    swaps = [
        {
            "id": "sw-1",
            "status": "pending",
            "reason": None,
            "created_at": "2026-05-01T00:00:00",
            "target_id": "doc-2",
            "slot_id": "slot-1",
        },
    ]

    mock_db = MagicMock()
    mock_db.table.side_effect = [_table_select_eq_eq_eq_order_exec(swaps)]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.get_swap_requests("doc-1", status="pending")

    assert len(result) == 1
    assert result[0]["status"] == "pending"


@pytest.mark.asyncio
async def test_check_credentials_pass():
    """_check_credentials returns (True, '') when all scores meet the threshold."""
    # Table order:
    # 1. tracks  — .select().eq().is_().single().execute()
    # 2. lessons — .select().eq().is_().execute()
    # 3. test_attempts — .select().eq().eq().in_().execute()
    mock_db = MagicMock()
    mock_db.table.side_effect = [
        _table_select_eq_is_single({"title": "ICU Track", "required_score": 70}),
        _table_select_eq_is_exec(
            [{"id": "lesson-1", "title": "L1"}, {"id": "lesson-2", "title": "L2"}]
        ),
        _table_select_eq_eq_in_exec(
            [
                {"lesson_id": "lesson-1", "score": 80},
                {"lesson_id": "lesson-2", "score": 90},
            ]
        ),
    ]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        passed, reason = await service._check_credentials("doc-1", "track-1")

    assert passed is True
    assert reason == ""


@pytest.mark.asyncio
async def test_check_credentials_fail():
    """_check_credentials returns (False, reason) when a score is below threshold."""
    mock_db = MagicMock()
    mock_db.table.side_effect = [
        _table_select_eq_is_single({"title": "ICU Track", "required_score": 70}),
        _table_select_eq_is_exec(
            [{"id": "lesson-1", "title": "L1"}, {"id": "lesson-2", "title": "L2"}]
        ),
        _table_select_eq_eq_in_exec(
            [
                {"lesson_id": "lesson-1", "score": 80},
                {"lesson_id": "lesson-2", "score": 50},  # below threshold
            ]
        ),
    ]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        passed, reason = await service._check_credentials("doc-1", "track-1")

    assert passed is False
    assert reason != ""
    assert "certificação" in reason


# ── New tests added to fill critical gaps ────────────────────────────────────


@pytest.mark.asyncio
async def test_request_shift_swap_hospital_mismatch():
    """request_shift_swap returns error when the slot's hospital_id doesn't match."""
    # Slot belongs to requester but to a *different* hospital
    slot_data = {
        "id": "slot-1",
        "doctor_id": "doc-1",
        "schedules": {"hospital_id": "hosp-OTHER"},
    }

    mock_db = MagicMock()
    mock_db.table.side_effect = [_table_select_eq_single(slot_data)]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.request_shift_swap(
            requester_id="doc-1",
            slot_id="slot-1",
            target_doctor_id="doc-2",
        )

    assert "error" in result
    assert "hospital" in result["error"].lower()


@pytest.mark.asyncio
async def test_request_shift_swap_self_swap():
    """request_shift_swap returns error when target_doctor_id == requester_id."""
    slot_data = {
        "id": "slot-1",
        "doctor_id": "doc-1",
        "schedules": {"hospital_id": "hosp-1"},
    }

    mock_db = MagicMock()
    mock_db.table.side_effect = [_table_select_eq_single(slot_data)]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        result = await service.request_shift_swap(
            requester_id="doc-1",
            slot_id="slot-1",
            target_doctor_id="doc-1",  # same as requester
        )

    assert "error" in result


@pytest.mark.asyncio
async def test_check_credentials_no_requirement():
    """_check_credentials returns (True, '') when required_score is None (no requirement)."""
    mock_db = MagicMock()
    mock_db.table.side_effect = [
        _table_select_eq_is_single({"title": "Open Track", "required_score": None}),
    ]

    with patch("core.database.Database") as mD:
        mD.get_client.return_value = mock_db
        _clear_service()
        from services.rostering_service import RosteringService

        service = RosteringService(hospital_id="hosp-1", user_id="doc-1")
        passed, reason = await service._check_credentials("doc-1", "track-1")

    assert passed is True
    assert reason == ""
