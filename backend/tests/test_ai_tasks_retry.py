"""
Unit tests for Celery task retry classification.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import httpx  # noqa: E402
import pytest  # noqa: E402

from tasks.ai_tasks import _handle_task_error  # noqa: E402


class FakeTask:
    def __init__(self):
        self.retry_calls = []

    def retry(self, exc: Exception):
        self.retry_calls.append(exc)
        raise RuntimeError("celery-retry")


def test_transient_celery_error_is_retried():
    task = FakeTask()
    exc = httpx.TimeoutException("timeout")

    with pytest.raises(RuntimeError, match="celery-retry"):
        _handle_task_error(task, "unit_test_task", exc)

    assert task.retry_calls == [exc]


@pytest.mark.parametrize(
    "exc",
    [
        ValueError("bad value"),
        KeyError("missing"),
        AttributeError("missing attr"),
        TypeError("wrong type"),
    ],
)
def test_permanent_celery_error_propagates_without_retry(exc):
    task = FakeTask()

    with pytest.raises(type(exc)):
        _handle_task_error(task, "unit_test_task", exc)

    assert task.retry_calls == []


def test_unknown_celery_error_propagates_without_retry():
    task = FakeTask()
    exc = RuntimeError("unknown")

    with pytest.raises(RuntimeError, match="unknown"):
        _handle_task_error(task, "unit_test_task", exc)

    assert task.retry_calls == []
