"""
Run a scheduled Celery task at most once per schedule window.

Celery beat runs embedded in the worker (``worker -B``). Whenever two workers
are alive at the same time (more replicas, or old and new containers
overlapping during a deploy), each beat sends the same scheduled task. The
first copy to start claims a Redis key; later copies inside the window skip.

- Retries keep the same task id, so they are allowed through.
- Direct calls (``task.run()``, no task id) are not locked.
- The lock lives on the Celery broker (the worker service has no REDIS_URL,
  only CELERY_BROKER_URL). If it is unavailable the task runs anyway: the
  broker delivers the tasks, so no duplicate can arrive in that state.
"""

import functools
import logging
from typing import Optional

import redis as redis_sync
from celery import current_task

from core.config import settings

logger = logging.getLogger(__name__)

_KEY_PREFIX = "celery:single-run:"

_lock_client: Optional[redis_sync.Redis] = None


def _get_lock_client() -> Optional[redis_sync.Redis]:
    """Redis client on the Celery broker, created on first use."""
    global _lock_client
    if _lock_client is None and settings.celery_broker_url.startswith(
        ("redis://", "rediss://")
    ):
        _lock_client = redis_sync.Redis.from_url(
            settings.celery_broker_url,
            socket_connect_timeout=2,
            socket_timeout=2,
            decode_responses=True,
        )
    return _lock_client


def _claim(task_name: str, task_id: str, window_seconds: int) -> bool:
    """Return True if ``task_id`` may run ``task_name`` in the current window."""
    client = _get_lock_client()
    if client is None:
        logger.warning(
            "Scheduled task lock unavailable; running without it.",
            extra={"task": task_name},
        )
        return True

    key = f"{_KEY_PREFIX}{task_name}"
    try:
        if client.set(key, task_id, nx=True, ex=window_seconds):
            return True
        return client.get(key) == task_id
    except Exception as exc:
        logger.warning(
            "Scheduled task lock failed; running without it.",
            extra={"task": task_name, "error_type": type(exc).__name__},
        )
        return True


def single_run_per_window(window_seconds: int):
    """Skip copies of a scheduled task that start within ``window_seconds``.

    ``window_seconds`` must be shorter than the schedule interval, so the next
    regular run is never blocked.
    """

    def decorator(func):
        @functools.wraps(func)
        def wrapper(*args, **kwargs):
            request = getattr(current_task, "request", None)
            task_id = getattr(request, "id", None)
            task_name = getattr(current_task, "name", None) or func.__name__
            if task_id and not _claim(task_name, task_id, window_seconds):
                logger.info(
                    "Skipped duplicate run of scheduled task.",
                    extra={"task": task_name},
                )
                return None
            return func(*args, **kwargs)

        return wrapper

    return decorator
