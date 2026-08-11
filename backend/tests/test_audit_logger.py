"""
Unit tests for AuditLogger (services/audit_logger.py).
All Supabase DB calls are mocked — no network access required.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import hashlib  # noqa: E402
import hmac  # noqa: E402
import json  # noqa: E402
from unittest.mock import MagicMock, patch  # noqa: E402


def _make_logger():
    """Return an AuditLogger with a fixed secret (no settings dependency)."""
    with patch("core.database.Database"):
        with patch("core.config.settings") as mock_settings:
            mock_settings.session_secret_key = "test-secret-key-for-unit-tests"
            from services.audit_logger import AuditLogger

            return AuditLogger(secret_key="test-secret-key-for-unit-tests")


def _compute_expected_sig(secret: str, payload: dict) -> str:
    content = json.dumps(payload, sort_keys=True)
    return hmac.new(secret.encode(), content.encode(), hashlib.sha256).hexdigest()


# ── Tests ────────────────────────────────────────────────────────────────────


def test_log_calls_insert():
    """log() must call db.table('audit_logs_immutable').insert(...).execute()."""
    mock_db = MagicMock()
    mock_db.table.return_value.insert.return_value.execute.return_value = MagicMock(
        data=[{"id": "log-1"}]
    )

    logger = _make_logger()

    with patch("services.audit_logger.Database") as mD:
        mD.get_client.return_value = mock_db
        logger.log(
            event_type="swap_approved",
            actor_id="user-1",
            hospital_id="hosp-1",
        )

    mock_db.table.assert_called_with("audit_logs_immutable")
    insert_call_args = mock_db.table.return_value.insert.call_args[0][0]

    assert insert_call_args["event_type"] == "swap_approved"
    assert insert_call_args["actor_id"] == "user-1"
    assert insert_call_args["hospital_id"] == "hosp-1"
    assert "signature" in insert_call_args
    assert len(insert_call_args["signature"]) > 0


def test_log_signature_is_hmac_hex():
    """The stored signature must be a 64-character hex string (SHA-256 HMAC)."""
    captured = {}
    mock_db = MagicMock()

    def capture_insert(payload):
        captured["payload"] = payload
        m = MagicMock()
        m.execute.return_value = MagicMock(data=[{"id": "log-2"}])
        return m

    mock_db.table.return_value.insert.side_effect = capture_insert

    logger = _make_logger()

    with patch("services.audit_logger.Database") as mD:
        mD.get_client.return_value = mock_db
        logger.log(
            event_type="login",
            actor_id="user-2",
            hospital_id="hosp-2",
        )

    sig = captured["payload"]["signature"]
    assert len(sig) == 64, f"Expected 64 hex chars, got {len(sig)}"
    assert all(c in "0123456789abcdef" for c in sig), "Signature is not valid hex"


def test_verify_passes_on_valid_entry():
    """verify() returns True when the signature matches the stored entry."""
    secret = "test-secret-key-for-unit-tests"
    naive_ts = "2026-05-01T12:00:00"

    payload = {
        "event_type": "swap_approved",
        "actor_id": "user-3",
        "hospital_id": "hosp-3",
        "resource_type": None,
        "resource_id": None,
        "old_value": None,
        "new_value": None,
        "ip_address": None,
        "created_at": naive_ts,
    }
    sig = _compute_expected_sig(secret, payload)

    row = {**payload, "id": "log-3", "signature": sig, "user_agent": None}

    mock_db = MagicMock()
    mock_db.table.return_value.select.return_value.eq.return_value.single.return_value.execute.return_value = MagicMock(
        data=row
    )

    logger = _make_logger()

    with patch("services.audit_logger.Database") as mD:
        mD.get_client.return_value = mock_db
        result = logger.verify("log-3")

    assert result is True


def test_verify_fails_on_tampered_entry():
    """verify() returns False when created_at has been tampered."""
    secret = "test-secret-key-for-unit-tests"
    naive_ts = "2026-05-01T12:00:00"
    tampered_ts = "2026-05-01T13:00:00"  # different time

    payload = {
        "event_type": "swap_approved",
        "actor_id": "user-4",
        "hospital_id": "hosp-4",
        "resource_type": None,
        "resource_id": None,
        "old_value": None,
        "new_value": None,
        "ip_address": None,
        "created_at": naive_ts,
    }
    sig = _compute_expected_sig(secret, payload)

    # Row stored has tampered created_at but original sig
    row = {
        **payload,
        "id": "log-4",
        "created_at": tampered_ts,
        "signature": sig,
        "user_agent": None,
    }

    mock_db = MagicMock()
    mock_db.table.return_value.select.return_value.eq.return_value.single.return_value.execute.return_value = MagicMock(
        data=row
    )

    logger = _make_logger()

    with patch("services.audit_logger.Database") as mD:
        mD.get_client.return_value = mock_db
        result = logger.verify("log-4")

    assert result is False


def test_verify_normalizes_timezone_suffix():
    """verify() returns True even when Supabase returns created_at with '+00:00' suffix."""
    secret = "test-secret-key-for-unit-tests"
    naive_ts = "2026-05-01T12:00:00"  # what log() stored (no tz suffix)
    supabase_ts = "2026-05-01T12:00:00+00:00"  # what Supabase TIMESTAMPTZ returns

    payload = {
        "event_type": "role_change",
        "actor_id": "user-5",
        "hospital_id": "hosp-5",
        "resource_type": None,
        "resource_id": None,
        "old_value": None,
        "new_value": None,
        "ip_address": None,
        "created_at": naive_ts,
    }
    sig = _compute_expected_sig(secret, payload)

    # Supabase returns ts with tz suffix, but sig was computed from naive ts
    row = {
        **payload,
        "id": "log-5",
        "created_at": supabase_ts,
        "signature": sig,
        "user_agent": None,
    }

    mock_db = MagicMock()
    mock_db.table.return_value.select.return_value.eq.return_value.single.return_value.execute.return_value = MagicMock(
        data=row
    )

    logger = _make_logger()

    with patch("services.audit_logger.Database") as mD:
        mD.get_client.return_value = mock_db
        result = logger.verify("log-5")

    assert (
        result is True
    ), "verify() must normalize '+00:00' suffix before HMAC comparison"
