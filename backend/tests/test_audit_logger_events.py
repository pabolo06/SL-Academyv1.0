"""AuditLogger must write audit_logs with the service-role client (no INSERT policy)."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from unittest.mock import MagicMock, patch  # noqa: E402

import pytest  # noqa: E402

from utils.audit_logger import AuditLogger  # noqa: E402


@pytest.mark.asyncio
async def test_log_event_inserts_with_admin_client():
    admin = MagicMock()
    with patch("utils.audit_logger.get_admin_db", return_value=admin):
        await AuditLogger.log_event(
            event_type="AUTH_LOGIN_SUCCESS", user_id="u-1", hospital_id="h-1"
        )

    admin.table.assert_called_once_with("audit_logs")
    admin.table.return_value.insert.return_value.execute.assert_called_once_with()
    row = admin.table.return_value.insert.call_args[0][0]
    assert row["event_type"] == "AUTH_LOGIN_SUCCESS"
    assert row["user_id"] == "u-1"
    assert row["hospital_id"] == "h-1"


@pytest.mark.asyncio
async def test_log_auth_failure_inserts_with_admin_client():
    admin = MagicMock()
    with patch("utils.audit_logger.get_admin_db", return_value=admin):
        await AuditLogger.log_auth_failure(reason="bad_password")

    admin.table.return_value.insert.return_value.execute.assert_called_once_with()
    row = admin.table.return_value.insert.call_args[0][0]
    assert row["event_type"] == "AUTH_LOGIN_FAILURE"
    assert row["details"] == {"reason": "bad_password"}


@pytest.mark.asyncio
async def test_log_event_swallows_insert_errors():
    admin = MagicMock()
    admin.table.return_value.insert.return_value.execute.side_effect = RuntimeError("42501")
    with patch("utils.audit_logger.get_admin_db", return_value=admin):
        await AuditLogger.log_event(event_type="FILE_UPLOAD", user_id=None, hospital_id=None)

    admin.table.return_value.insert.return_value.execute.assert_called_once_with()
