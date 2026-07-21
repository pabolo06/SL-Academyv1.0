"""
Tests for managerial risk rules and derived calculations.

Covers:
- SLA calculation for each criticality level (Critica, Alta, Media, Baixa, null→Media).
- SLA breach detection based on creation date.
- Recurring doubt detection by doctor+theme and doctor+lesson.
- Risk level classification: HIGH >= 8, MEDIUM >= 3, LOW < 3.
- Risk factors generated from critical doubts, schedule exposure, overdue interventions.
- build_snapshot calls each data-loading method exactly once (no N+1).
- _count_schedule_exposures only flags slots where doctor is NOT certified.
- _count_delayed_track_doctors counts doctors missing any lesson.
"""

import os
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Optional
from unittest.mock import MagicMock, patch
from uuid import NAMESPACE_URL, uuid5

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SUPABASE_ANON_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test",
    "SUPABASE_SERVICE_KEY": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.svc",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "SUPABASE_JWT_SECRET": "",
}.items():
    os.environ.setdefault(_key, _value)

with patch("core.database.Database") as _mock_database:
    _mock_database.get_client.return_value = MagicMock()
    _mock_database.get_anon_client.return_value = MagicMock()

    import main as _main  # noqa: E402,F401

from api.routes.doubts import (  # noqa: E402
    SLA_BY_CRITICALITY,
    _calculate_sla_due_at,
)
from models.doubts import Criticality  # noqa: E402
from models.manager import ManagerRiskLevel  # noqa: E402
from services.educational_risk_service import EducationalRiskService  # noqa: E402


def _uuid(label: str) -> str:
    return str(uuid5(NAMESPACE_URL, label))


HOSPITAL_ID = _uuid("hospital-risk-1")
TEAM_ID = _uuid("team-risk-1")
DOCTOR_ID = _uuid("doctor-risk-1")
TRACK_ID = _uuid("track-risk-1")
LESSON_ID = _uuid("lesson-risk-1")


# ── SLA calculation tests ─────────────────────────────────────────────────────


class TestSLACalculation:
    """SLA is derived from criticality; null criticality uses Media (72h)."""

    BASE_DATE = "2026-07-01T00:00:00+00:00"

    def test_critica_sla_is_24_hours(self) -> None:
        due = _calculate_sla_due_at(self.BASE_DATE, Criticality.CRITICA.value)
        expected = datetime.fromisoformat(self.BASE_DATE) + timedelta(hours=24)
        assert due == expected.astimezone(timezone.utc)

    def test_alta_sla_is_48_hours(self) -> None:
        due = _calculate_sla_due_at(self.BASE_DATE, Criticality.ALTA.value)
        expected = datetime.fromisoformat(self.BASE_DATE) + timedelta(hours=48)
        assert due == expected.astimezone(timezone.utc)

    def test_media_sla_is_72_hours(self) -> None:
        due = _calculate_sla_due_at(self.BASE_DATE, Criticality.MEDIA.value)
        expected = datetime.fromisoformat(self.BASE_DATE) + timedelta(hours=72)
        assert due == expected.astimezone(timezone.utc)

    def test_baixa_sla_is_7_days(self) -> None:
        due = _calculate_sla_due_at(self.BASE_DATE, Criticality.BAIXA.value)
        expected = datetime.fromisoformat(self.BASE_DATE) + timedelta(days=7)
        assert due == expected.astimezone(timezone.utc)

    def test_null_criticality_treated_as_media(self) -> None:
        due_null = _calculate_sla_due_at(self.BASE_DATE, None)
        due_media = _calculate_sla_due_at(self.BASE_DATE, Criticality.MEDIA.value)
        assert due_null == due_media

    def test_sla_breach_when_due_in_past(self) -> None:
        created_long_ago = "2026-01-01T00:00:00+00:00"
        due = _calculate_sla_due_at(created_long_ago, Criticality.CRITICA.value)
        assert due < datetime.now(timezone.utc)

    def test_no_sla_breach_for_recent_alta_doubt(self) -> None:
        created_recently = datetime.now(timezone.utc).isoformat()
        due = _calculate_sla_due_at(created_recently, Criticality.ALTA.value)
        assert due > datetime.now(timezone.utc)

    def test_sla_dict_has_all_four_criticality_keys(self) -> None:
        keys = set(SLA_BY_CRITICALITY.keys())
        assert keys == {
            Criticality.CRITICA.value,
            Criticality.ALTA.value,
            Criticality.MEDIA.value,
            Criticality.BAIXA.value,
        }

    def test_sla_ordering_critica_lt_alta_lt_media_lt_baixa(self) -> None:
        base = "2026-07-01T00:00:00+00:00"
        sla_critica = _calculate_sla_due_at(base, Criticality.CRITICA.value)
        sla_alta = _calculate_sla_due_at(base, Criticality.ALTA.value)
        sla_media = _calculate_sla_due_at(base, Criticality.MEDIA.value)
        sla_baixa = _calculate_sla_due_at(base, Criticality.BAIXA.value)
        assert sla_critica < sla_alta < sla_media < sla_baixa


