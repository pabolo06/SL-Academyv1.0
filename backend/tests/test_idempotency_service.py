"""
Unit tests for IdempotencyService (services/idempotency_service.py).
All Supabase DB calls are mocked — no network access required.

Strategy: patch `core.database.Database` at the point where the service
imports it (`services.idempotency_service.Database`), but since the class
calls `Database.get_client()` inside the method (not at import time) we can
also patch `core.database.Database` directly and avoid module reloads.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from unittest.mock import MagicMock, patch  # noqa: E402

# Import the service class once; patching DB happens per-test via context manager
from services.idempotency_service import IdempotencyService  # noqa: E402


def _mk_exec(data):
    m = MagicMock()
    m.data = data
    return m


# ── Tests ────────────────────────────────────────────────────────────────────


def test_no_key_executes_handler():
    """When idempotency_key=None, handler is called directly without DB lookup."""
    handler = MagicMock(return_value={"result": "done"})
    mock_db = MagicMock()

    svc = IdempotencyService()

    with patch("services.idempotency_service.Database") as mD:
        mD.get_client.return_value = mock_db
        result = svc.check_and_execute(
            idempotency_key=None,
            endpoint="/api/rostering/swaps/123/approve",
            handler=handler,
        )

    handler.assert_called_once()
    assert result == {"result": "done"}
    # DB should NOT be accessed when key is None
    mock_db.table.assert_not_called()


def test_cache_hit_returns_cached():
    """When reservation conflicts, handler is NOT called; cached response is returned."""
    cached_response = {"swap_id": "sw-1", "status": "approved", "auto_approved": False}
    handler = MagicMock(return_value={"swap_id": "sw-NEW"})

    mock_db = MagicMock()
    table = mock_db.table.return_value
    mock_db.rpc.return_value.execute.return_value = _mk_exec([])
    table.select.return_value.eq.return_value.eq.return_value.execute.return_value = (
        _mk_exec([{"response": cached_response}])
    )

    svc = IdempotencyService()

    with patch("services.idempotency_service.Database") as mD:
        mD.get_client.return_value = mock_db
        result = svc.check_and_execute(
            idempotency_key="key-abc",
            endpoint="/api/rostering/swaps/123/approve",
            handler=handler,
        )

    handler.assert_not_called()
    assert result == cached_response


def test_cache_miss_executes_and_stores():
    """When reservation is inserted, handler IS called and result is stored."""
    new_result = {"swap_id": "sw-2", "status": "approved", "auto_approved": False}
    handler = MagicMock(return_value=new_result)

    mock_db = MagicMock()
    table = mock_db.table.return_value
    mock_db.rpc.return_value.execute.return_value = _mk_exec([{"id": "idem-1"}])
    table.update.return_value.eq.return_value.eq.return_value.execute.return_value = (
        _mk_exec([{"id": "idem-1"}])
    )

    svc = IdempotencyService()

    with patch("services.idempotency_service.Database") as mD:
        mD.get_client.return_value = mock_db
        result = svc.check_and_execute(
            idempotency_key="key-miss",
            endpoint="/api/rostering/swaps/456/approve",
            handler=handler,
        )

    handler.assert_called_once()
    assert result == new_result

    mock_db.rpc.assert_called_once_with(
        "claim_idempotency_log",
        {
            "p_idempotency_key": "key-miss",
            "p_endpoint": "/api/rostering/swaps/456/approve",
        },
    )
    table.update.assert_called_once_with({"response": new_result})


def test_different_endpoints_same_key_are_separate():
    """Same idempotency key with different endpoints each execute the handler (separate cache entries)."""
    handler = MagicMock(side_effect=[{"result": "A"}, {"result": "B"}])

    mock_db = MagicMock()
    table = mock_db.table.return_value
    mock_db.rpc.return_value.execute.side_effect = [
        _mk_exec([{"id": "idem-a"}]),
        _mk_exec([{"id": "idem-b"}]),
    ]
    table.update.return_value.eq.return_value.eq.return_value.execute.return_value = (
        _mk_exec([{"id": "idem-x"}])
    )

    svc = IdempotencyService()

    with patch("services.idempotency_service.Database") as mD:
        mD.get_client.return_value = mock_db
        result_a = svc.check_and_execute(
            idempotency_key="same-key",
            endpoint="/api/rostering/swaps/10/approve",
            handler=handler,
        )
        result_b = svc.check_and_execute(
            idempotency_key="same-key",
            endpoint="/api/rostering/swaps/20/approve",
            handler=handler,
        )

    # handler called once per endpoint (each is a cache miss)
    assert handler.call_count == 2
    assert result_a == {"result": "A"}
    assert result_b == {"result": "B"}
