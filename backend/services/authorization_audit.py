"""
SL Academy Platform - Authorization Audit (S0.6)
Logs and enforces hospital isolation checks with full audit trail.
"""

from typing import Optional

from fastapi import HTTPException

from services.audit_logger import audit_logger


class AuthorizationAudit:
    def check_hospital_isolation(
        self,
        user_hospital_id: str,
        resource_hospital_id: str,
        actor_id: str,
        action: str,
        ip_address: Optional[str] = None,
    ) -> None:
        """
        Verify that the actor belongs to the same hospital as the resource.
        Always writes an audit log entry (allowed or denied).
        Raises HTTP 403 if isolation check fails.
        """
        allowed = user_hospital_id == resource_hospital_id
        audit_logger.log(
            event_type="authorization_check",
            actor_id=actor_id,
            hospital_id=user_hospital_id,
            new_value={
                "action": action,
                "allowed": allowed,
                "resource_hospital": resource_hospital_id,
            },
            ip_address=ip_address,
        )
        if not allowed:
            raise HTTPException(403, f"Cannot {action} resource outside your hospital")


auth_audit = AuthorizationAudit()
