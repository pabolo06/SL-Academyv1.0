"""
SL Academy Platform - Immutable Audit Logger (S0.2)
Writes HMAC-signed audit log entries to audit_logs_immutable table.
Separate from the basic utils/audit_logger.py used for auth events.
"""

import hashlib
import hmac
import json
from datetime import datetime
from typing import Any, Optional

from core.config import settings
from core.database import Database


class AuditLogger:
    def __init__(self, secret_key: str):
        self._secret = secret_key.encode()

    def log(
        self,
        event_type: str,
        actor_id: str,
        hospital_id: str,
        resource_type: Optional[str] = None,
        resource_id: Optional[str] = None,
        old_value: Optional[Any] = None,
        new_value: Optional[Any] = None,
        ip_address: Optional[str] = None,
        user_agent: Optional[str] = None,
    ) -> None:
        """Write a signed, immutable audit log entry."""
        now = datetime.utcnow().isoformat()
        payload = {
            "event_type": event_type,
            "actor_id": actor_id,
            "hospital_id": hospital_id,
            "resource_type": resource_type,
            "resource_id": resource_id,
            "old_value": old_value,
            "new_value": new_value,
            "ip_address": ip_address,
            "created_at": now,
        }
        content = json.dumps(payload, sort_keys=True)
        sig = hmac.new(self._secret, content.encode(), hashlib.sha256).hexdigest()

        db = Database.get_client()
        db.table("audit_logs_immutable").insert(
            {
                **payload,
                "signature": sig,
                "user_agent": user_agent,
            }
        ).execute()

    def verify(self, log_id: str) -> bool:
        """Re-compute HMAC and compare against stored signature."""
        db = Database.get_client()
        resp = db.table("audit_logs_immutable").select("*").eq("id", log_id).single().execute()
        if not resp.data:
            return False
        row = resp.data
        # Normalize created_at: Supabase returns TIMESTAMPTZ with "+00:00" suffix,
        # but log() stored a naive isoformat string. Strip timezone for comparison.
        raw_ts = row["created_at"] or ""
        normalized_ts = raw_ts.replace("+00:00", "").replace("Z", "")
        payload = {
            "event_type": row["event_type"],
            "actor_id": row["actor_id"],
            "hospital_id": row["hospital_id"],
            "resource_type": row.get("resource_type"),
            "resource_id": row.get("resource_id"),
            "old_value": row.get("old_value"),
            "new_value": row.get("new_value"),
            "ip_address": row.get("ip_address"),
            "created_at": normalized_ts,
        }
        content = json.dumps(payload, sort_keys=True)
        expected = hmac.new(self._secret, content.encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, row["signature"])


audit_logger = AuditLogger(secret_key=settings.session_secret_key)
