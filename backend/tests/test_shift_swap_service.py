"""
Unit tests for shift_swap_service.py
Tests validate_swap_constraints and check_elite_status with a mocked Supabase client.
"""

from datetime import date, timedelta
from unittest.mock import MagicMock, patch

from services.shift_swap_service import (
    _get_hospital_schedule_ids,
    check_elite_status,
    validate_swap_constraints,
    validate_swap_constraints_batch,
)


# ── Fixtures ──────────────────────────────────────────────────────────────────

HOSPITAL_ID = "hosp-1"
REQUESTER_ID = "doc-1"
TARGET_ID = "doc-2"
SLOT_ID = "slot-1"
SCHEDULE_ID = "sched-1"
TOMORROW = (date.today() + timedelta(days=1)).isoformat()


def _mock_db(overrides: dict | None = None) -> MagicMock:
    """
    Returns a minimal Supabase Client mock pre-wired for the happy-path.
    overrides: dict of table → list-of-rows to substitute in the mock.
    """
    overrides = overrides or {}

    defaults: dict[str, list] = {
        "schedules": [{"id": SCHEDULE_ID}],
        "schedule_slots_for_slot": [
            {
                "id": SLOT_ID,
                "doctor_id": REQUESTER_ID,
                "slot_date": TOMORROW,
                "shift": "manhã",
            }
        ],
        "schedule_slots_conflict": [],
        "schedule_slots_adj": [],
        "schedule_slots_week": [],
        "profiles": [
            {"id": REQUESTER_ID, "role": "doctor", "specialty": "cardiology"},
            {"id": TARGET_ID, "role": "doctor", "specialty": "cardiology"},
        ],
        "test_attempts_score": [{"score": 80}, {"score": 90}],
        "test_attempts_passing": [{"lesson_id": "l-1"}, {"lesson_id": "l-2"}],
        "lessons": [{"id": "l-1"}, {"id": "l-2"}],
    }
    defaults.update(overrides)

    # Chainable query builder mock
    def _make_builder(rows):
        b = MagicMock()
        b.select.return_value = b
        b.eq.return_value = b
        b.in_.return_value = b
        b.gte.return_value = b
        b.lte.return_value = b
        b.not_ = b
        b.is_.return_value = b
        b.limit.return_value = b
        result = MagicMock()
        result.data = rows
        b.execute.return_value = result
        return b

    # Route table() calls based on a call counter per table name
    call_counts: dict[str, int] = {}

    def _table(name):
        call_counts[name] = call_counts.get(name, 0) + 1
        count = call_counts[name]

        if name == "schedules":
            return _make_builder(defaults["schedules"])

        if name == "schedule_slots":
            # 1st call = slot fetch, 2nd = conflict, 3rd = adj rest, 4th = week.
            # The batch validator reads every candidate in one query per rule, so
            # each row must carry doctor_id for the grouping to work.
            mapping = {
                1: defaults["schedule_slots_for_slot"],
                2: defaults["schedule_slots_conflict"],
                3: defaults["schedule_slots_adj"],
                4: defaults["schedule_slots_week"],
            }
            return _make_builder(mapping.get(count, []))

        if name == "profiles":
            return _make_builder(defaults["profiles"])

        if name == "test_attempts":
            if count == 1:
                return _make_builder(defaults["test_attempts_score"])
            return _make_builder(defaults["test_attempts_passing"])

        if name == "lessons":
            return _make_builder(defaults["lessons"])

        return _make_builder([])

    db = MagicMock()
    db.table.side_effect = _table
    return db


# ── _get_hospital_schedule_ids ────────────────────────────────────────────────


class TestGetHospitalScheduleIds:
    def test_returns_ids(self):
        db = _mock_db()
        ids = _get_hospital_schedule_ids(db, HOSPITAL_ID)
        assert ids == [SCHEDULE_ID]

    def test_raises_on_error(self):
        db = MagicMock()
        db.table.side_effect = Exception("DB down")
        try:
            _get_hospital_schedule_ids(db, HOSPITAL_ID)
        except Exception as exc:
            assert str(exc) == "DB down"
        else:
            raise AssertionError("Expected _get_hospital_schedule_ids to fail closed")


# ── validate_swap_constraints — Happy Path ────────────────────────────────────


class TestValidateSwapConstraintsHappyPath:
    def test_valid_swap_returns_no_warnings(self):
        db = _mock_db()
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        assert result.is_valid is True
        assert result.warnings == []

    def test_specialty_is_not_checked_without_schema_column(self):
        db = _mock_db(
            {
                "profiles": [
                    {"id": REQUESTER_ID, "role": "doctor", "specialty": "cardiology"},
                    {"id": TARGET_ID, "role": "doctor", "specialty": "neurology"},
                ]
            }
        )
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        assert result.is_valid is True
        codes = [w.code for w in result.warnings]
        assert "SPECIALTY_MISMATCH" not in codes


# ── validate_swap_constraints — Hard Blocks ───────────────────────────────────


