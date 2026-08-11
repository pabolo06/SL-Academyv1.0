"""Orchestration for safe, idempotent pending-invite resends."""

import asyncio
import logging
from typing import Any, Callable, Optional
from urllib.parse import parse_qs, urlparse

import httpx

from core.config import settings
from core.monitoring import metrics
from services.admin_supabase import get_admin_supabase
from utils.rate_limiter import RateLimiterUnavailable, rate_limiter

logger = logging.getLogger(__name__)

RPC_TIMEOUT_SECONDS = 5.0
REDIS_TIMEOUT_SECONDS = settings.redis_operation_timeout_seconds
AUTH_TOTAL_TIMEOUT_SECONDS = 15.0
AUTH_TIMEOUT = httpx.Timeout(AUTH_TOTAL_TIMEOUT_SECONDS, connect=3.0, write=5.0, read=10.0)
RESEND_RATE_LIMIT = settings.invite_resend_rate_limit
RESEND_RATE_WINDOW_SECONDS = settings.invite_resend_rate_limit_window_seconds
_PUBLIC_RESEND_STATUSES = {"released", "processing", "completed", "ambiguous"}

_INVITE_RESEND_FAILURE_EVENTS = {
    "quota_exceeded": "INVITE_RESEND_RATE_LIMITED",
    "resend_rate_limit_exceeded": "INVITE_RESEND_RATE_LIMITED",
    "resend_in_progress": "INVITE_RESEND_CONFLICT",
    "resend_reconciliation_required": "INVITE_RESEND_CONFLICT",
    "idempotency_in_progress": "INVITE_RESEND_CONFLICT",
    "not_found": "INVITE_RESEND_DENIED",
    "user_already_active": "INVITE_RESEND_DENIED",
    "invalid_request": "INVITE_RESEND_DENIED",
    "dependency_unavailable": "INVITE_RESEND_DENIED",
}


class InviteResendError(RuntimeError):
    """A safe domain error that the administrative route can expose."""

    def __init__(
        self,
        code: str,
        status_code: int,
        message: str,
        retry_after_seconds: Optional[int] = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code
        self.message = message
        self.retry_after_seconds = retry_after_seconds


class _RPCError(RuntimeError):
    """Internal RPC failure with only an allow-listed database marker."""

    def __init__(self, operation: str, marker: Optional[str] = None) -> None:
        super().__init__(operation)
        self.operation = operation
        self.marker = marker


_KNOWN_RPC_MARKERS = (
    "invite_resend_not_found",
    "invite_resend_user_already_active",
    "invite_resend_operation_not_found",
    "invite_resend_invalid_transition",
    "invite_resend_auth_call_not_started",
    "invite_resend_invalid_request",
    "invite_resend_operation_required",
)


def _rows(data: Any) -> list[dict[str, Any]]:
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict):
        return [data]
    return []


def _rpc_marker(exc: Exception) -> Optional[str]:
    raw = str(exc).lower()
    return next((marker for marker in _KNOWN_RPC_MARKERS if marker in raw), None)