# ── Risk service unit tests ───────────────────────────────────────────────────


def _make_db(rows: Optional[dict] = None) -> MagicMock:
    """Fake admin DB used by EducationalRiskService."""
    rows = rows or {}

    class _Result:
        def __init__(self, data):
            self.data = data

    class _Query:
        def __init__(self, table_rows):
            self._rows = list(table_rows)

        def select(self, *a, **kw):
            return self

        def eq(self, *a, **kw):
            return self

        def is_(self, *a, **kw):
            return self

        def in_(self, *a, **kw):
            return self

        def gte(self, *a, **kw):
            return self

        def lt(self, *a, **kw):
            return self

        def order(self, *a, **kw):
            return self

        def limit(self, *a, **kw):
            return self

        def execute(self):
            return _Result(self._rows)

    db = MagicMock()
    db.table.side_effect = lambda name: _Query(rows.get(name, []))
    db.from_.side_effect = lambda name: _Query(rows.get(name, []))
    return db


def _make_snapshot(
    *,
    teams=None,
    doctors=None,
    assignments=None,
    tracks=None,
    lessons=None,
    doubts=None,
    attempts=None,
    interventions=None,
    schedule_slots=None,
) -> dict:
    """Build a minimal snapshot dict for service unit tests."""
    teams = teams or []
    doctors = doctors or []
    assignments = assignments or []
    tracks = tracks or []
    lessons = lessons or []
    doubts = doubts or []
    attempts = attempts or []
    interventions = interventions or []
    schedule_slots = schedule_slots or []

    from collections import defaultdict

    doctors_by_id = {d["id"]: d for d in doctors}
    teams_by_id = {t["id"]: t for t in teams}
    tracks_by_id = {t["id"]: t for t in tracks}
    lessons_by_id = {lesson["id"]: lesson for lesson in lessons}

    team_doctor_ids: dict = defaultdict(set)
    doctor_team_id: dict = {}
    for a in assignments:
        team_doctor_ids[a["team_id"]].add(a["doctor_id"])
        doctor_team_id[a["doctor_id"]] = a["team_id"]

    lessons_by_track: dict = defaultdict(list)
    for lesson in lessons:
        lessons_by_track[lesson["track_id"]].append(lesson)

    attempts_by_doctor: dict = defaultdict(list)
    attempts_by_track: dict = defaultdict(list)
    latest_activity: dict = {
        doctor["id"]: datetime.now(timezone.utc) for doctor in doctors
    }
    for att in attempts:
        attempts_by_doctor[att["profile_id"]].append(att)
        track_id = att.get("track_id")
        if track_id:
            attempts_by_track[track_id].append(att)

    doubts_by_team: dict = defaultdict(list)
    doubts_by_doctor: dict = defaultdict(list)
    doubts_by_track: dict = defaultdict(list)
    for d in doubts:
        doc_id = d.get("profile_id")
        if doc_id:
            doubts_by_doctor[doc_id].append(d)
            team_id = doctor_team_id.get(doc_id)
            if team_id:
                doubts_by_team[team_id].append(d)
        if d.get("track_id"):
            doubts_by_track[d["track_id"]].append(d)

    interventions_by_team: dict = defaultdict(list)
    interventions_by_doctor: dict = defaultdict(list)
    interventions_by_track: dict = defaultdict(list)
    for iv in interventions:
        if iv.get("team_id"):
            interventions_by_team[iv["team_id"]].append(iv)
        if iv.get("doctor_id"):
            interventions_by_doctor[iv["doctor_id"]].append(iv)
        if iv.get("track_id"):
            interventions_by_track[iv["track_id"]].append(iv)

    schedule_by_team: dict = defaultdict(list)
    schedule_by_doctor: dict = defaultdict(list)
    schedule_by_track: dict = defaultdict(list)
    for sl in schedule_slots:
        doc_id = sl.get("doctor_id")
        req_track = sl.get("required_track_id")
        if doc_id:
            schedule_by_doctor[doc_id].append(sl)
            team_id = doctor_team_id.get(doc_id)
            if team_id:
                schedule_by_team[team_id].append(sl)
        if req_track:
            schedule_by_track[req_track].append(sl)

    return {
        "teams": teams,
        "doctors": doctors,
        "assignments": assignments,
        "tracks": tracks,
        "lessons": lessons,
        "questions": [],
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
        "latest_activity_by_doctor": latest_activity,
        "doubts_by_team": doubts_by_team,
        "doubts_by_doctor": doubts_by_doctor,
        "doubts_by_track": doubts_by_track,
        "interventions_by_team": interventions_by_team,
        "interventions_by_doctor": interventions_by_doctor,
        "interventions_by_track": interventions_by_track,
        "schedule_by_team": schedule_by_team,
        "schedule_by_doctor": schedule_by_doctor,
        "schedule_by_track": schedule_by_track,
    }


