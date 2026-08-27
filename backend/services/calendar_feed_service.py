"""
Assinatura de calendário externo (.ics) dos plantões do médico.

O feed é lido por clientes de calendário que não enviam cookie de sessão, então o
token na URL é a única credencial. Nada aqui deve registrar o token em log, e o
banco guarda apenas o seu SHA-256 (ver supabase/migrations/060).

Os horários dos eventos vêm de `hospital_shifts`, a mesma fonte que alimenta o
grid do gestor e a agenda do médico.
"""

import hashlib
import logging
import secrets
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from supabase import Client

from core.database import get_admin_db
from services.shift_service import ShiftService

logger = logging.getLogger(__name__)

TOKEN_SELECT = "id, hospital_id, doctor_id, created_at, last_used_at"

# Janela exportada. Passado curto mantém o histórico recente visível sem inflar o
# arquivo, que é rebaixado inteiro a cada polling do cliente de calendário.
FEED_PAST_DAYS = 30
FEED_FUTURE_DAYS = 180
MAX_FEED_EVENTS = 750

_DEFAULT_SHIFT_MINUTES = (7 * 60, 19 * 60)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _escape(value: str) -> str:
    """Escapa texto conforme RFC 5545 (vírgula, ponto e vírgula, barra, quebra)."""
    return value.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _fold(line: str) -> str:
    """RFC 5545 limita linhas a 75 octetos; continuações começam com espaço."""
    encoded = line.encode("utf-8")
    if len(encoded) <= 73:
        return line

    chunks: list[str] = []
    current = b""
    for char in line:
        char_bytes = char.encode("utf-8")
        limit = 73 if not chunks else 72
        if len(current) + len(char_bytes) > limit:
            chunks.append(current.decode("utf-8"))
            current = b""
        current += char_bytes
    if current:
        chunks.append(current.decode("utf-8"))
    return "\r\n ".join(chunks)


