"""
Feed público de calendário (.ics).

Este é o ÚNICO router sem sessão do domínio de escala, e vive num prefixo próprio
(`/api/calendar`) de propósito: `SessionValidationMiddleware` casa prefixos
públicos com `startswith`, então pendurar o feed sob `/api/schedule/...` tornaria
público tudo que compartilhasse aquele caminho — inclusive a emissão do token.

A autenticação aqui é o token da URL. Ele nunca aparece em log, nem em mensagem
de erro, e todas as respostas de falha são iguais para não permitir enumeração.
"""

import logging

from fastapi import APIRouter, Depends, HTTPException, Response, status
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from core.database import get_admin_db
from services.calendar_feed_service import CalendarFeedService
from utils.rate_limiter import RateLimiterUnavailable, rate_limit, rate_limiter

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/calendar", tags=["calendar"])

_DEFAULT_HOSPITAL_TIMEZONE = "America/Sao_Paulo"

# Balde largo por IP, só para conter sondagem de tokens inválidos. Ele não pode
# ser apertado: o feed chega pelo proxy do frontend e `_get_client_ip` lê a
# última entrada de X-Forwarded-For, que é o IP da função — todos os médicos
# caem no mesmo balde. A cota que realmente protege o feed é a por token.
_probe_rate_limit = rate_limit(
    max_requests=600,
    window_seconds=3600,
    prefix="calendar_feed_probe",
    message="Too many calendar feed requests. Please try again later.",
    use_ip=True,
)

_FEED_MAX_REQUESTS_PER_TOKEN = 60
_FEED_WINDOW_SECONDS = 3600


async def _enforce_token_rate_limit(token_id: str) -> None:
    """Cota por assinatura, para um cliente de calendário não afetar os demais."""
    try:
        is_allowed, retry_after = await rate_limiter.check_rate_limit(
            identifier=f"calendar_feed:{token_id}",
            max_requests=_FEED_MAX_REQUESTS_PER_TOKEN,
            window_seconds=_FEED_WINDOW_SECONDS,
        )
    except RateLimiterUnavailable as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="RATE_LIMIT_UNAVAILABLE",
        ) from exc

    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many calendar feed requests. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )


def _hospital_timezone(db, hospital_id: str) -> ZoneInfo:
    response = (
        db.table("hospitals")
        .select("timezone")
        .eq("id", hospital_id)
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    rows = response.data or []
    name = (rows[0].get("timezone") if rows else None) or _DEFAULT_HOSPITAL_TIMEZONE
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError:
        return ZoneInfo(_DEFAULT_HOSPITAL_TIMEZONE)


@router.get(
    "/{token}.ics",
    response_class=Response,
    dependencies=[Depends(_probe_rate_limit)],
)
async def get_calendar_feed(token: str):
    """Devolve os plantões publicados do médico dono do token, em iCalendar."""
    service = CalendarFeedService()
    record = service.resolve_token(token)
    if not record:
        # Mesma resposta para token inexistente, revogado ou malformado — não dá
        # sinal a quem estiver sondando links.
        logger.info("Calendar feed rejected: unknown or revoked token")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calendar not found")

    await _enforce_token_rate_limit(str(record["id"]))

    hospital_id = str(record["hospital_id"])
    doctor_id = str(record["doctor_id"])

    db = get_admin_db()
    body = service.build_ics(
        hospital_id=hospital_id,
        doctor_id=doctor_id,
        timezone_info=_hospital_timezone(db, hospital_id),
    )
    service.touch_token(str(record["id"]))

    return Response(
        content=body,
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": 'inline; filename="plantoes.ics"',
            # Dados pessoais de escala: nenhum intermediário deve reter.
            "Cache-Control": "no-store, private",
            "X-Content-Type-Options": "nosniff",
            "X-Robots-Tag": "noindex, nofollow",
        },
    )