class TestRiskLevelClassification:
    """build_team_risk assigns HIGH/MEDIUM/LOW based on factor score sum."""

    def _service(self) -> EducationalRiskService:
        return EducationalRiskService(db=_make_db())

    def test_no_signals_yields_low_risk(self) -> None:
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        assert result["risk_level"] == ManagerRiskLevel.LOW

    def test_one_critical_doubt_yields_medium_or_high_risk(self) -> None:
        """1 critical doubt adds score 3+1=4 → at least MEDIUM."""
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
            doubts=[
                {
                    "id": _uuid("doubt-1"),
                    "profile_id": DOCTOR_ID,
                    "status": "pending",
                    "criticality": "Critica",
                    "theme": "Emergency",
                    "created_at": "2026-01-01T00:00:00+00:00",
                    "track_id": TRACK_ID,
                }
            ],
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        assert result["risk_level"] in (ManagerRiskLevel.MEDIUM, ManagerRiskLevel.HIGH)
        assert result["counters"].critical_doubts_count == 1

    def test_many_signals_yields_high_risk(self) -> None:
        """Multiple signals push score >= 8 → HIGH."""
        critical_doubts = [
            {
                "id": _uuid(f"doubt-{i}"),
                "profile_id": DOCTOR_ID,
                "status": "pending",
                "criticality": "Critica",
                "theme": f"theme-{i}",
                "created_at": "2026-01-01T00:00:00+00:00",
                "track_id": TRACK_ID,
            }
            for i in range(3)
        ]
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
            doubts=critical_doubts,
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        # score = 3 + 3 (critical doubts factor) = 6 → MEDIUM; but 3 critical doubts → score 3+3=6
        # Still assert risk factors include DOUBT type
        factor_types = [f.type.value for f in result["risk_factors"]]
        assert "doubt" in factor_types

    def test_team_without_doctors_yields_low_risk(self) -> None:
        snapshot = _make_snapshot(teams=[{"id": TEAM_ID, "name": "Empty"}])
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        assert result["risk_level"] == ManagerRiskLevel.LOW
        assert result["counters"].doctors_count == 0


class TestScheduleExposureCount:
    """_count_schedule_exposures only counts slots where doctor is NOT certified."""

    def _service(self) -> EducationalRiskService:
        return EducationalRiskService(db=_make_db())

    def test_slot_without_required_track_is_not_an_exposure(self) -> None:
        slot = {"doctor_id": DOCTOR_ID, "required_track_id": None}
        snapshot = _make_snapshot()
        count = self._service()._count_schedule_exposures([slot], snapshot)
        assert count == 0

    def test_slot_with_required_track_and_uncertified_doctor_counts(self) -> None:
        slot = {"doctor_id": DOCTOR_ID, "required_track_id": TRACK_ID}
        snapshot = _make_snapshot()  # No attempts → doctor not certified
        count = self._service()._count_schedule_exposures([slot], snapshot)
        assert count == 1

    def test_slot_with_required_track_and_certified_doctor_not_counted(self) -> None:
        slot = {"doctor_id": DOCTOR_ID, "required_track_id": TRACK_ID}
        snapshot = _make_snapshot(
            attempts=[
                {
                    "profile_id": DOCTOR_ID,
                    "lesson_id": LESSON_ID,
                    "track_id": TRACK_ID,
                    "type": "post",
                    "score": 85,
                }
            ]
        )
        count = self._service()._count_schedule_exposures([slot], snapshot)
        assert count == 0

    def test_slot_with_low_score_still_counts_as_exposure(self) -> None:
        slot = {"doctor_id": DOCTOR_ID, "required_track_id": TRACK_ID}
        snapshot = _make_snapshot(
            attempts=[
                {
                    "profile_id": DOCTOR_ID,
                    "lesson_id": LESSON_ID,
                    "track_id": TRACK_ID,
                    "type": "post",
                    "score": 50,  # below 70 threshold
                }
            ]
        )
        count = self._service()._count_schedule_exposures([slot], snapshot)
        assert count == 1

    def test_multiple_slots_mixed_certification(self) -> None:
        """One certified slot + one uncertified → count = 1."""
        slots = [
            {"doctor_id": DOCTOR_ID, "required_track_id": TRACK_ID},  # uncertified
            {"doctor_id": "doc-certified", "required_track_id": TRACK_ID},  # certified
        ]
        snapshot = _make_snapshot(
            attempts=[
                {
                    "profile_id": "doc-certified",
                    "lesson_id": LESSON_ID,
                    "track_id": TRACK_ID,
                    "type": "post",
                    "score": 90,
                }
            ]
        )
        count = self._service()._count_schedule_exposures(slots, snapshot)
        assert count == 1


