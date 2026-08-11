"""
Batch aggregation for managerial educational risk signals.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from statistics import mean
from typing import Optional

from fastapi import HTTPException
from supabase import Client

from core.cache import cache_key, get_sync_redis_client
from core.config import settings
from core.database import get_admin_db
from models.doubts import Criticality, DoubtStatus
from models.educational_interventions import InterventionStatus
from models.manager import (
    DoctorDossier,
    DoctorEngagementSummary,
    DoctorRiskSummary,
    DoctorTrackDossierSummary,
    DoubtDossierSummary,
    InterventionDossierSummary,
    ManagerCockpitAction,
    ManagerCockpitFilters,
    ManagerCockpitItem,
    ManagerCockpitResponse,
    ManagerReference,
    ManagerRiskCounters,
    ManagerRiskLevel,
    RiskEvidence,
    RiskFactor,
    RiskFactorType,
    ScheduleSignal,
    TeamDossier,
    TrackDossierSummary,
    TrackManagementIndicator,
    TrackManagementIndicatorsResponse,
    WrongQuestionSummary,
)

OPEN_INTERVENTION_STATUSES = {
    InterventionStatus.OPEN.value,
    InterventionStatus.IN_PROGRESS.value,
}
HIGH_DOUBT_CRITICALITIES = {Criticality.CRITICA.value, Criticality.ALTA.value}
COCKPIT_PAGE_SIZE = 50
COCKPIT_CACHE_TTL_SECONDS = 60
logger = logging.getLogger(__name__)


class EducationalRiskService:
    def __init__(self, db: Optional[Client] = None):
        self.db = db or get_admin_db()

    def get_cockpit(
        self,
        hospital_id: str,
        filters: ManagerCockpitFilters,
        cursor: Optional[str] = None,
    ) -> dict:
        cache_key_value = self._cockpit_cache_key(hospital_id, filters, cursor)
        cached_response = self._get_cached_cockpit(cache_key_value)
        if cached_response is not None:
            return cached_response

        snapshot = self.build_snapshot(hospital_id=hospital_id)
        items = []
        for team in snapshot["teams"]:
            team_id = team["id"]
            if filters.team_id and str(filters.team_id) != team_id:
                continue

            try:
                risk = self.build_team_risk(team_id=team_id, snapshot=snapshot)
            except Exception:
                logger.exception("Manager cockpit team risk calculation failed")
                partial_data = list(snapshot.get("partial_data", []))
                partial_data.append("team_risk_unavailable")
                risk = {
                    "risk_level": ManagerRiskLevel.LOW,
                    "risk_factors": [],
                    "counters": ManagerRiskCounters(),
                    "partial_data": partial_data,
                }
            if filters.risk_level and risk["risk_level"] != filters.risk_level:
                continue

            if filters.has_schedule_exposure is not None:
                has_exposure = risk["counters"].schedule_exposures_count > 0
                if filters.has_schedule_exposure != has_exposure:
                    continue

            if filters.doubt_status or filters.track_id:
                if not self._team_matches_content_filters(
                    team_id=team_id,
                    snapshot=snapshot,
                    doubt_status=filters.doubt_status.value
                    if filters.doubt_status
                    else None,
                    track_id=str(filters.track_id) if filters.track_id else None,
                ):
                    continue

            items.append(
                ManagerCockpitItem(
                    team=ManagerReference(id=team["id"], name=team["name"]),
                    risk_level=risk["risk_level"],
                    risk_factors=risk["risk_factors"],
                    counters=risk["counters"],
                    actions=self._build_actions(team_id, risk["risk_factors"]),
                    partial_data=bool(risk["partial_data"]),
                    partial_data_reason=self._partial_data_reason(risk["partial_data"]),
                )
            )

        items.sort(
            key=lambda item: (
                {ManagerRiskLevel.HIGH: 0, ManagerRiskLevel.MEDIUM: 1}.get(
                    item.risk_level,
                    2,
                ),
                -item.counters.critical_doubts_count,
                item.team.name.casefold(),
            )
        )

        page_start = self._decode_cursor(cursor, filters)
        page_end = page_start + COCKPIT_PAGE_SIZE
        page_items = items[page_start:page_end]
        next_cursor = (
            self._encode_cursor(page_end, filters) if page_end < len(items) else None
        )

        response = ManagerCockpitResponse(
            filters=filters,
            available_filters={
                "teams": [
                    ManagerReference(id=team["id"], name=team["name"])
                    for team in snapshot["teams"]
                ]
            },
            items=page_items,
            generated_at=datetime.now(timezone.utc),
            next_cursor=next_cursor,
        ).model_dump(mode="json")
        self._set_cached_cockpit(cache_key_value, response)
        return response

    def _cockpit_cache_key(
        self,
        hospital_id: str,
        filters: ManagerCockpitFilters,
        cursor: Optional[str],
    ) -> str:
        filter_data = filters.model_dump(mode="json")
        return "manager:cockpit:v1:" + cache_key(hospital_id, filter_data, cursor)

    def _get_cached_cockpit(self, key: str) -> Optional[dict]:
        client = get_sync_redis_client()
        if client is None:
            return None
        try:
            cached_value = client.get(key)
            if not cached_value:
                return None
            return json.loads(cached_value)
        except Exception:
            logger.exception("Manager cockpit cache read failed")
            return None

    def _set_cached_cockpit(self, key: str, response: dict) -> None:
        client = get_sync_redis_client()
        if client is None:
            return
        try:
            client.setex(
                key, COCKPIT_CACHE_TTL_SECONDS, json.dumps(response, default=str)
            )
        except Exception:
            logger.exception("Manager cockpit cache write failed")

    @staticmethod
    def _cursor_filter_fingerprint(filters: ManagerCockpitFilters) -> str:
        payload = json.dumps(filters.model_dump(mode="json"), sort_keys=True)
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()

    def _encode_cursor(self, offset: int, filters: ManagerCockpitFilters) -> str:
        payload = json.dumps(
            {"offset": offset, "filters": self._cursor_filter_fingerprint(filters)},
            separators=(",", ":"),
        ).encode("utf-8")
        encoded_payload = base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")
        signature = hmac.new(
            settings.session_secret_key.encode("utf-8"),
            encoded_payload.encode("ascii"),
            hashlib.sha256,
        ).hexdigest()
        return f"{encoded_payload}.{signature}"

    def _decode_cursor(
        self, cursor: Optional[str], filters: ManagerCockpitFilters
    ) -> int:
        if cursor is None:
            return 0
        try:
            encoded_payload, signature = cursor.split(".", 1)
            expected_signature = hmac.new(
                settings.session_secret_key.encode("utf-8"),
                encoded_payload.encode("ascii"),
                hashlib.sha256,
            ).hexdigest()
            if not hmac.compare_digest(signature, expected_signature):
                raise ValueError("invalid signature")
            padding = "=" * (-len(encoded_payload) % 4)
            payload = json.loads(
                base64.urlsafe_b64decode(f"{encoded_payload}{padding}").decode("utf-8")
            )
            if payload.get("filters") != self._cursor_filter_fingerprint(filters):
                raise ValueError("cursor does not match filters")
            offset = payload["offset"]
            if not isinstance(offset, int) or offset < 0:
                raise ValueError("invalid offset")
            return offset
        except (
            ValueError,
            KeyError,
            TypeError,
            json.JSONDecodeError,
            UnicodeError,
            binascii.Error,
        ) as exc:
            raise HTTPException(
                status_code=400, detail="Invalid cockpit cursor"
            ) from exc

    @staticmethod
    def _partial_data_reason(partial_data: list[str]) -> Optional[str]:
        return ", ".join(partial_data) if partial_data else None

    def build_snapshot(self, hospital_id: str) -> dict:
        teams = self._load_teams(hospital_id)
        partial_data: list[str] = []
        doctors = self._load_optional(
            partial_data, "doctors", self._load_doctors, hospital_id
        )
        assignments = self._load_optional(
            partial_data, "assignments", self._load_assignments, hospital_id
        )
        tracks = self._load_optional(
            partial_data, "tracks", self._load_tracks, hospital_id
        )
        lessons = self._load_optional(
            partial_data,
            "lessons",
            self._load_lessons,
            [track["id"] for track in tracks],
        )
        questions = self._load_optional(
            partial_data,
            "questions",
            self._load_questions,
            [lesson["id"] for lesson in lessons],
        )
        doubts = self._load_optional(
            partial_data, "doubts", self._load_doubts, hospital_id
        )
        attempts = self._load_optional(
            partial_data, "attempts", self._load_attempts, hospital_id
        )
        interventions = self._load_optional(
            partial_data, "interventions", self._load_interventions, hospital_id
        )
        schedule_slots = self._load_optional(
            partial_data, "schedule_slots", self._load_schedule_slots, hospital_id
        )

        doctors_by_id = {row["id"]: row for row in doctors}
        teams_by_id = {row["id"]: row for row in teams}
        tracks_by_id = {row["id"]: row for row in tracks}
        lessons_by_id = {row["id"]: row for row in lessons}

        team_doctor_ids: dict[str, set[str]] = defaultdict(set)
        doctor_team_id: dict[str, str] = {}
        for assignment in assignments:
            doctor_id = assignment["doctor_id"]
            team_id = assignment["team_id"]
            if doctor_id in doctors_by_id and team_id in teams_by_id:
                team_doctor_ids[team_id].add(doctor_id)
                doctor_team_id[doctor_id] = team_id

        lessons_by_track: dict[str, list[dict]] = defaultdict(list)
        for lesson in lessons:
            lessons_by_track[lesson["track_id"]].append(lesson)

        attempts_by_doctor: dict[str, list[dict]] = defaultdict(list)
        attempts_by_track: dict[str, list[dict]] = defaultdict(list)
        latest_activity_by_doctor: dict[str, datetime] = {}
        for attempt in attempts:
            lesson = lessons_by_id.get(attempt.get("lesson_id"))
            if not lesson:
                continue
            track_id = lesson["track_id"]
            attempt["track_id"] = track_id
            attempts_by_doctor[attempt["profile_id"]].append(attempt)
            attempts_by_track[track_id].append(attempt)
            completed_at = self._parse_datetime(attempt.get("completed_at"))
            if completed_at and (
                attempt["profile_id"] not in latest_activity_by_doctor
                or completed_at > latest_activity_by_doctor[attempt["profile_id"]]
            ):
                latest_activity_by_doctor[attempt["profile_id"]] = completed_at

        doubts_by_team: dict[str, list[dict]] = defaultdict(list)
        doubts_by_doctor: dict[str, list[dict]] = defaultdict(list)
        doubts_by_track: dict[str, list[dict]] = defaultdict(list)
        for doubt in doubts:
            doctor_id = doubt.get("profile_id")
            lesson = self._extract_lesson(doubt)
            track = self._extract_track(doubt)
            if lesson:
                doubt["lesson_id"] = lesson.get("id") or doubt.get("lesson_id")
            if track:
                doubt["track_id"] = track.get("id")
            if doctor_id:
                doubts_by_doctor[doctor_id].append(doubt)
                team_id = doctor_team_id.get(doctor_id)
                if team_id:
                    doubts_by_team[team_id].append(doubt)
            if doubt.get("track_id"):
                doubts_by_track[doubt["track_id"]].append(doubt)

        interventions_by_team: dict[str, list[dict]] = defaultdict(list)
        interventions_by_doctor: dict[str, list[dict]] = defaultdict(list)
        interventions_by_track: dict[str, list[dict]] = defaultdict(list)
        for intervention in interventions:
            team_id = intervention.get("team_id")
            if team_id:
                interventions_by_team[team_id].append(intervention)
            if intervention.get("doctor_id"):
                interventions_by_doctor[intervention["doctor_id"]].append(intervention)
            if intervention.get("track_id"):
                interventions_by_track[intervention["track_id"]].append(intervention)

        schedule_by_team: dict[str, list[dict]] = defaultdict(list)
        schedule_by_doctor: dict[str, list[dict]] = defaultdict(list)
        schedule_by_track: dict[str, list[dict]] = defaultdict(list)
        for slot in schedule_slots:
            schedule = slot.get("schedules") or {}
            required_track_id = schedule.get("required_track_id")
            doctor_id = slot.get("doctor_id")
            slot["required_track_id"] = required_track_id
            if doctor_id:
                schedule_by_doctor[doctor_id].append(slot)
                team_id = doctor_team_id.get(doctor_id)
                if team_id:
                    schedule_by_team[team_id].append(slot)
            if required_track_id:
                schedule_by_track[required_track_id].append(slot)

        return {
            "teams": teams,
            "doctors": doctors,
            "assignments": assignments,
            "tracks": tracks,
            "lessons": lessons,
            "questions": questions,
            "doubts": doubts,
            "attempts": attempts,
            "interventions": interventions,
            "schedule_slots": schedule_slots,
            "doctors_by_id": doctors_by_id,
            "teams_by_id": teams_by_id,
            "tracks_by_id": tracks_by_id,
            "lessons_by_id": lessons_by_id,
            "team_doctor_ids": team_doctor_ids,
            "doctor_team_id": doctor_team_id,
            "lessons_by_track": lessons_by_track,
            "attempts_by_doctor": attempts_by_doctor,
            "attempts_by_track": attempts_by_track,
            "latest_activity_by_doctor": latest_activity_by_doctor,
            "doubts_by_team": doubts_by_team,
            "doubts_by_doctor": doubts_by_doctor,
            "doubts_by_track": doubts_by_track,
            "interventions_by_team": interventions_by_team,
            "interventions_by_doctor": interventions_by_doctor,
            "interventions_by_track": interventions_by_track,
            "schedule_by_team": schedule_by_team,
            "schedule_by_doctor": schedule_by_doctor,
            "schedule_by_track": schedule_by_track,
            "partial_data": partial_data,
        }

    @staticmethod
    def _load_optional(
        partial_data: list[str], source: str, loader, *args
    ) -> list[dict]:
        try:
            return loader(*args)
        except Exception:
            logger.exception("Manager cockpit data source unavailable: %s", source)
            partial_data.append(f"{source}_unavailable")
            return []

    def get_team_dossier(self, hospital_id: str, team_id: str) -> dict:
        team = self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        snapshot = self.build_snapshot(hospital_id=hospital_id)
        risk = self.build_team_risk(team_id=team_id, snapshot=snapshot)
        doctor_ids = sorted(snapshot["team_doctor_ids"].get(team_id, set()))

        doctors = []
        for doctor_id in doctor_ids:
            doctor = snapshot["doctors_by_id"].get(doctor_id)
            if not doctor:
                continue
            doctor_risk = self.build_doctor_risk(doctor_id=doctor_id, snapshot=snapshot)
            doctors.append(
                DoctorRiskSummary(
                    doctor=ManagerReference(
                        id=doctor_id, name=doctor.get("full_name") or ""
                    ),
                    risk_level=doctor_risk["risk_level"],
                    risk_factors=doctor_risk["risk_factors"],
                    counters=doctor_risk["counters"],
                )
            )

        dossier = TeamDossier(
            team=ManagerReference(id=team["id"], name=team["name"]),
            risk_level=risk["risk_level"],
            risk_factors=risk["risk_factors"],
            doctors=doctors,
            critical_tracks=self._build_critical_tracks(doctor_ids, snapshot),
            critical_doubts=self._build_doubt_summaries(
                snapshot["doubts_by_team"].get(team_id, []),
                snapshot,
                only_critical=True,
            ),
            interventions=self._build_intervention_summaries(
                snapshot["interventions_by_team"].get(team_id, []),
                snapshot,
            ),
            schedule_signals=self._build_schedule_signals(
                snapshot["schedule_by_team"].get(team_id, []),
                snapshot,
            ),
            partial_data=risk["partial_data"],
        )
        return dossier.model_dump(mode="json")

    def get_doctor_dossier(self, hospital_id: str, doctor_id: str) -> dict:
        doctor = self.get_doctor_or_404(doctor_id=doctor_id, hospital_id=hospital_id)
        snapshot = self.build_snapshot(hospital_id=hospital_id)
        risk = self.build_doctor_risk(doctor_id=doctor_id, snapshot=snapshot)
        team_id = snapshot["doctor_team_id"].get(doctor_id)
        primary_team = None
        if team_id and team_id in snapshot["teams_by_id"]:
            team = snapshot["teams_by_id"][team_id]
            primary_team = ManagerReference(id=team["id"], name=team["name"])

        dossier = DoctorDossier(
            doctor=ManagerReference(
                id=doctor["id"], name=doctor.get("full_name") or ""
            ),
            primary_team=primary_team,
            risk_level=risk["risk_level"],
            risk_factors=risk["risk_factors"],
            tracks=self._build_doctor_tracks(doctor_id, snapshot),
            doubts=self._build_doubt_summaries(
                snapshot["doubts_by_doctor"].get(doctor_id, []),
                snapshot,
                only_critical=False,
            ),
            engagement=self._build_doctor_engagement(doctor_id, snapshot),
            interventions=self._build_intervention_summaries(
                snapshot["interventions_by_doctor"].get(doctor_id, []),
                snapshot,
            ),
            schedule_signals=self._build_schedule_signals(
                snapshot["schedule_by_doctor"].get(doctor_id, []),
                snapshot,
            ),
        )
        return dossier.model_dump(mode="json")

    def get_track_indicators(
        self,
        hospital_id: str,
        track_id: Optional[str] = None,
        team_id: Optional[str] = None,
    ) -> dict:
        if team_id:
            self.get_team_or_404(team_id=team_id, hospital_id=hospital_id)
        snapshot = self.build_snapshot(hospital_id=hospital_id)
        items = []

        for track in snapshot["tracks"]:
            if track_id and track["id"] != track_id:
                continue
            attempts = self._filter_attempts_by_team(
                snapshot["attempts_by_track"].get(track["id"], []),
                team_id,
                snapshot,
            )
            doctor_ids = self._doctor_ids_for_track(track["id"], team_id, snapshot)
            risk_doctors = self._risk_doctors_for_track(
                track["id"], doctor_ids, snapshot
            )
            risk_teams = self._risk_teams_for_track(track["id"], snapshot)

            items.append(
                TrackManagementIndicator(
                    track=ManagerReference(id=track["id"], name=track["title"]),
                    completion_rate=self._completion_rate(
                        doctor_ids, track["id"], snapshot
                    ),
                    delayed_count=self._delayed_count_for_track(
                        doctor_ids, track["id"], snapshot
                    ),
                    pre_test_avg=average_score(attempts, "pre"),
                    post_test_avg=average_score(attempts, "post"),
                    top_wrong_questions=self._top_wrong_questions(
                        track["id"], attempts, snapshot
                    ),
                    risk_teams=risk_teams,
                    risk_doctors=risk_doctors,
                    partial_data=[],
                )
            )

        return TrackManagementIndicatorsResponse(
            filters={"track_id": track_id, "team_id": team_id},
            items=items,
            generated_at=datetime.now(timezone.utc),
        ).model_dump(mode="json")

    def build_team_risk(self, team_id: str, snapshot: dict) -> dict:
        doctor_ids = snapshot["team_doctor_ids"].get(team_id, set())
        doubts = snapshot["doubts_by_team"].get(team_id, [])
        interventions = snapshot["interventions_by_team"].get(team_id, [])
        schedule_slots = snapshot["schedule_by_team"].get(team_id, [])
        attempts = [
            attempt
            for doctor_id in doctor_ids
            for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
        ]

        critical_doubts = [
            doubt
            for doubt in doubts
            if (doubt.get("criticality") or Criticality.MEDIA.value)
            in HIGH_DOUBT_CRITICALITIES
        ]
        pending_doubts = [
            doubt
            for doubt in doubts
            if doubt.get("status") == DoubtStatus.PENDING.value
        ]
        delayed_track_count = self._count_delayed_track_doctors(doctor_ids, snapshot)
        low_test_count = len(
            [attempt for attempt in attempts if float(attempt.get("score") or 0) < 70]
        )
        inactive_count = self._count_inactive_doctors(doctor_ids, snapshot)
        open_interventions = [
            item
            for item in interventions
            if item.get("status") in OPEN_INTERVENTION_STATUSES
        ]
        overdue_interventions = [
            item for item in open_interventions if self._is_overdue(item)
        ]
        schedule_exposures = self._count_schedule_exposures(schedule_slots, snapshot)

        counters = ManagerRiskCounters(
            doctors_count=len(doctor_ids),
            pending_doubts_count=len(pending_doubts),
            critical_doubts_count=len(critical_doubts),
            delayed_tracks_count=delayed_track_count,
            low_test_score_count=low_test_count,
            inactive_doctors_count=inactive_count,
            open_interventions_count=len(open_interventions),
            overdue_interventions_count=len(overdue_interventions),
            schedule_exposures_count=schedule_exposures,
        )
        factors = self._build_factors(counters, critical_doubts, overdue_interventions)
        score = sum(factor.score for factor in factors)
        if score >= 8:
            level = ManagerRiskLevel.HIGH
        elif score >= 3:
            level = ManagerRiskLevel.MEDIUM
        else:
            level = ManagerRiskLevel.LOW

        return {
            "risk_level": level,
            "risk_factors": factors,
            "counters": counters,
            "partial_data": list(snapshot.get("partial_data", [])),
        }

    def build_doctor_risk(self, doctor_id: str, snapshot: dict) -> dict:
        team_id = snapshot["doctor_team_id"].get(doctor_id)
        team_risk = self.build_team_risk(team_id, snapshot) if team_id else None
        doubts = snapshot["doubts_by_doctor"].get(doctor_id, [])
        interventions = snapshot["interventions_by_doctor"].get(doctor_id, [])
        attempts = snapshot["attempts_by_doctor"].get(doctor_id, [])
        schedule_slots = snapshot["schedule_by_doctor"].get(doctor_id, [])

        critical_doubts = [
            doubt
            for doubt in doubts
            if (doubt.get("criticality") or Criticality.MEDIA.value)
            in HIGH_DOUBT_CRITICALITIES
        ]
        counters = ManagerRiskCounters(
            doctors_count=1,
            pending_doubts_count=len(
                [
                    doubt
                    for doubt in doubts
                    if doubt.get("status") == DoubtStatus.PENDING.value
                ]
            ),
            critical_doubts_count=len(critical_doubts),
            delayed_tracks_count=self._count_delayed_track_doctors(
                {doctor_id}, snapshot
            ),
            low_test_score_count=len(
                [
                    attempt
                    for attempt in attempts
                    if float(attempt.get("score") or 0) < 70
                ]
            ),
            inactive_doctors_count=self._count_inactive_doctors({doctor_id}, snapshot),
            open_interventions_count=len(
                [
                    item
                    for item in interventions
                    if item.get("status") in OPEN_INTERVENTION_STATUSES
                ]
            ),
            overdue_interventions_count=len(
                [
                    item
                    for item in interventions
                    if item.get("status") in OPEN_INTERVENTION_STATUSES
                    and self._is_overdue(item)
                ]
            ),
            schedule_exposures_count=self._count_schedule_exposures(
                schedule_slots, snapshot
            ),
        )
        factors = self._build_factors(counters, critical_doubts, interventions)
        score = sum(factor.score for factor in factors)
        level = (
            ManagerRiskLevel.HIGH
            if score >= 8
            else ManagerRiskLevel.MEDIUM
            if score >= 3
            else ManagerRiskLevel.LOW
        )
        if (
            team_risk
            and team_risk["risk_level"] == ManagerRiskLevel.HIGH
            and level == ManagerRiskLevel.LOW
        ):
            level = ManagerRiskLevel.MEDIUM
        return {"risk_level": level, "risk_factors": factors, "counters": counters}

    def _build_factors(
        self,
        counters: ManagerRiskCounters,
        critical_doubts: list[dict],
        interventions: list[dict],
    ) -> list[RiskFactor]:
        factors = []
        if counters.critical_doubts_count:
            factors.append(
                RiskFactor(
                    type=RiskFactorType.DOUBT,
                    label="Dúvidas críticas ou de alta criticidade",
                    score=3 + counters.critical_doubts_count,
                    evidences=[
                        RiskEvidence(
                            source="doubts",
                            label=doubt.get("theme") or "Dúvida crítica",
                            reference_id=doubt.get("id"),
                            occurred_at=doubt.get("created_at"),
                        )
                        for doubt in critical_doubts[:3]
                    ],
                )
            )
        if counters.delayed_tracks_count:
            factors.append(
                RiskFactor(
                    type=RiskFactorType.TRACK,
                    label="Atraso em trilhas educacionais",
                    score=2 + counters.delayed_tracks_count,
                )
            )
        if counters.low_test_score_count:
            factors.append(
                RiskFactor(
                    type=RiskFactorType.TEST,
                    label="Baixo desempenho em testes",
                    score=2 + min(counters.low_test_score_count, 5),
                )
            )
        if counters.inactive_doctors_count:
            factors.append(
                RiskFactor(
                    type=RiskFactorType.INACTIVITY,
                    label="Inatividade educacional recente",
                    score=2 + counters.inactive_doctors_count,
                )
            )
        if counters.schedule_exposures_count:
            factors.append(
                RiskFactor(
                    type=RiskFactorType.SCHEDULE,
                    label="Exposição de escala conectada a trilha obrigatória",
                    score=2 + counters.schedule_exposures_count,
                )
            )
        if counters.overdue_interventions_count:
            factors.append(
                RiskFactor(
                    type=RiskFactorType.INTERVENTION,
                    label="Intervenções educacionais atrasadas",
                    score=3 + counters.overdue_interventions_count,
                    evidences=[
                        RiskEvidence(
                            source="educational_interventions",
                            label=item.get("title") or "Intervenção",
                            reference_id=item.get("id"),
                            value=item.get("status"),
                        )
                        for item in interventions[:3]
                        if self._is_overdue(item)
                    ],
                )
            )
        return factors

    def _team_matches_content_filters(
        self,
        team_id: str,
        snapshot: dict,
        doubt_status: Optional[str],
        track_id: Optional[str],
    ) -> bool:
        if doubt_status:
            doubts = snapshot["doubts_by_team"].get(team_id, [])
            if not any(doubt.get("status") == doubt_status for doubt in doubts):
                return False
        if track_id:
            doctor_ids = snapshot["team_doctor_ids"].get(team_id, set())
            has_track_attempt = any(
                attempt.get("track_id") == track_id
                for doctor_id in doctor_ids
                for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
            )
            has_track_doubt = any(
                doubt.get("track_id") == track_id
                for doubt in snapshot["doubts_by_team"].get(team_id, [])
            )
            has_track_intervention = any(
                item.get("track_id") == track_id
                for item in snapshot["interventions_by_team"].get(team_id, [])
            )
            if not (has_track_attempt or has_track_doubt or has_track_intervention):
                return False
        return True

    def _count_delayed_track_doctors(self, doctor_ids: set[str], snapshot: dict) -> int:
        if not doctor_ids or not snapshot["tracks"]:
            return 0
        delayed_doctors = set()
        for doctor_id in doctor_ids:
            completed_lessons = {
                attempt["lesson_id"]
                for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
                if attempt.get("type") == "post"
                and float(attempt.get("score") or 0) >= 70
            }
            required_lessons = {lesson["id"] for lesson in snapshot["lessons"]}
            if required_lessons and not required_lessons.issubset(completed_lessons):
                delayed_doctors.add(doctor_id)
        return len(delayed_doctors)

    def _count_inactive_doctors(self, doctor_ids: set[str], snapshot: dict) -> int:
        cutoff = datetime.now(timezone.utc) - timedelta(days=30)
        inactive = 0
        for doctor_id in doctor_ids:
            last_activity = snapshot["latest_activity_by_doctor"].get(doctor_id)
            if last_activity is None or last_activity < cutoff:
                inactive += 1
        return inactive

    def _count_schedule_exposures(self, slots: list[dict], snapshot: dict) -> int:
        count = 0
        for slot in slots:
            required_track_id = slot.get("required_track_id")
            if not required_track_id:
                continue
            doctor_attempts = snapshot["attempts_by_doctor"].get(
                slot.get("doctor_id"), []
            )
            certified = any(
                attempt.get("track_id") == required_track_id
                and attempt.get("type") == "post"
                and float(attempt.get("score") or 0) >= 70
                for attempt in doctor_attempts
            )
            if not certified:
                count += 1
        return count

    def _build_actions(
        self,
        team_id: str,
        risk_factors: list,
    ) -> list[ManagerCockpitAction]:
        evidence_ids = sorted(
            {
                evidence.reference_id
                for factor in risk_factors
                for evidence in factor.evidences
                if evidence.reference_id is not None
            },
            key=str,
        )
        enabled = bool(evidence_ids)
        disabled_reason = None if enabled else "insufficient_evidence"
        return [
            ManagerCockpitAction(
                type="open_team_dossier",
                label="Abrir dossiê da equipe",
                href=f"/manager/teams/{team_id}",
                enabled=enabled,
                evidence_ids=evidence_ids,
                disabled_reason=disabled_reason,
            ),
            ManagerCockpitAction(
                type="create_intervention",
                label="Criar intervenção educacional",
                href=f"/manager/interventions?team_id={team_id}",
                enabled=enabled,
                evidence_ids=evidence_ids,
                disabled_reason=disabled_reason,
            ),
        ]

    def _load_teams(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("hospital_teams")
            .select("id, name, description, is_active")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .order("name", desc=False)
            .execute()
        )
        return response.data or []

    def _load_doctors(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("profiles")
            .select("id, full_name, created_at")
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .execute()
        )
        return response.data or []

    def _load_assignments(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("doctor_team_assignments")
            .select("id, doctor_id, team_id")
            .eq("hospital_id", hospital_id)
            .eq("is_primary", True)
            .is_("ended_at", "null")
            .execute()
        )
        return response.data or []

    def _load_tracks(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("tracks")
            .select("id, title, description, required_score")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .order("created_at", desc=True)
            .limit(100)
            .execute()
        )
        return response.data or []

    def _load_lessons(self, track_ids: list[str]) -> list[dict]:
        if not track_ids:
            return []
        response = (
            self.db.table("lessons")
            .select("id, track_id, title")
            .in_("track_id", track_ids)
            .is_("deleted_at", "null")
            .execute()
        )
        return response.data or []

    def _load_questions(self, lesson_ids: list[str]) -> list[dict]:
        if not lesson_ids:
            return []
        response = (
            self.db.table("questions")
            .select("id, lesson_id, type, question_text, correct_option_index")
            .in_("lesson_id", lesson_ids)
            .is_("deleted_at", "null")
            .execute()
        )
        return response.data or []

    def _load_doubts(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("doubts")
            .select(
                "id, profile_id, lesson_id, status, criticality, theme, created_at, "
                "lessons!inner(id, title, track_id, tracks!inner(id, title, hospital_id))"
            )
            .eq("lessons.tracks.hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .order("created_at", desc=True)
            .limit(10000)
            .execute()
        )
        return response.data or []

    def _load_attempts(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("test_attempts")
            .select(
                "id, profile_id, lesson_id, type, score, answers, completed_at, "
                "lessons!inner(id, track_id, tracks!inner(hospital_id))"
            )
            .eq("lessons.tracks.hospital_id", hospital_id)
            .execute()
        )
        return response.data or []

    def _load_interventions(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("educational_interventions")
            .select(
                "id, team_id, doctor_id, track_id, doubt_id, title, status, due_date, "
                "created_at, result_note"
            )
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .execute()
        )
        return response.data or []

    def _load_schedule_slots(self, hospital_id: str) -> list[dict]:
        response = (
            self.db.table("schedule_slots")
            .select(
                "id, doctor_id, slot_date, shift, "
                "schedules!inner(id, hospital_id, required_track_id)"
            )
            .eq("schedules.hospital_id", hospital_id)
            .gte("slot_date", date.today().isoformat())
            .execute()
        )
        return response.data or []

    def get_team_or_404(self, team_id: str, hospital_id: str) -> dict:
        response = (
            self.db.table("hospital_teams")
            .select("id, name")
            .eq("id", team_id)
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Team not found")
        return rows[0]

    def get_doctor_or_404(self, doctor_id: str, hospital_id: str) -> dict:
        response = (
            self.db.table("profiles")
            .select("id, full_name")
            .eq("id", doctor_id)
            .eq("hospital_id", hospital_id)
            .eq("role", "doctor")
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        rows = response.data or []
        if not rows:
            raise HTTPException(status_code=404, detail="Doctor not found")
        return rows[0]

    def _extract_lesson(self, row: dict) -> dict:
        return row.get("lessons") or {}

    def _extract_track(self, row: dict) -> dict:
        lesson = self._extract_lesson(row)
        return lesson.get("tracks") or {}

    def _is_overdue(self, row: dict) -> bool:
        raw_due_date = row.get("due_date")
        if not raw_due_date or row.get("status") not in OPEN_INTERVENTION_STATUSES:
            return False
        return date.fromisoformat(str(raw_due_date)) < datetime.now(timezone.utc).date()

    def _parse_datetime(self, value: Optional[str]) -> Optional[datetime]:
        if not value:
            return None
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            return parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)

    def _build_critical_tracks(
        self, doctor_ids: list[str], snapshot: dict
    ) -> list[TrackDossierSummary]:
        items = []
        for track in snapshot["tracks"]:
            delayed_count = self._delayed_count_for_track(
                doctor_ids, track["id"], snapshot
            )
            track_attempts = [
                attempt
                for attempt in snapshot["attempts_by_track"].get(track["id"], [])
                if attempt.get("profile_id") in doctor_ids
            ]
            low_scores = [
                attempt
                for attempt in track_attempts
                if float(attempt.get("score") or 0) < 70
            ]
            critical_doubts = [
                doubt
                for doubt in snapshot["doubts_by_track"].get(track["id"], [])
                if doubt.get("profile_id") in doctor_ids
                and (doubt.get("criticality") or Criticality.MEDIA.value)
                in HIGH_DOUBT_CRITICALITIES
            ]
            if not delayed_count and not low_scores and not critical_doubts:
                continue
            items.append(
                TrackDossierSummary(
                    track=ManagerReference(id=track["id"], name=track["title"]),
                    completion_rate=self._completion_rate(
                        doctor_ids, track["id"], snapshot
                    ),
                    delayed_count=delayed_count,
                    average_score=average_score(track_attempts, "post"),
                )
            )
        return items

    def _build_doctor_tracks(
        self,
        doctor_id: str,
        snapshot: dict,
    ) -> list[DoctorTrackDossierSummary]:
        doctor_ids = [doctor_id]
        attempts = snapshot["attempts_by_doctor"].get(doctor_id, [])
        items = []
        for track in snapshot["tracks"]:
            track_attempts = [
                attempt
                for attempt in attempts
                if attempt.get("track_id") == track["id"]
            ]
            if not track_attempts and not snapshot["lessons_by_track"].get(track["id"]):
                continue
            items.append(
                DoctorTrackDossierSummary(
                    track=ManagerReference(id=track["id"], name=track["title"]),
                    completion_rate=self._completion_rate(
                        doctor_ids, track["id"], snapshot
                    ),
                    pre_test_avg=average_score(track_attempts, "pre"),
                    post_test_avg=average_score(track_attempts, "post"),
                    delayed_lessons_count=self._delayed_lessons_count(
                        doctor_id,
                        track["id"],
                        snapshot,
                    ),
                )
            )
        return items

    def _build_doubt_summaries(
        self,
        doubts: list[dict],
        snapshot: dict,
        only_critical: bool,
    ) -> list[DoubtDossierSummary]:
        summaries = []
        for doubt in doubts:
            if (
                only_critical
                and (doubt.get("criticality") or Criticality.MEDIA.value)
                not in HIGH_DOUBT_CRITICALITIES
            ):
                continue
            doctor = snapshot["doctors_by_id"].get(doubt.get("profile_id"), {})
            track = snapshot["tracks_by_id"].get(doubt.get("track_id"), {})
            if not doctor or not track:
                continue
            summaries.append(
                DoubtDossierSummary(
                    id=doubt["id"],
                    doctor=ManagerReference(
                        id=doctor["id"], name=doctor.get("full_name") or ""
                    ),
                    track=ManagerReference(id=track["id"], name=track["title"]),
                    status=doubt["status"],
                    criticality=doubt.get("criticality"),
                    theme=doubt.get("theme"),
                    created_at=doubt["created_at"],
                )
            )
        return summaries[:50]

    def _build_intervention_summaries(
        self,
        interventions: list[dict],
        snapshot: dict,
    ) -> list[InterventionDossierSummary]:
        summaries = []
        for item in interventions:
            team = snapshot["teams_by_id"].get(item.get("team_id"))
            doctor = snapshot["doctors_by_id"].get(item.get("doctor_id"))
            track = snapshot["tracks_by_id"].get(item.get("track_id"))
            summaries.append(
                InterventionDossierSummary(
                    id=item["id"],
                    title=item["title"],
                    status=item["status"],
                    team=(
                        ManagerReference(id=team["id"], name=team["name"])
                        if team
                        else None
                    ),
                    doctor=(
                        ManagerReference(
                            id=doctor["id"], name=doctor.get("full_name") or ""
                        )
                        if doctor
                        else None
                    ),
                    track=(
                        ManagerReference(id=track["id"], name=track["title"])
                        if track
                        else None
                    ),
                    due_date=item.get("due_date"),
                    is_overdue=self._is_overdue(item),
                )
            )
        return summaries[:50]

    def _build_schedule_signals(
        self, slots: list[dict], snapshot: dict
    ) -> list[ScheduleSignal]:
        by_track: dict[str, list[dict]] = defaultdict(list)
        for slot in slots:
            if slot.get("required_track_id"):
                by_track[slot["required_track_id"]].append(slot)

        signals = []
        for track_id, track_slots in by_track.items():
            track = snapshot["tracks_by_id"].get(track_id)
            if not track:
                continue
            exposed_doctors = {
                slot.get("doctor_id") for slot in track_slots if slot.get("doctor_id")
            }
            uncertified = {
                doctor_id
                for doctor_id in exposed_doctors
                if not self._doctor_certified_for_track(doctor_id, track_id, snapshot)
            }
            signals.append(
                ScheduleSignal(
                    required_track=ManagerReference(
                        id=track["id"], name=track["title"]
                    ),
                    slots_count=len(track_slots),
                    exposed_doctors_count=len(exposed_doctors),
                    uncertified_doctors_count=len(uncertified),
                )
            )
        return signals

    def _build_doctor_engagement(
        self, doctor_id: str, snapshot: dict
    ) -> DoctorEngagementSummary:
        attempts = snapshot["attempts_by_doctor"].get(doctor_id, [])
        completed_lessons = {
            attempt["lesson_id"]
            for attempt in attempts
            if attempt.get("type") == "post" and float(attempt.get("score") or 0) >= 70
        }
        return DoctorEngagementSummary(
            last_activity_at=snapshot["latest_activity_by_doctor"].get(doctor_id),
            completed_lessons_count=len(completed_lessons),
            pending_doubts_count=len(
                [
                    doubt
                    for doubt in snapshot["doubts_by_doctor"].get(doctor_id, [])
                    if doubt.get("status") == DoubtStatus.PENDING.value
                ]
            ),
            open_interventions_count=len(
                [
                    item
                    for item in snapshot["interventions_by_doctor"].get(doctor_id, [])
                    if item.get("status") in OPEN_INTERVENTION_STATUSES
                ]
            ),
        )

    def _filter_attempts_by_team(
        self,
        attempts: list[dict],
        team_id: Optional[str],
        snapshot: dict,
    ) -> list[dict]:
        if not team_id:
            return attempts
        doctor_ids = snapshot["team_doctor_ids"].get(team_id, set())
        return [
            attempt for attempt in attempts if attempt.get("profile_id") in doctor_ids
        ]

    def _doctor_ids_for_track(
        self,
        track_id: str,
        team_id: Optional[str],
        snapshot: dict,
    ) -> list[str]:
        if team_id:
            return sorted(snapshot["team_doctor_ids"].get(team_id, set()))
        doctor_ids = {
            attempt["profile_id"]
            for attempt in snapshot["attempts_by_track"].get(track_id, [])
            if attempt.get("profile_id")
        }
        doctor_ids.update(
            doubt["profile_id"]
            for doubt in snapshot["doubts_by_track"].get(track_id, [])
            if doubt.get("profile_id")
        )
        doctor_ids.update(
            item["doctor_id"]
            for item in snapshot["interventions_by_track"].get(track_id, [])
            if item.get("doctor_id")
        )
        return sorted(doctor_ids or snapshot["doctors_by_id"].keys())

    def _risk_doctors_for_track(
        self,
        track_id: str,
        doctor_ids: list[str],
        snapshot: dict,
    ) -> list[ManagerReference]:
        risk_doctors = []
        for doctor_id in doctor_ids:
            if self._doctor_is_at_risk_for_track(doctor_id, track_id, snapshot):
                doctor = snapshot["doctors_by_id"].get(doctor_id)
                if doctor:
                    risk_doctors.append(
                        ManagerReference(
                            id=doctor["id"], name=doctor.get("full_name") or ""
                        )
                    )
        return risk_doctors[:20]

    def _risk_teams_for_track(
        self, track_id: str, snapshot: dict
    ) -> list[ManagerReference]:
        teams = []
        for team in snapshot["teams"]:
            doctor_ids = snapshot["team_doctor_ids"].get(team["id"], set())
            if any(
                self._doctor_is_at_risk_for_track(doctor_id, track_id, snapshot)
                for doctor_id in doctor_ids
            ):
                teams.append(ManagerReference(id=team["id"], name=team["name"]))
        return teams

    def _doctor_is_at_risk_for_track(
        self, doctor_id: str, track_id: str, snapshot: dict
    ) -> bool:
        if self._delayed_lessons_count(doctor_id, track_id, snapshot) > 0:
            return True
        attempts = [
            attempt
            for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
            if attempt.get("track_id") == track_id
        ]
        if any(float(attempt.get("score") or 0) < 70 for attempt in attempts):
            return True
        return any(
            (doubt.get("criticality") or Criticality.MEDIA.value)
            in HIGH_DOUBT_CRITICALITIES
            for doubt in snapshot["doubts_by_doctor"].get(doctor_id, [])
            if doubt.get("track_id") == track_id
        )

    def _completion_rate(
        self, doctor_ids: list[str], track_id: str, snapshot: dict
    ) -> float:
        lessons = snapshot["lessons_by_track"].get(track_id, [])
        if not doctor_ids or not lessons:
            return 0.0
        total_required = len(doctor_ids) * len(lessons)
        completed = 0
        for doctor_id in doctor_ids:
            completed += len(
                {
                    attempt["lesson_id"]
                    for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
                    if attempt.get("track_id") == track_id
                    and attempt.get("type") == "post"
                    and float(attempt.get("score") or 0) >= 70
                }
            )
        return round((completed / total_required) * 100, 2)

    def _delayed_count_for_track(
        self,
        doctor_ids: list[str],
        track_id: str,
        snapshot: dict,
    ) -> int:
        return len(
            [
                doctor_id
                for doctor_id in doctor_ids
                if self._delayed_lessons_count(doctor_id, track_id, snapshot) > 0
            ]
        )

    def _delayed_lessons_count(
        self, doctor_id: str, track_id: str, snapshot: dict
    ) -> int:
        lessons = snapshot["lessons_by_track"].get(track_id, [])
        if not lessons:
            return 0
        completed = {
            attempt["lesson_id"]
            for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
            if attempt.get("track_id") == track_id
            and attempt.get("type") == "post"
            and float(attempt.get("score") or 0) >= 70
        }
        return len([lesson for lesson in lessons if lesson["id"] not in completed])

    def _doctor_certified_for_track(
        self, doctor_id: str, track_id: str, snapshot: dict
    ) -> bool:
        return any(
            attempt.get("track_id") == track_id
            and attempt.get("type") == "post"
            and float(attempt.get("score") or 0) >= 70
            for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
        )

    def _top_wrong_questions(
        self,
        track_id: str,
        attempts: list[dict],
        snapshot: dict,
    ) -> list[WrongQuestionSummary]:
        lesson_ids = {
            lesson["id"] for lesson in snapshot["lessons_by_track"].get(track_id, [])
        }
        questions = {
            question["id"]: question
            for question in snapshot["questions"]
            if question.get("lesson_id") in lesson_ids
        }
        wrong_counts: dict[str, int] = defaultdict(int)

        for attempt in attempts:
            answers = attempt.get("answers") or {}
            if not isinstance(answers, dict):
                continue
            for question_id, selected_index in answers.items():
                question = questions.get(str(question_id))
                if not question:
                    continue
                if int(selected_index) != int(question.get("correct_option_index")):
                    wrong_counts[str(question_id)] += 1

        ranked = sorted(wrong_counts.items(), key=lambda item: item[1], reverse=True)[
            :5
        ]
        return [
            WrongQuestionSummary(
                question_id=question_id,
                lesson_id=questions[question_id]["lesson_id"],
                question_text=questions[question_id]["question_text"],
                wrong_count=count,
            )
            for question_id, count in ranked
        ]


def average_score(values: list[dict], test_type: str) -> Optional[float]:
    scores = [float(row["score"]) for row in values if row.get("type") == test_type]
    return round(mean(scores), 2) if scores else None