def _utc_stamp(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


class CalendarFeedService:
    def __init__(self, db: Optional[Client] = None):
        # O feed é resolvido sem sessão, então a checagem de tenant é feita em
        # código: toda query abaixo filtra por doctor_id e hospital_id.
        self.db = db or get_admin_db()

    # ── Ciclo de vida do token ───────────────────────────────────────────────

    def issue_token(self, hospital_id: str, doctor_id: str) -> str:
        """Emite um token novo e revoga o anterior. Retorna o valor em claro uma vez."""
        self.revoke_token(hospital_id=hospital_id, doctor_id=doctor_id)

        token = secrets.token_urlsafe(32)
        try:
            self.db.table("calendar_feed_tokens").insert(
                {
                    "hospital_id": hospital_id,
                    "doctor_id": doctor_id,
                    "token_hash": hash_token(token),
                }
            ).execute()
        except Exception as exc:
            logger.exception(
                "Failed to issue calendar feed token",
                extra={"error_type": type(exc).__name__},
            )
            raise HTTPException(status_code=500, detail="Failed to issue calendar token")

        return token

    def revoke_token(self, hospital_id: str, doctor_id: str) -> bool:
        """Revoga o token ativo, se houver. Idempotente."""
        response = (
            self.db.table("calendar_feed_tokens")
            .update({"revoked_at": datetime.now(timezone.utc).isoformat()})
            .eq("doctor_id", doctor_id)
            .eq("hospital_id", hospital_id)
            .is_("revoked_at", "null")
            .execute()
        )
        return bool(response.data)

    def get_token_status(self, hospital_id: str, doctor_id: str) -> Optional[dict]:
        response = (
            self.db.table("calendar_feed_tokens")
            .select(TOKEN_SELECT)
            .eq("doctor_id", doctor_id)
            .eq("hospital_id", hospital_id)
            .is_("revoked_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        return rows[0] if rows else None

    def resolve_token(self, token: str) -> Optional[dict]:
        """Resolve o token em claro para o vínculo do médico, ou None."""
        response = (
            self.db.table("calendar_feed_tokens")
            .select(TOKEN_SELECT)
            .eq("token_hash", hash_token(token))
            .is_("revoked_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        return rows[0] if rows else None

    def touch_token(self, token_id: str) -> None:
        """Registra a leitura para o médico detectar uso indevido do link."""
        try:
            (
                self.db.table("calendar_feed_tokens")
                .update({"last_used_at": datetime.now(timezone.utc).isoformat()})
                .eq("id", token_id)
                .execute()
            )
        except Exception:
            # O feed não deve falhar por causa da telemetria de uso.
            logger.warning("Failed to record calendar feed usage", exc_info=True)

    # ── Geração do .ics ──────────────────────────────────────────────────────

    def _load_slots(self, hospital_id: str, doctor_id: str) -> list[dict]:
        today = datetime.now(timezone.utc).date()
        response = (
            self.db.table("schedule_slots")
            .select("id, slot_date, shift, notes, team_id, " "schedules!inner(hospital_id, status)")
            .eq("doctor_id", doctor_id)
            .eq("schedules.hospital_id", hospital_id)
            # Rascunhos ainda podem mudar; só escala publicada vira compromisso.
            .eq("schedules.status", "published")
            .gte("slot_date", (today - timedelta(days=FEED_PAST_DAYS)).isoformat())
            .lte("slot_date", (today + timedelta(days=FEED_FUTURE_DAYS)).isoformat())
            .order("slot_date", desc=False)
            .limit(MAX_FEED_EVENTS)
            .execute()
        )
        return response.data or []

    def _team_names(self, hospital_id: str, team_ids: set[str]) -> dict[str, str]:
        if not team_ids:
            return {}
        response = (
            self.db.table("hospital_teams")
            .select("id, name")
            .eq("hospital_id", hospital_id)
            .in_("id", sorted(team_ids))
            .execute()
        )
        return {row["id"]: row.get("name") or "" for row in (response.data or [])}

    def build_ics(self, hospital_id: str, doctor_id: str, timezone_info: ZoneInfo) -> str:
        slots = self._load_slots(hospital_id=hospital_id, doctor_id=doctor_id)
        shift_service = ShiftService(db=self.db)
        windows = shift_service.get_shift_windows(hospital_id=hospital_id)
        labels = {
            shift["key"]: shift["label"]
            for shift in shift_service.list_shifts(hospital_id=hospital_id)
        }
        team_names = self._team_names(
            hospital_id=hospital_id,
            team_ids={str(s["team_id"]) for s in slots if s.get("team_id")},
        )

        now_stamp = _utc_stamp(datetime.now(timezone.utc))
        lines = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//Oslo//Escala Medica//PT-BR",
            "CALSCALE:GREGORIAN",
            "METHOD:PUBLISH",
            "X-WR-CALNAME:Meus plantões",
            "X-WR-TIMEZONE:" + str(timezone_info),
            # Sugere ao cliente reconsultar de hora em hora; a escala pode mudar.
            "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
            "X-PUBLISHED-TTL:PT1H",
        ]

        for slot in slots:
            shift_key = str(slot.get("shift") or "")
            start_minutes, end_minutes = windows.get(shift_key, _DEFAULT_SHIFT_MINUTES)
            slot_date = date.fromisoformat(str(slot["slot_date"]).split("T", 1)[0])

            start_local = datetime.combine(
                slot_date, datetime.min.time(), tzinfo=timezone_info
            ) + timedelta(minutes=start_minutes)
            end_local = datetime.combine(
                slot_date, datetime.min.time(), tzinfo=timezone_info
            ) + timedelta(minutes=end_minutes)
            # end <= start significa que o turno vira o dia (ex.: 22:00 → 06:00).
            if end_minutes <= start_minutes:
                end_local += timedelta(days=1)

            summary = labels.get(shift_key, shift_key or "Plantão")
            team_name = team_names.get(str(slot.get("team_id") or ""), "")
            if team_name:
                summary = f"{summary} · {team_name}"

            lines.extend(
                [
                    "BEGIN:VEVENT",
                    f"UID:slot-{slot['id']}@oslo",
                    f"DTSTAMP:{now_stamp}",
                    f"DTSTART:{_utc_stamp(start_local)}",
                    f"DTEND:{_utc_stamp(end_local)}",
                    _fold(f"SUMMARY:{_escape(summary)}"),
                ]
            )
            if team_name:
                lines.append(_fold(f"LOCATION:{_escape(team_name)}"))
            if slot.get("notes"):
                lines.append(_fold(f"DESCRIPTION:{_escape(str(slot['notes']))}"))
            lines.extend(["STATUS:CONFIRMED", "END:VEVENT"])

        lines.append("END:VCALENDAR")
        # RFC 5545 exige CRLF.
        return "\r\n".join(lines) + "\r\n"
