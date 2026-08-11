"""
Manager cockpit facade and track management indicators.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Optional

from supabase import Client

from models.manager import (
    ManagerCockpitFilters,
    ManagerReference,
    TrackManagementIndicator,
    TrackManagementIndicatorsResponse,
    WrongQuestionSummary,
)
from services.educational_risk_service import EducationalRiskService, average_score


class ManagerCockpitService:
    def __init__(self, db: Optional[Client] = None):
        self.risk_service = EducationalRiskService(db=db)
        self.db = self.risk_service.db

    def get_cockpit(
        self,
        hospital_id: str,
        filters: ManagerCockpitFilters,
        cursor: Optional[str] = None,
    ) -> dict:
        return self.risk_service.get_cockpit(
            hospital_id=hospital_id,
            filters=filters,
            cursor=cursor,
        )

    def get_track_indicators(
        self,
        hospital_id: str,
        track_id: Optional[str] = None,
        team_id: Optional[str] = None,
    ) -> dict:
        snapshot = self.risk_service.build_snapshot(hospital_id=hospital_id)
        questions = self._load_questions(
            [lesson["id"] for lesson in snapshot["lessons"]]
        )
        questions_by_track: dict[str, list[dict]] = {}
        for question in questions:
            lesson = snapshot["lessons_by_id"].get(question.get("lesson_id"))
            if lesson:
                questions_by_track.setdefault(lesson["track_id"], []).append(question)

        team_doctor_ids = (
            snapshot["team_doctor_ids"].get(team_id, set())
            if team_id
            else {doctor["id"] for doctor in snapshot["doctors"]}
        )

        items = []
        for track in snapshot["tracks"]:
            if track_id and track["id"] != track_id:
                continue

            lessons = snapshot["lessons_by_track"].get(track["id"], [])
            lesson_ids = {lesson["id"] for lesson in lessons}
            attempts = [
                attempt
                for doctor_id in team_doctor_ids
                for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
                if attempt.get("track_id") == track["id"]
            ]
            completed_pairs = {
                (attempt["profile_id"], attempt["lesson_id"])
                for attempt in attempts
                if attempt.get("type") == "post"
                and float(attempt.get("score") or 0) >= 70
            }
            denominator = len(team_doctor_ids) * len(lesson_ids)
            completion_rate = (
                round((len(completed_pairs) / denominator) * 100, 2)
                if denominator
                else 0.0
            )

            delayed_doctors = []
            risk_doctors = []
            for doctor_id in team_doctor_ids:
                completed_lessons = {
                    lesson_id
                    for profile_id, lesson_id in completed_pairs
                    if profile_id == doctor_id
                }
                doctor_attempts = [
                    attempt
                    for attempt in attempts
                    if attempt.get("profile_id") == doctor_id
                ]
                post_avg = average_score(doctor_attempts, "post")
                if lesson_ids and not lesson_ids.issubset(completed_lessons):
                    delayed_doctors.append(doctor_id)
                if post_avg is not None and post_avg < 70:
                    risk_doctors.append(doctor_id)

            risk_team_ids = self._find_risk_teams(track["id"], snapshot)
            if team_id:
                risk_team_ids = [value for value in risk_team_ids if value == team_id]

            items.append(
                TrackManagementIndicator(
                    track=ManagerReference(id=track["id"], name=track["title"]),
                    completion_rate=completion_rate,
                    delayed_count=len(delayed_doctors),
                    pre_test_avg=average_score(attempts, "pre"),
                    post_test_avg=average_score(attempts, "post"),
                    top_wrong_questions=self._top_wrong_questions(
                        attempts,
                        questions_by_track.get(track["id"], []),
                    ),
                    risk_teams=[
                        ManagerReference(
                            id=risk_team_id,
                            name=snapshot["teams_by_id"][risk_team_id]["name"],
                        )
                        for risk_team_id in risk_team_ids
                        if risk_team_id in snapshot["teams_by_id"]
                    ],
                    risk_doctors=[
                        ManagerReference(
                            id=doctor_id,
                            name=snapshot["doctors_by_id"][doctor_id]["full_name"],
                        )
                        for doctor_id in risk_doctors
                        if doctor_id in snapshot["doctors_by_id"]
                    ][:20],
                    partial_data=[],
                )
            )

        return TrackManagementIndicatorsResponse(
            filters={"track_id": track_id, "team_id": team_id},
            items=items,
            generated_at=datetime.now(timezone.utc),
        ).model_dump(mode="json")

    def _load_questions(self, lesson_ids: list[str]) -> list[dict]:
        if not lesson_ids:
            return []
        response = (
            self.db.table("questions")
            .select("id, lesson_id, question_text, correct_option_index")
            .in_("lesson_id", lesson_ids)
            .is_("deleted_at", "null")
            .execute()
        )
        return response.data or []

    def _top_wrong_questions(
        self,
        attempts: list[dict],
        questions: list[dict],
    ) -> list[WrongQuestionSummary]:
        questions_by_id = {question["id"]: question for question in questions}
        wrong_counter: Counter[str] = Counter()
        for attempt in attempts:
            answers = attempt.get("answers") or {}
            if not isinstance(answers, dict):
                continue
            for question_id, selected_option in answers.items():
                question = questions_by_id.get(question_id)
                if question is None:
                    continue
                if int(selected_option) != int(
                    question.get("correct_option_index", -1)
                ):
                    wrong_counter[question_id] += 1

        result = []
        for question_id, wrong_count in wrong_counter.most_common(5):
            question = questions_by_id[question_id]
            result.append(
                WrongQuestionSummary(
                    question_id=question["id"],
                    lesson_id=question["lesson_id"],
                    question_text=question["question_text"],
                    wrong_count=wrong_count,
                )
            )
        return result

    def _find_risk_teams(self, track_id: str, snapshot: dict) -> list[str]:
        risk_team_ids = []
        lesson_ids = {
            lesson["id"] for lesson in snapshot["lessons_by_track"].get(track_id, [])
        }
        for team_id, doctor_ids in snapshot["team_doctor_ids"].items():
            if not doctor_ids:
                continue
            team_completed = 0
            low_score_count = 0
            for doctor_id in doctor_ids:
                attempts = [
                    attempt
                    for attempt in snapshot["attempts_by_doctor"].get(doctor_id, [])
                    if attempt.get("track_id") == track_id
                ]
                team_completed += len(
                    {
                        attempt["lesson_id"]
                        for attempt in attempts
                        if attempt.get("type") == "post"
                        and float(attempt.get("score") or 0) >= 70
                    }
                )
                if (average_score(attempts, "post") or 100) < 70:
                    low_score_count += 1
            denominator = len(doctor_ids) * len(lesson_ids)
            completion_rate = (
                round((team_completed / denominator) * 100, 2) if denominator else 0.0
            )
            if completion_rate < 70 or low_score_count:
                risk_team_ids.append(team_id)
        return risk_team_ids