class TestValidateSwapConstraintsHardBlocks:
    def test_slot_not_found_blocks(self):
        db = _mock_db({"schedule_slots_for_slot": []})
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        assert result.is_valid is False
        assert any(w.code == "SLOT_NOT_FOUND" for w in result.warnings)

    def test_target_conflict_warns_without_blocking(self):
        """Plantão no mesmo dia é sinalizado, não recusado.

        O hospital escala o mesmo médico em manhã, tarde e noite do mesmo dia, e
        tratar isso como erro impedia trocas legítimas.
        """
        db = _mock_db(
            {"schedule_slots_conflict": [{"id": "other-slot", "doctor_id": TARGET_ID}]}
        )
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        assert result.is_valid is True
        conflicts = [w for w in result.warnings if w.code == "TARGET_CONFLICT"]
        assert conflicts, "o gestor precisa continuar vendo o plantão no mesmo dia"
        assert all(w.severity == "warning" for w in conflicts)

    def test_role_mismatch_blocks(self):
        db = _mock_db(
            {
                "profiles": [
                    {"id": REQUESTER_ID, "role": "doctor", "specialty": None},
                    {"id": TARGET_ID, "role": "nurse", "specialty": None},
                ]
            }
        )
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        assert result.is_valid is False
        assert any(w.code == "ROLE_MISMATCH" for w in result.warnings)

    def test_rest_violation_warns_without_blocking(self):
        prev_day = (date.fromisoformat(TOMORROW) - timedelta(days=1)).isoformat()
        db = _mock_db(
            {
                "schedule_slots_adj": [
                    {"doctor_id": TARGET_ID, "slot_date": prev_day, "shift": "noite"}
                ]
            }
        )
        # "manhã" next day after "noite" = 07:00 - 07:00 (next day end) = 0h gap < 11h
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        # O intervalo curto continua visível para o gestor, mas não veta a troca.
        assert result.is_valid is True
        violations = [w for w in result.warnings if w.code == "REST_VIOLATION"]
        assert violations, "o risco de fadiga precisa continuar sendo sinalizado"
        assert all(w.severity == "warning" for w in violations)

    def test_workload_warning_does_not_block(self):
        # 5 slots in same week = warning only, not error
        db = _mock_db(
            {
                "schedule_slots_week": [
                    {"id": f"s{i}", "doctor_id": REQUESTER_ID} for i in range(5)
                ],
            }
        )
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        assert result.is_valid is True
        codes = [w.code for w in result.warnings]
        assert "WORKLOAD_EXCEEDED" in codes
        assert all(
            w.severity != "error"
            for w in result.warnings
            if w.code == "WORKLOAD_EXCEEDED"
        )


# ── validate_swap_constraints — Unknown Shift ─────────────────────────────────


