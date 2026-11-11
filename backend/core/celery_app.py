"""
SL Academy Platform - Celery Application
Async task queue for long-running AI operations (embeddings, bulk processing).

Usage:
    # Start the worker:
    celery -A core.celery_app worker --loglevel=info --pool=solo
"""

import os
import sys

# Ensure backend directory is in sys.path so tasks can import services/core
_backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from celery import Celery  # noqa: E402
from celery.schedules import crontab  # noqa: E402
from celery.signals import after_setup_logger, after_setup_task_logger  # noqa: E402

from core.config import settings  # noqa: E402
from core.log_streams import split_stderr_handlers  # noqa: E402

celery_app = Celery(
    "sl_academy",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
)


# Celery logs to stderr by default and Railway shows every stderr line as an
# error ("Task ... succeeded", "beat: Starting..."). Send INFO to stdout.
@after_setup_logger.connect
@after_setup_task_logger.connect
def _route_info_logs_to_stdout(logger=None, **_kwargs):
    if logger is not None:
        split_stderr_handlers(logger)


# ── Configuration ──────────────────────────────────────────────────────────────
celery_app.conf.update(
    # Serialization
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    # Timezone
    timezone="UTC",
    enable_utc=True,
    # Reliability: worker acknowledges task AFTER execution (not before)
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    # Result expiry: 1 hour
    result_expires=3600,
    # Task routing
    task_default_queue="default",
    # Retry policy for broker connection
    broker_connection_retry_on_startup=True,
)

# ── Register tasks ───────────────────────────────────────────────────────────
celery_app.conf.include = [
    "tasks.ai_tasks",
    "tasks.watcher_tasks",
    "tasks.invite_resend_tasks",
    "tasks.micro_learning_tasks",
    "tasks.account_deletion_tasks",
]

# ── Celery Beat: periodic task schedule ──────────────────────────────────────
# Beat runs embedded in the worker service (`worker -B`, single replica).
# Automatic Watcher routines remain disabled. Invite resend maintenance is
# operational cleanup only and never calls Supabase Auth or emits a new link.
celery_app.conf.beat_schedule = {
    "account-deletion-audit-delivery": {
        "task": "tasks.account_deletion_tasks.deliver_audits",
        "schedule": crontab(minute="*"),
    },
    "invite-resend-operational-cleanup": {
        "task": "tasks.invite_resend_tasks.cleanup_invite_resend_operations",
        "schedule": crontab(minute="*/15"),
    },
    # Friday 23:00 in Brasília (UTC-3) = Saturday 02:00 UTC, the slot the
    # retired occupational cron used.
    "micro-learning-weekly-scan": {
        "task": "tasks.micro_learning_tasks.scan_all_hospitals",
        "schedule": crontab(minute=0, hour=2, day_of_week=6),
    },
}