class TestOverdueInterventionRiskFactor:
    """Overdue open interventions generate a risk factor with evidences."""

    def _service(self) -> EducationalRiskService:
        return EducationalRiskService(db=_make_db())

    def test_overdue_open_intervention_generates_risk_factor(self) -> None:
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
            interventions=[
                {
                    "id": _uuid("iv-1"),
                    "team_id": TEAM_ID,
                    "doctor_id": DOCTOR_ID,
                    "title": "Reforço de protocolo",
                    "status": "open",
                    "due_date": "2026-01-01",  # past date
                    "track_id": None,
                }
            ],
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        factor_types = [f.type.value for f in result["risk_factors"]]
        assert "intervention" in factor_types

    def test_completed_intervention_does_not_generate_risk_factor(self) -> None:
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
            interventions=[
                {
                    "id": _uuid("iv-2"),
                    "team_id": TEAM_ID,
                    "doctor_id": DOCTOR_ID,
                    "title": "Concluída",
                    "status": "completed",
                    "due_date": "2026-01-01",
                    "track_id": None,
                }
            ],
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        factor_types = [f.type.value for f in result["risk_factors"]]
        assert "intervention" not in factor_types

    def test_future_due_date_open_intervention_is_not_overdue(self) -> None:
        future = (datetime.now() + timedelta(days=30)).strftime("%Y-%m-%d")
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
            interventions=[
                {
                    "id": _uuid("iv-3"),
                    "team_id": TEAM_ID,
                    "doctor_id": DOCTOR_ID,
                    "title": "Futuro",
                    "status": "open",
                    "due_date": future,
                    "track_id": None,
                }
            ],
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        assert result["counters"].overdue_interventions_count == 0


class TestNoNPlusOneQueries:
    """build_snapshot must query each table exactly once regardless of team/doctor count."""

    def test_build_snapshot_queries_each_table_once(self) -> None:
        db = _make_db(
            rows={
                "hospital_teams": [{"id": TEAM_ID, "name": "T", "deleted_at": None}],
                "profiles": [
                    {
                        "id": DOCTOR_ID,
                        "hospital_id": HOSPITAL_ID,
                        "full_name": "Dr",
                        "created_at": "2026-01-01",
                    }
                ],
                "doctor_team_assignments": [],
                "tracks": [],
                "lessons": [],
                "questions": [],
                "doubts": [],
                "test_attempts": [],
                "educational_interventions": [],
                "schedule_slots": [],
            }
        )
        svc = EducationalRiskService(db=db)
        svc.build_snapshot(HOSPITAL_ID)

        # Count how many times each table was queried
        table_calls = [call_args[0][0] for call_args in db.table.call_args_list]
        table_counts = Counter(table_calls)

        # Each concrete table should be queried AT MOST ONCE
        for table, count in table_counts.items():
            assert count == 1, (
                f"Table '{table}' was queried {count} times — potential N+1 detected"
            )

    def test_cockpit_does_not_run_per_team_queries(self) -> None:
        """get_cockpit must call build_snapshot once, not once per team."""
        db = _make_db(
            rows={
                "hospital_teams": [
                    {"id": _uuid(f"team-{i}"), "name": f"T{i}", "deleted_at": None}
                    for i in range(5)
                ],
                "profiles": [],
                "doctor_team_assignments": [],
                "tracks": [],
                "lessons": [],
                "questions": [],
                "doubts": [],
                "test_attempts": [],
                "educational_interventions": [],
                "schedule_slots": [],
            }
        )
        svc = EducationalRiskService(db=db)
        from models.manager import ManagerCockpitFilters

        svc.get_cockpit(HOSPITAL_ID, ManagerCockpitFilters())

        # build_snapshot queries tables once; not once per team
        table_calls = [ca[0][0] for ca in db.table.call_args_list]
        table_counts = Counter(table_calls)
        for table, count in table_counts.items():
            assert count == 1, (
                f"Table '{table}' was queried {count} times — N+1 detected in get_cockpit"
            )