class InviteResendService:
    """Coordinate idempotency, Redis limiting, SQL reservation and Auth."""

    def __init__(self, db: Any = None) -> None:
        if db is not None:
            raise ValueError("InviteResendService does not accept synchronous database clients")

    async def _rpc(self, function_name: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        return await self._rpc_over_http(function_name, params)

    async def _postgrest_request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[dict[str, str]] = None,
        json_body: Optional[dict[str, Any]] = None,
    ) -> httpx.Response:
        """Run one cancellable PostgREST request with no automatic retry."""
        headers = {
            "apikey": settings.supabase_service_key,
            "Authorization": f"Bearer {settings.supabase_service_key}",
            "Content-Type": "application/json",
        }
        url = f"{settings.supabase_url.rstrip('/')}{path}"
        try:
            async with httpx.AsyncClient(
                timeout=RPC_TIMEOUT_SECONDS,
                follow_redirects=False,
            ) as client:
                response = await asyncio.wait_for(
                    client.request(
                        method,
                        url,
                        headers=headers,
                        params=params,
                        json=json_body,
                    ),
                    timeout=RPC_TIMEOUT_SECONDS,
                )
        except (
            asyncio.TimeoutError,
            httpx.TimeoutException,
            httpx.RequestError,
        ) as exc:
            raise _RPCError(path) from exc
        except Exception as exc:
            raise _RPCError(path) from exc
        return response

    async def _rpc_over_http(
        self, function_name: str, params: dict[str, Any]
    ) -> list[dict[str, Any]]:
        """Execute an RPC through a cancellable async HTTP request.

        The normal admin database client is synchronous. Using it in a worker
        thread makes asyncio timeout cancellation unable to stop the underlying
        request. The direct PostgREST request is cancellable and keeps the
        service-level five-second deadline authoritative.
        """
        try:
            response = await self._postgrest_request(
                "POST",
                f"/rest/v1/rpc/{function_name}",
                json_body=params,
            )
        except _RPCError as exc:
            raise _RPCError(function_name, exc.marker) from exc

        if response.status_code >= 400:
            raise _RPCError(function_name, _rpc_marker(response.text))
        try:
            payload = response.json()
        except (TypeError, ValueError) as exc:
            raise _RPCError(function_name) from exc
        return _rows(payload)

    @staticmethod
    def endpoint_key(actor_id: str, hospital_id: str, invited_user_id: str) -> str:
        return (
            f"POST|/api/admin/users/{invited_user_id}/resend-invite|"
            f"{hospital_id}|{actor_id}|{invited_user_id}"
        )

    async def _claim_idempotency(self, key: str, endpoint: str) -> Optional[dict[str, Any]]:
        """Compatibility hook; operation reservations own idempotency state."""
        del key, endpoint
        return None

    async def _delete_idempotency(self, key: str, endpoint: str) -> None:
        del key, endpoint

    async def _store_idempotency(self, key: str, endpoint: str, response: dict[str, Any]) -> None:
        del key, endpoint, response

    async def _check_manager_rate_limit(self, actor_id: str, hospital_id: str) -> None:
        if not settings.rate_limit_enabled:
            return
        try:
            allowed, retry_after = await asyncio.wait_for(
                rate_limiter.check_rate_limit(
                    identifier=f"resend_invite:{hospital_id}:{actor_id}",
                    max_requests=RESEND_RATE_LIMIT,
                    window_seconds=RESEND_RATE_WINDOW_SECONDS,
                ),
                timeout=REDIS_TIMEOUT_SECONDS,
            )
        except (asyncio.TimeoutError, RateLimiterUnavailable) as exc:
            metrics.increment("invite_resend_dependency_unavailable")
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O limite de reenvio está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        except Exception as exc:
            metrics.increment("invite_resend_dependency_unavailable")
            logger.error(
                "Invite resend rate limiter failed.",
                extra={"error_type": type(exc).__name__},
            )
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O limite de reenvio está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc

        if not allowed:
            raise InviteResendError(
                "resend_rate_limit_exceeded",
                429,
                "O limite de reenvios do gestor foi atingido.",
                max(1, int(retry_after)),
            )

    async def _audit(
        self,
        *,
        event_type: str,
        actor_id: str,
        hospital_id: str,
        invited_user_id: str,
        result_category: str,
        request_id: Optional[str],
    ) -> None:
        """Write a non-sensitive audit event without changing the result."""
        try:
            from utils.audit_logger import AuditLogger

            response = await self._postgrest_request(
                "POST",
                "/rest/v1/audit_logs",
                json_body={
                    "event_type": event_type,
                    "event_description": AuditLogger.EVENT_TYPES.get(event_type, "Unknown Event"),
                    "user_id": actor_id,
                    "hospital_id": hospital_id,
                    "details": {
                        "invited_user_id": invited_user_id,
                        "result_category": result_category,
                        "request_id": request_id,
                    },
                },
            )
            if response.status_code >= 400:
                raise RuntimeError("audit request rejected")
        except Exception as exc:
            logger.error(
                "Invite resend audit failed.",
                extra={"error_type": type(exc).__name__},
            )

    async def _reserve(self, actor_id: str, invited_user_id: str, key: str) -> dict[str, Any]:
        try:
            rows = await self._rpc(
                "reserve_invite_resend_operation",
                {
                    "actor_id": actor_id,
                    "invited_user_id": invited_user_id,
                    "idempotency_key": key,
                },
            )
        except _RPCError as exc:
            if exc.marker == "invite_resend_not_found":
                raise InviteResendError(
                    "not_found", 404, "O usuário convidado não foi encontrado."
                ) from exc
            if exc.marker == "invite_resend_user_already_active":
                raise InviteResendError(
                    "user_already_active",
                    409,
                    "O usuário já foi ativado e não aceita reenvio.",
                ) from exc
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A reserva do reenvio está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc

        row = rows[0] if rows else None
        if not row:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A reserva do reenvio não foi confirmada.",
                settings.rate_limit_unavailable_retry_after_seconds,
            )

        category = str(row.get("quota_category") or row.get("status") or "")
        retry_after = row.get("retry_after_seconds")
        retry = max(1, int(retry_after)) if retry_after else None
        if category == "quota_exceeded":
            raise InviteResendError(
                "quota_exceeded",
                429,
                "A cota de reenvios para este usuário foi atingida.",
                retry,
            )
        if category == "resend_in_progress":
            raise InviteResendError(
                "resend_in_progress",
                409,
                "Já existe um reenvio em processamento para este usuário.",
                retry,
            )
        if category == "reconciliation_required":
            raise InviteResendError(
                "resend_reconciliation_required",
                409,
                "Uma emissão anterior precisa ser reconciliada antes de continuar.",
            )
        if category == "idempotent":
            if str(row.get("status")) == "reserved":
                raise InviteResendError(
                    "idempotency_in_progress",
                    409,
                    "O reenvio com esta chave ainda está em processamento.",
                    retry,
                )
            # The privileged response may have expired after 72 hours, but the
            # durable operation must still prevent a second Auth emission.
            raise InviteResendError(
                "resend_reconciliation_required",
                409,
                "A resposta original expirou; a emissão anterior precisa ser reconciliada.",
            )
        return row

    async def _mark_auth_started(self, operation_id: str) -> None:
        try:
            rows = await self._rpc(
                "mark_invite_resend_auth_started",
                {"p_operation_id": operation_id},
            )
        except _RPCError as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A emissão do convite está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        if not rows or not rows[0].get("auth_started"):
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A emissão do convite não foi confirmada.",
                settings.rate_limit_unavailable_retry_after_seconds,
            )

    async def _complete(self, operation_id: str, response: Optional[dict[str, Any]]) -> None:
        try:
            rows = await self._rpc(
                "complete_invite_resend_operation",
                {
                    "p_operation_id": operation_id,
                    "p_confirmed": response is not None,
                },
            )
        except _RPCError as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O estado do reenvio não pôde ser confirmado.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        if not rows or str(rows[0].get("status")) != "completed":
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O estado do reenvio não pôde ser confirmado.",
                settings.rate_limit_unavailable_retry_after_seconds,
            )

    async def _release(self, operation_id: str) -> None:
        try:
            rows = await self._rpc(
                "release_invite_resend_operation",
                {"p_operation_id": operation_id},
            )
        except _RPCError as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A reserva do reenvio não pôde ser liberada.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        if not rows or str(rows[0].get("status")) != "released":
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A reserva do reenvio não pôde ser liberada.",
                settings.rate_limit_unavailable_retry_after_seconds,
            )

    async def _auth_request(
        self,
        method: str,
        path: str,
        *,
        json_body: Optional[dict[str, Any]] = None,
    ) -> httpx.Response:
        try:
            admin_svc = get_admin_supabase()
            service_key = admin_svc.supabase_key
        except Exception as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O serviço de autenticação está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        headers = {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(
                timeout=AUTH_TIMEOUT,
                follow_redirects=False,
            ) as client:
                url = f"{settings.supabase_url.rstrip('/')}{path}"
                if method == "GET":
                    return await asyncio.wait_for(
                        client.get(url, headers=headers),
                        timeout=AUTH_TOTAL_TIMEOUT_SECONDS,
                    )
                return await asyncio.wait_for(
                    client.post(url, headers=headers, json=json_body),
                    timeout=AUTH_TOTAL_TIMEOUT_SECONDS,
                )
        except (
            asyncio.TimeoutError,
            httpx.TimeoutException,
            httpx.RequestError,
        ) as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O serviço de autenticação está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        except Exception as exc:
            logger.error(
                "Invite resend Auth request failed.",
                extra={"error_type": type(exc).__name__, "method": method},
            )
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O serviço de autenticação está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc

    async def _resolve_auth_email(self, invited_user_id: str) -> str:
        response = await self._auth_request(
            "GET",
            f"/auth/v1/admin/users/{invited_user_id}",
        )
        if response.status_code == 404:
            raise InviteResendError("not_found", 404, "O usuário convidado não foi encontrado.")
        if response.status_code >= 500:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O serviço de autenticação está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            )
        if response.status_code >= 400:
            raise InviteResendError(
                "invalid_request", 400, "O usuário convidado não pode ser consultado."
            )
        try:
            payload = response.json()
        except (TypeError, ValueError) as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A resposta do serviço de autenticação é inválida.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        user = payload.get("user") if isinstance(payload, dict) else None
        user = user if isinstance(user, dict) else payload
        email = user.get("email") if isinstance(user, dict) else None
        if not isinstance(email, str) or not email.strip() or "@" not in email:
            raise InviteResendError("not_found", 404, "O usuário convidado não foi encontrado.")
        return email.strip()

    async def resend_invite(
        self,
        *,
        actor_id: str,
        hospital_id: str,
        invited_user_id: str,
        idempotency_key: str,
        sanitize_link: Callable[[str], str],
        request_id: Optional[str] = None,
    ) -> dict[str, Any]:
        """Run one resend; Auth ``generate_link`` is reached at most once."""
        endpoint = self.endpoint_key(actor_id, hospital_id, invited_user_id)
        cached = await self._claim_idempotency(idempotency_key, endpoint)
        if cached is not None:
            return cached

        operation_id: Optional[str] = None
        auth_started = False
        auth_start_attempted = False
        operation_completed = False
        try:
            # The reservation owns idempotency, per-invite quota and tenant
            # checks, and it must run before the Redis limit. A replay, a
            # conflict or a denial never reaches Auth, so it must not spend a
            # unit of the manager's transversal allowance.
            reservation = await self._reserve(actor_id, invited_user_id, idempotency_key)
            operation_id = str(reservation.get("operation_id") or reservation.get("id") or "")
            if not operation_id:
                raise InviteResendError(
                    "dependency_unavailable",
                    503,
                    "A reserva do reenvio não foi confirmada.",
                    settings.rate_limit_unavailable_retry_after_seconds,
                )

            await self._check_manager_rate_limit(actor_id, hospital_id)

            email = await self._resolve_auth_email(invited_user_id)
            # A timeout here leaves the database marker uncertain. Treat that
            # uncertainty as Auth-started so a later retry cannot emit twice.
            auth_start_attempted = True
            await self._mark_auth_started(operation_id)
            auth_started = True
            response = await self._auth_request(
                "POST",
                "/auth/v1/admin/generate_link",
                json_body={
                    "type": "recovery",
                    "email": email,
                    "options": {
                        "redirect_to": (
                            f"{(settings.frontend_url or settings.site_url).rstrip('/')}/"
                            "auth/accept-invite"
                        ),
                    },
                },
            )
            if 400 <= response.status_code < 500:
                raise InviteResendError(
                    "invalid_request",
                    400,
                    "O serviço de autenticação rejeitou a solicitação de emissão.",
                )
            if response.status_code >= 500:
                raise InviteResendError(
                    "dependency_unavailable",
                    503,
                    "O serviço de autenticação não concluiu a emissão.",
                    settings.rate_limit_unavailable_retry_after_seconds,
                )
            try:
                payload = response.json()
                raw_link = payload.get("action_link") if isinstance(payload, dict) else None
                if not isinstance(raw_link, str) or not raw_link:
                    raise ValueError("missing action link")
                invite_link = sanitize_link(raw_link)
                if not isinstance(invite_link, str) or not invite_link.strip():
                    raise ValueError("empty sanitized invite link")
                parsed_link = urlparse(invite_link)
                link_type = parse_qs(parsed_link.query).get("type", [None])[0]
                if link_type != "recovery":
                    raise InviteResendError(
                        "invalid_request",
                        400,
                        "O serviço de autenticação retornou um link de recuperação inválido.",
                    )
            except InviteResendError:
                raise
            except Exception as exc:
                raise InviteResendError(
                    "dependency_unavailable",
                    503,
                    "A resposta do serviço de autenticação não pôde ser processada.",
                    settings.rate_limit_unavailable_retry_after_seconds,
                ) from exc

            result = {
                "user_id": invited_user_id,
                "email": email,
                "status": "resent",
                "invite_link": invite_link,
            }
            await self._complete(operation_id, {"status": "resent"})
            operation_completed = True
            await self._audit(
                event_type="INVITE_RESEND_SUCCESS",
                actor_id=actor_id,
                hospital_id=hospital_id,
                invited_user_id=invited_user_id,
                result_category="success",
                request_id=request_id,
            )
            metrics.increment("invite_resend_completed")
            return result
        except InviteResendError as exc:
            await self._audit(
                event_type=_INVITE_RESEND_FAILURE_EVENTS.get(exc.code, "INVITE_RESEND_DENIED"),
                actor_id=actor_id,
                hospital_id=hospital_id,
                invited_user_id=invited_user_id,
                result_category=exc.code,
                request_id=request_id,
            )
            if operation_id and (auth_started or auth_start_attempted) and not operation_completed:
                try:
                    await self._complete(operation_id, None)
                except InviteResendError:
                    logger.error(
                        "Invite resend ambiguous completion could not be persisted.",
                        extra={"error_type": "completion_persistence_failure"},
                    )
                if exc.code == "invalid_request":
                    raise
                raise InviteResendError(
                    "dependency_unavailable",
                    503,
                    "A emissão potencial precisa ser reconciliada antes de novo reenvio.",
                    settings.rate_limit_unavailable_retry_after_seconds,
                ) from exc

            if operation_id and not auth_started:
                try:
                    await self._release(operation_id)
                except InviteResendError:
                    # Auth was never called, so the reservation is safe to
                    # leave behind: the lease recovery routine releases it once
                    # it expires. The caller must still see why the resend
                    # actually failed instead of a release-side dependency error.
                    logger.error(
                        "Invite resend reservation could not be released.",
                        extra={"original_error_code": exc.code},
                    )
            raise

    async def get_resend_status(
        self,
        *,
        actor_id: str,
        hospital_id: str,
        invited_user_id: str,
        idempotency_key: str,
    ) -> dict[str, Any]:
        """Read persisted state without reserving or calling Supabase Auth."""
        try:
            rows = await self._rpc(
                "get_invite_resend_status",
                {
                    "actor_id": actor_id,
                    "invited_user_id": invited_user_id,
                    "idempotency_key": idempotency_key,
                },
            )
        except _RPCError as exc:
            if exc.marker == "invite_resend_not_found":
                raise InviteResendError(
                    "not_found", 404, "O usuário convidado não foi encontrado."
                ) from exc
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O estado do reenvio está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        row = rows[0] if rows else None
        if not row:
            raise InviteResendError("not_found", 404, "Nenhum reenvio foi encontrado.")
        state = str(row.get("status") or "processing")
        if state == "reserved":
            state = "processing"
        if state not in _PUBLIC_RESEND_STATUSES:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "O estado do reenvio está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            )
        return {"user_id": invited_user_id, "status": state, "invite_link": None}

    async def recover_expired_leases(self) -> dict[str, int]:
        """Reconcile expired reservations without issuing a new Auth link."""
        try:
            rows = await self._rpc("recover_expired_invite_resend_leases", {})
        except _RPCError as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A recuperação dos reenvios está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        row = rows[0] if rows else {}
        return {
            "released_count": int(row.get("released_count") or 0),
            "completed_count": int(row.get("completed_count") or 0),
        }

    async def cleanup_retention(self) -> dict[str, int]:
        """Delete only terminal resend data older than the 72-hour retention."""
        try:
            rows = await self._rpc("cleanup_invite_resend_retention", {})
        except _RPCError as exc:
            raise InviteResendError(
                "dependency_unavailable",
                503,
                "A limpeza dos reenvios está temporariamente indisponível.",
                settings.rate_limit_unavailable_retry_after_seconds,
            ) from exc
        row = rows[0] if rows else {}
        return {
            "operations_deleted_count": int(row.get("operations_deleted_count") or 0),
            "idempotency_deleted_count": int(row.get("idempotency_deleted_count") or 0),
        }

    async def run_operational_cleanup(self) -> dict[str, int]:
        """Recover leases first, then prune terminal records and responses."""
        recovered = await self.recover_expired_leases()
        retained = await self.cleanup_retention()
        return {**recovered, **retained}


invite_resend_service = InviteResendService()
