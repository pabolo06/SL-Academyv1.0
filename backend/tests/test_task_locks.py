"""OSLO-35: a scheduled task runs once per window even with two beats alive."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from core import task_locks
from tasks import micro_learning_tasks
from tasks.invite_resend_tasks import cleanup_invite_resend_operations

CLEANUP_RESULT = {
    "released_count": 0,
    "completed_count": 0,
    "operations_deleted_count": 0,
    "idempotency_deleted_count": 0,
}


class FakeRedis:
    """Minimal stand-in for SET NX EX / GET."""

    def __init__(self):
        self.store = {}
        self.ttl = {}

    def set(self, key, value, nx=False, ex=None):
        if nx and key in self.store:
            return None
        self.store[key] = value
        self.ttl[key] = ex
        return True

    def get(self, key):
        return self.store.get(key)

    def expire_all(self):
        self.store.clear()


@pytest.fixture
def fake_redis():
    redis = FakeRedis()
    with patch("core.task_locks._get_lock_client", return_value=redis):
        yield redis


def test_claim_allows_first_copy_and_blocks_a_second_one(fake_redis):
    assert task_locks._claim("tasks.demo", "id-1", 600) is True
    assert task_locks._claim("tasks.demo", "id-2", 600) is False
    assert fake_redis.ttl["celery:single-run:tasks.demo"] == 600


def test_claim_lets_a_retry_of_the_same_run_through(fake_redis):
    assert task_locks._claim("tasks.demo", "id-1", 600) is True
    assert task_locks._claim("tasks.demo", "id-1", 600) is True


def test_claim_allows_the_next_run_after_the_window(fake_redis):
    assert task_locks._claim("tasks.demo", "id-1", 600) is True
    fake_redis.expire_all()
    assert task_locks._claim("tasks.demo", "id-2", 600) is True


def test_claim_runs_without_lock_when_redis_is_unavailable():
    with patch("core.task_locks._get_lock_client", return_value=None):
        assert task_locks._claim("tasks.demo", "id-1", 600) is True
        assert task_locks._claim("tasks.demo", "id-2", 600) is True


def test_claim_runs_without_lock_when_redis_errors():
    broken = MagicMock()
    broken.set.side_effect = ConnectionError("redis down")
    with patch("core.task_locks._get_lock_client", return_value=broken):
        assert task_locks._claim("tasks.demo", "id-1", 600) is True


def test_lock_client_uses_the_celery_broker_not_redis_url():
    # The worker service in production has CELERY_BROKER_URL but no REDIS_URL.
    with (
        patch.object(task_locks, "_lock_client", None),
        patch.object(
            task_locks.settings, "celery_broker_url", "redis://broker.internal:6379/0"
        ),
        patch.object(task_locks.settings, "redis_url", ""),
        patch.object(task_locks.redis_sync.Redis, "from_url") as from_url,
    ):
        assert task_locks._get_lock_client() is from_url.return_value

    assert from_url.call_args.args[0] == "redis://broker.internal:6379/0"


def test_no_lock_client_for_a_non_redis_broker():
    with (
        patch.object(task_locks, "_lock_client", None),
        patch.object(task_locks.settings, "celery_broker_url", "memory://"),
    ):
        assert task_locks._get_lock_client() is None


def test_direct_run_without_task_id_is_not_locked():
    with (
        patch("core.task_locks._get_lock_client") as get_client,
        patch(
            "tasks.invite_resend_tasks.invite_resend_service.run_operational_cleanup",
            new=AsyncMock(return_value=CLEANUP_RESULT),
        ),
    ):
        assert cleanup_invite_resend_operations.run() == CLEANUP_RESULT
        assert cleanup_invite_resend_operations.run() == CLEANUP_RESULT
    get_client.assert_not_called()


def test_cleanup_runs_once_when_two_beats_send_it(fake_redis):
    with patch(
        "tasks.invite_resend_tasks.invite_resend_service.run_operational_cleanup",
        new=AsyncMock(return_value=CLEANUP_RESULT),
    ) as cleanup:
        first = cleanup_invite_resend_operations.apply(task_id="beat-a")
        second = cleanup_invite_resend_operations.apply(task_id="beat-b")

    assert first.get() == CLEANUP_RESULT
    assert second.get() is None
    cleanup.assert_awaited_once_with()


def test_weekly_scan_runs_once_when_two_beats_send_it(fake_redis):
    db = MagicMock()
    db.table.return_value.select.return_value.is_.return_value.execute.return_value.data = [
        {"id": "hospital-1"}
    ]
    generate = AsyncMock(return_value={"tasks_created": 2, "tasks_resolved": 0})
    with (
        patch.object(micro_learning_tasks.Database, "get_client", return_value=db),
        patch.object(
            micro_learning_tasks.micro_learning_service, "generate_tasks", new=generate
        ),
    ):
        first = micro_learning_tasks.scan_all_hospitals.apply(task_id="beat-a")
        second = micro_learning_tasks.scan_all_hospitals.apply(task_id="beat-b")

    assert first.get()["tasks_created"] == 2
    assert second.get() is None
    generate.assert_awaited_once_with("hospital-1")