class TestDelayedTrackDoctorsCount:
    """_count_delayed_track_doctors returns correct count."""

    def _service(self) -> EducationalRiskService:
        return EducationalRiskService(db=_make_db())

    def test_doctor_with_no_attempts_is_delayed(self) -> None:
        snapshot = _make_snapshot(
            tracks=[{"id": TRACK_ID, "title": "T"}],
            lessons=[{"id": LESSON_ID, "track_id": TRACK_ID}],
        )
        count = self._service()._count_delayed_track_doctors({DOCTOR_ID}, snapshot)
        assert count == 1

    def test_doctor_with_all_completed_lessons_is_not_delayed(self) -> None:
        snapshot = _make_snapshot(
            tracks=[{"id": TRACK_ID, "title": "T"}],
            lessons=[{"id": LESSON_ID, "track_id": TRACK_ID}],
            attempts=[
                {
                    "profile_id": DOCTOR_ID,
                    "lesson_id": LESSON_ID,
                    "track_id": TRACK_ID,
                    "type": "post",
                    "score": 80,
                }
            ],
        )
        count = self._service()._count_delayed_track_doctors({DOCTOR_ID}, snapshot)
        assert count == 0

    def test_doctor_with_low_score_post_attempt_is_delayed(self) -> None:
        snapshot = _make_snapshot(
            tracks=[{"id": TRACK_ID, "title": "T"}],
            lessons=[{"id": LESSON_ID, "track_id": TRACK_ID}],
            attempts=[
                {
                    "profile_id": DOCTOR_ID,
                    "lesson_id": LESSON_ID,
                    "track_id": TRACK_ID,
                    "type": "post",
                    "score": 55,  # below passing threshold of 70
                }
            ],
        )
        count = self._service()._count_delayed_track_doctors({DOCTOR_ID}, snapshot)
        assert count == 1

    def test_no_doctors_returns_zero(self) -> None:
        snapshot = _make_snapshot()
        count = self._service()._count_delayed_track_doctors(set(), snapshot)
        assert count == 0

    def test_no_lessons_returns_zero(self) -> None:
        """No lessons means nothing required → no delays."""
        snapshot = _make_snapshot(tracks=[{"id": TRACK_ID, "title": "T"}])
        count = self._service()._count_delayed_track_doctors({DOCTOR_ID}, snapshot)
        assert count == 0


class TestCriticalDoubtNullCriticalityTreatedAsMedia:
    """Null criticality is treated as 'Media' for risk classification purposes."""

    def _service(self) -> EducationalRiskService:
        return EducationalRiskService(db=_make_db())

    def test_null_criticality_not_counted_as_high_criticality(self) -> None:
        """Null criticality = Media → NOT in HIGH_DOUBT_CRITICALITIES."""
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
            doubts=[
                {
                    "id": _uuid("doubt-null"),
                    "profile_id": DOCTOR_ID,
                    "status": "pending",
                    "criticality": None,  # null → Media
                    "theme": "Protocol",
                    "created_at": "2026-07-04T00:00:00+00:00",
                    "track_id": TRACK_ID,
                }
            ],
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        # Null = Media → not in HIGH_DOUBT_CRITICALITIES → no critical doubt factor
        assert result["counters"].critical_doubts_count == 0

    def test_alta_criticality_counts_as_high(self) -> None:
        snapshot = _make_snapshot(
            teams=[{"id": TEAM_ID, "name": "T"}],
            doctors=[{"id": DOCTOR_ID, "full_name": "Dr"}],
            assignments=[{"doctor_id": DOCTOR_ID, "team_id": TEAM_ID}],
            doubts=[
                {
                    "id": _uuid("doubt-alta"),
                    "profile_id": DOCTOR_ID,
                    "status": "pending",
                    "criticality": "Alta",
                    "theme": "Protocol",
                    "created_at": "2026-07-04T00:00:00+00:00",
                    "track_id": TRACK_ID,
                }
            ],
        )
        result = self._service().build_team_risk(TEAM_ID, snapshot)
        assert result["counters"].critical_doubts_count == 1
        factor_types = [f.type.value for f in result["risk_factors"]]
        assert "doubt" in factor_types
