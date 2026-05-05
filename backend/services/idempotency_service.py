"""
SL Academy Platform - Idempotency Service (S0.8)
Prevents duplicate execution of state-changing operations using
Idempotency-Key header pattern backed by Supabase.
"""

from typing import Any, Callable, Optional

from core.database import Database


class IdempotencyService:
    def check_and_execute(
        self,
        idempotency_key: Optional[str],
        endpoint: str,
        handler: Callable[[], Any],
    ) -> Any:
        """
        If idempotency_key is provided, check if this (key, endpoint) pair was
        already executed. If so, return the cached response. Otherwise execute
        handler(), persist the result, and return it.

        If no idempotency_key is provided, handler() is executed directly.
        """
        if not idempotency_key:
            return handler()

        db = Database.get_client()
        existing = (
            db.table("idempotency_logs")
            .select("response")
            .eq("idempotency_key", idempotency_key)
            .eq("endpoint", endpoint)
            .execute()
        )
        if existing.data:
            return existing.data[0]["response"]

        result = handler()

        db.table("idempotency_logs").insert(
            {
                "idempotency_key": idempotency_key,
                "endpoint": endpoint,
                "response": result,
            }
        ).execute()

        return result


idempotency_service = IdempotencyService()