class TestValidateSwapConstraintsUnknownShift:
    def test_unknown_swap_shift_emits_warning(self):
        db = _mock_db(
            {
                "schedule_slots_for_slot": [
                    {
                        "id": SLOT_ID,
                        "doctor_id": REQUESTER_ID,
                        "slot_date": TOMORROW,
                        "shift": "xyz_shift",
                    }
                ]
            }
        )
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        # Unknown shift should NOT block the swap — only warn
        assert result.is_valid is True
        assert any(w.code == "UNKNOWN_SHIFT" for w in result.warnings)

    def test_unknown_adjacent_shift_skipped_silently(self):
        prev_day = (date.fromisoformat(TOMORROW) - timedelta(days=1)).isoformat()
        db = _mock_db(
            {
                "schedule_slots_adj": [
                    {
                        "doctor_id": TARGET_ID,
                        "slot_date": prev_day,
                        "shift": "unknown_shift",
                    }
                ]
            }
        )
        # No REST_VIOLATION should fire — unknown adjacent shift is skipped
        result = validate_swap_constraints(
            db=db,
            requester_id=REQUESTER_ID,
            target_id=TARGET_ID,
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        assert not any(w.code == "REST_VIOLATION" for w in result.warnings)


# ── validate_swap_constraints_batch ───────────────────────────────────────────


class TestValidateSwapConstraintsBatch:
    def test_query_count_does_not_grow_with_candidates(self):
        """
        Regression guard for the "Request timeout" on the swap screen: the old
        per-candidate loop made the round-trips scale with team size.
        """

        def _count_queries(candidates: int) -> int:
            db = _mock_db()
            validate_swap_constraints_batch(
                db=db,
                requester_id=REQUESTER_ID,
                target_ids=[f"doc-{i}" for i in range(candidates)],
                slot_id=SLOT_ID,
                hospital_id=HOSPITAL_ID,
            )
            return db.table.call_count

        assert _count_queries(2) == _count_queries(50)

    def test_returns_one_result_per_candidate(self):
        db = _mock_db()
        results = validate_swap_constraints_batch(
            db=db,
            requester_id=REQUESTER_ID,
            target_ids=[TARGET_ID, "doc-3", TARGET_ID],
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )
        # Duplicates collapse; every distinct candidate gets a verdict.
        assert set(results) == {TARGET_ID, "doc-3"}

    def test_conflict_warns_only_the_affected_candidate(self):
        db = _mock_db(
            {
                "schedule_slots_conflict": [{"id": "other-slot", "doctor_id": "doc-3"}],
                "profiles": [
                    {"id": REQUESTER_ID, "role": "doctor"},
                    {"id": TARGET_ID, "role": "doctor"},
                    {"id": "doc-3", "role": "doctor"},
                ],
            }
        )
        results = validate_swap_constraints_batch(
            db=db,
            requester_id=REQUESTER_ID,
            target_ids=[TARGET_ID, "doc-3"],
            slot_id=SLOT_ID,
            hospital_id=HOSPITAL_ID,
        )

        # Ambos seguem elegíveis; só o candidato com plantão no dia recebe o aviso.
        assert results[TARGET_ID].is_valid is True
        assert results["doc-3"].is_valid is True
        assert not any(w.code == "TARGET_CONFLICT" for w in results[TARGET_ID].warnings)
        assert any(w.code == "TARGET_CONFLICT" for w in results["doc-3"].warnings)


# ── check_elite_status ────────────────────────────────────────────────────────


class TestCheckEliteStatus:
    def _make_db(self, scores, passed_ids, total_lessons):
        db = MagicMock()
        call_counts: dict[str, int] = {}

        def _table(name):
            call_counts[name] = call_counts.get(name, 0) + 1
            count = call_counts[name]
            b = MagicMock()
            b.select.return_value = b
            b.eq.return_value = b
            b.gte.return_value = b
            b.in_.return_value = b
            b.not_ = b
            b.is_.return_value = b
            result = MagicMock()
            if name == "test_attempts":
                result.data = (
                    scores if count == 1 else [{"lesson_id": lid} for lid in passed_ids]
                )
            elif name == "tracks":
                # H-01 fix: check_elite_status now pre-fetches track IDs before lessons
                result.data = [{"id": "track-1"}] if total_lessons > 0 else []
            elif name == "lessons":
                result.data = [{"id": f"l-{i}"} for i in range(total_lessons)]
            else:
                result.data = []
            b.execute.return_value = result
            return b

        db.table.side_effect = _table
        return db

    def test_elite_qualifies_when_both_thresholds_met(self):
        db = self._make_db(
            scores=[{"score": 80}, {"score": 90}],
            passed_ids=["l-0", "l-1", "l-2", "l-3", "l-4"],
            total_lessons=5,
        )
        with patch("core.config.settings") as mock_settings:
            mock_settings.scoring_pass_threshold = 70.0
            is_elite, avg, pct = check_elite_status(db, REQUESTER_ID, HOSPITAL_ID)

        assert is_elite is True
        assert avg == 85.0
        assert pct == 100.0

    def test_not_elite_when_score_below_threshold(self):
        db = self._make_db(
            scores=[{"score": 50}, {"score": 60}],
            passed_ids=["l-0", "l-1", "l-2", "l-3", "l-4"],
            total_lessons=5,
        )
        with patch("core.config.settings") as mock_settings:
            mock_settings.scoring_pass_threshold = 70.0
            is_elite, avg, pct = check_elite_status(db, REQUESTER_ID, HOSPITAL_ID)

        assert is_elite is False
        assert avg == 55.0

    def test_not_elite_when_completion_below_threshold(self):
        db = self._make_db(
            scores=[{"score": 80}, {"score": 90}],
            passed_ids=["l-0"],  # only 1 of 5 passed
            total_lessons=5,
        )
        with patch("core.config.settings") as mock_settings:
            mock_settings.scoring_pass_threshold = 70.0
            is_elite, avg, pct = check_elite_status(db, REQUESTER_ID, HOSPITAL_ID)

        assert is_elite is False
        assert pct == 20.0

    def test_no_attempts_returns_not_elite(self):
        db = self._make_db(scores=[], passed_ids=[], total_lessons=5)
        with patch("core.config.settings") as mock_settings:
            mock_settings.scoring_pass_threshold = 70.0
            is_elite, avg, pct = check_elite_status(db, REQUESTER_ID, HOSPITAL_ID)

        assert is_elite is False
        assert avg == 0.0
        assert pct == 0.0

    def test_no_lessons_in_hospital_returns_not_elite(self):
        db = self._make_db(scores=[{"score": 95}], passed_ids=[], total_lessons=0)
        with patch("core.config.settings") as mock_settings:
            mock_settings.scoring_pass_threshold = 70.0
            is_elite, avg, pct = check_elite_status(db, REQUESTER_ID, HOSPITAL_ID)

        assert is_elite is False
        assert pct == 0.0

    def test_db_error_returns_safe_defaults(self):
        db = MagicMock()
        db.table.side_effect = Exception("connection lost")
        is_elite, avg, pct = check_elite_status(db, REQUESTER_ID, HOSPITAL_ID)
        assert is_elite is False
        assert avg == 0.0
        assert pct == 0.0
