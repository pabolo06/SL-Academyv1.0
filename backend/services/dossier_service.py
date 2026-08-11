"""
Managerial dossiers for teams and doctors.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from supabase import Client

from models.doubts import DoubtStatus
from models.educational_interventions import InterventionStatus
from models.manager import (
    DoctorDossier,
    DoctorEngagementSummary,
    DoctorRiskSummary,
    DoctorTrackDossierSummary,
    DoubtDossierSummary,
    InterventionDossierSummary,
    ManagerReference,
    ScheduleSignal,
    TeamDossier,
    TrackDossierSummary,
)
from services.educational_risk_service import EducationalRiskService, average_score


class DossierService:
    def __init__(self, db: Optional[Client] = None):
        self.risk_service = EducationalRiskService(db=db)

    def get_team_dossier(self, hospital_id: str, team_id: str) -> dict:
        team = self.risk_service.get_team_or_404(
            team_id=team_id, hospital_id=hospital_id
        )
        snapshot = self.risk_service.build_snapshot(hospital_id=hospital_id)
        team_risk = self.risk_service.build_team_risk(
            team_id=team_id, snapshot=snapshot
        )
        doctor_ids = sorted(snapshot["team_doctor_ids"].get(team_id, set()))

        doctors = []
        for doctor_id in doctor_ids:
            doctor = snapshot["doctors_by_id"].get(doctor_id)
            if not doctor:
                continue
            risk = self.risk_service.build_doctor_risk(
                doctor_id=doctor_id, snapshot=snapshot
            )
            doctors.append(
                DoctorRiskSummary(
                    doctor=ManagerReference(id=doctor["id"], name=doctor["full_name"]),
                    risk_level=risk["risk_level"],
                    risk_factors=risk["risk_factors"],
                    counters=risk["counters"],
                )
            )

        return TeamDossier(
            team=ManagerReference(id=team["id"], name=team["name"]),
            risk_level=team_risk["risk_level"],
            risk_factors=team_risk["risk_factors"],
            doctors=doctors,
            critical_tracks=self._build_team_tracks(team_id, snapshot),
            critical_doubts=self._build_doubts(
                snapshot["doubts_by_team"].get(team_id, []), snapshot
            ),
            interventions=self._build_interventions(
                snapshot["interventions_by_team"].get(team_id, []),
                snapshot,
            ),
            schedule_signals=self._build_schedule_signals(
                snapshot["schedule_by_team"].get(team_id, []),
                snapshot,
            ),
            partial_data=team_risk["partial_data"],
        ).model_dump(mode="json")

    def get_doctor_dossier(self, hospital_id: str, doctor_id: str) -> dict:
        doctor = self.risk_service.get_doctor_or_404(
            doctor_id=doctor_id, hospital_id=hospital_id
        )
        snapshot = self.risk_service.build_snapshot(hospital_id=hospital_id)
        risk = self.risk_service.build_doctor_risk(
            doctor_id=doctor_id, snapshot=snapshot
        )
        team_id = snapshot["doctor_team_id"].get(doctor_id)
        team = snapshot["teams_by_id"].get(team_id) if team_id else None
        attempts = snapshot["attempts_by_doctor"].get(doctor_id, [])

        return DoctorDossier(
            doctor=ManagerReference(id=doctor["id"], name=doctor["full_name"]),
            primary_team=(
                ManagerReference(id=team["id"], name=team["name"]) if team else None
            ),
            risk_level=risk["risk_level"],
            risk_factors=risk["risk_factors"],
            tracks=self._build_doctor_tracks(doctor_id, snapshot),
            doubts=self._build_doubts(
                snapshot["doubts_by_doctor"].get(doctor_id, []), snapshot
            ),
            engagement=DoctorEngagementSummary(
                last_activity_at=snapshot["latest_activity_by_doctor"].get(doctor_id),
                completed_lessons_count=len(
                    {
                        attempt["lesson_id"]
                        for attempt in attempts
                        if attempt.get("type") == "post"
                        and float(attempt.get("score") or 0) >= 70
                    }
                ),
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
                        for item in snapshot["interventions_by_doctor"].get(
                            doctor_id, []
                        )
                        if item.get("status")
                        in {
                            InterventionStatus.OPEN.value,
                            InterventionStatus.IN_PROGRESS.value,
                        }
                    ]
                ),
            ),
            interventions=self._build_interventions(
                snapshot["interventions_by_doctor"].get(doctor_id, []),
                snapshot,
            ),
            schedule_signals=self._build_schedule_signals(
                snapshot["schedule_by_doctor"].get(doctor_id, []),
                snapshot,
            ),
            partial_data=[],
        ).model_dump(mode="json")

    def _build_team_tracks(
        self, team_id: str, snapshot: dict
    ) -> list[TrackDossierSummary]:
        doctor_ids = snapshot["team_doctor_ids"].get(team_id, set())
        result = []
        for track in snapshot["tracks"]:
            lessons = snapshot["lessons_by_track"].get(track["id"], [])
            if not lessons or not doctor_ids:
                completion_rate = 0.0
                delayed_count = len(doctor_ids)
                scores = []
            else:
                lesson_ids = {lesson["id"] for lesson in lessons}
                completed = 0
                delayed_doctors = 0
                scores = []
                for doctor_id in doctor_ids:
                    attempts = [
                        attempt
                        for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
                        if attempt.get("track_id") == track["id"]
                        and attempt.get("type") == "post"
                    ]
                    completed_lessons = {
                        attempt["lesson_id"]
                        for attempt in attempts
                        if float(attempt.get("score") or 0) >= 70
                    }
                    completed += len(completed_lessons)
                    scores.extend(attempts)
                    if not lesson_ids.issubset(completed_lessons):
                        delayed_doctors += 1
                completion_rate = round(
                    (completed / (len(doctor_ids) * len(lessons))) * 100, 2
                )
                delayed_count = delayed_doctors
            if delayed_count or (average_score(scores, "post") or 100) < 70:
                result.append(
                    TrackDossierSummary(
                        track=ManagerReference(id=track["id"], name=track["title"]),
                        completion_rate=completion_rate,
                        delayed_count=delayed_count,
                        average_score=average_score(scores, "post"),
                    )
                )
        return result

    def _build_doctor_tracks(
        self, doctor_id: str, snapshot: dict
    ) -> list[DoctorTrackDossierSummary]:
        result = []
        attempts = snapshot["attempts_by_doctor"].get(doctor_id, [])
        for track in snapshot["tracks"]:
            lessons = snapshot["lessons_by_track"].get(track["id"], [])
            lesson_ids = {lesson["id"] for lesson in lessons}
            track_attempts = [
                attempt
                for attempt in attempts
                if attempt.get("track_id") == track["id"]
            ]
            completed_lessons = {
                attempt["lesson_id"]
                for attempt in track_attempts
                if attempt.get("type") == "post"
                and float(attempt.get("score") or 0) >= 70
            }
            completion_rate = (
                round((len(completed_lessons) / len(lesson_ids)) * 100, 2)
                if lesson_ids
                else 0.0
            )
            result.append(
                DoctorTrackDossierSummary(
                    track=ManagerReference(id=track["id"], name=track["title"]),
                    completion_rate=completion_rate,
                    pre_test_avg=average_score(track_attempts, "pre"),
                    post_test_avg=average_score(track_attempts, "post"),
                    delayed_lessons_count=max(len(lesson_ids - completed_lessons), 0),
                )
            )
        return result

    def _build_doubts(
        self, doubts: list[dict], snapshot: dict
    ) -> list[DoubtDossierSummary]:
        result = []
        for doubt in doubts:
            doctor = snapshot["doctors_by_id"].get(doubt.get("profile_id"))
            track = snapshot["tracks_by_id"].get(doubt.get("track_id"))
            if not doctor or not track:
                continue
            result.append(
                DoubtDossierSummary(
                    id=doubt["id"],
                    doctor=ManagerReference(id=doctor["id"], name=doctor["full_name"]),
                    track=ManagerReference(id=track["id"], name=track["title"]),
                    status=doubt.get("status"),
                    criticality=doubt.get("criticality"),
                    theme=doubt.get("theme"),
                    created_at=doubt.get("created_at") or datetime.now(timezone.utc),
                )
            )
        return result[:50]

    def _build_interventions(
        self,
        interventions: list[dict],
        snapshot: dict,
    ) -> list[InterventionDossierSummary]:
        result = []
        for item in interventions:
            team = snapshot["teams_by_id"].get(item.get("team_id"))
            doctor = snapshot["doctors_by_id"].get(item.get("doctor_id"))
            track = snapshot["tracks_by_id"].get(item.get("track_id"))
            result.append(
                InterventionDossierSummary(
                    id=item["id"],
                    title=item["title"],
                    status=item["status"],
                    team=ManagerReference(id=team["id"], name=team["name"])
                    if team
                    else None,
                    doctor=(
                        ManagerReference(id=doctor["id"], name=doctor["full_name"])
                        if doctor
                        else None
                    ),
                    track=ManagerReference(id=track["id"], name=track["title"])
                    if track
                    else None,
                    due_date=item.get("due_date"),
                    is_overdue=self.risk_service._is_overdue(item),
                )
            )
        return result[:50]

    def _build_schedule_signals(
        self, slots: list[dict], snapshot: dict
    ) -> list[ScheduleSignal]:
        grouped: dict[str, dict] = {}
        for slot in slots:
            required_track_id = slot.get("required_track_id")
            if not required_track_id:
                continue
            group = grouped.setdefault(
                required_track_id,
                {"slots": 0, "doctors": set(), "uncertified": set()},
            )
            doctor_id = slot.get("doctor_id")
            group["slots"] += 1
            if doctor_id:
                group["doctors"].add(doctor_id)
                attempts = snapshot["attempts_by_doctor"].get(doctor_id, [])
                certified = any(
                    attempt.get("track_id") == required_track_id
                    and attempt.get("type") == "post"
                    and float(attempt.get("score") or 0) >= 70
                    for attempt in attempts
                )
                if not certified:
                    group["uncertified"].add(doctor_id)

        result = []
        for track_id, group in grouped.items():
            track = snapshot["tracks_by_id"].get(track_id)
            result.append(
                ScheduleSignal(
                    required_track=(
                        ManagerReference(id=track["id"], name=track["title"])
                        if track
                        else None
                    ),
                    slots_count=group["slots"],
                    exposed_doctors_count=len(group["doctors"]),
                    uncertified_doctors_count=len(group["uncertified"]),
                )
            )
        return result
