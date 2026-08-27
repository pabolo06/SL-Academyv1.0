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
from utils.rate_limiter import rate_limit

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/calendar", tags=["calendar"])

_DEFAULT_HOSPITAL_TIMEZONE = "America/Sao_Paulo"

_feed_rate_limit = rate_limit(
    max_requests=60,
    window_seconds=3600,
    prefix="calendar_feed",
    message="Too many calendar feed requests. Please try again later.",
    # Sem sessão para identificar o chamador; o balde é por IP.
    use_ip=True,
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
    dependencies=[Depends(_feed_rate_limit)],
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
