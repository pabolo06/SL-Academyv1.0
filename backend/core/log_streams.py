"""
Route routine log lines to stdout and keep warnings/errors on stderr.

Railway marks every plain-text line written to stderr as an error. Uvicorn and
Celery attach a stderr StreamHandler by default, so lines such as
"Application startup complete" or "Task ... succeeded" showed up as errors and
hid the real ones.

The original ``sys.__stdout__``/``sys.__stderr__`` streams are used on purpose:
Celery replaces ``sys.stdout``/``sys.stderr`` with a proxy that logs whatever is
written to it, so writing there from a handler would loop.
"""

import logging
import sys


class _StdoutInfoHandler(logging.StreamHandler):
    """Writes records below WARNING to the process stdout."""

    def __init__(self) -> None:
        super().__init__(sys.__stdout__)

    def filter(self, record: logging.LogRecord) -> bool:
        return record.levelno < logging.WARNING and super().filter(record)


class _StderrWarningHandler(logging.StreamHandler):
    """Writes WARNING and above to the process stderr."""

    def __init__(self) -> None:
        super().__init__(sys.__stderr__)


def split_stderr_handlers(logger: logging.Logger) -> int:
    """Replace each stderr StreamHandler of ``logger`` with a stdout/stderr pair.

    Formatter and level of the original handler are kept. Other handlers
    (files, stdout, already split) are left alone, so calling it twice is safe.
    Returns how many handlers were replaced.
    """
    replaced = 0
    for handler in list(logger.handlers):
        if type(handler) is not logging.StreamHandler:
            continue
        if handler.stream not in (sys.stderr, sys.__stderr__):
            continue

        info_handler = _StdoutInfoHandler()
        info_handler.setLevel(handler.level)
        warning_handler = _StderrWarningHandler()
        warning_handler.setLevel(max(handler.level, logging.WARNING))
        for new_handler in (info_handler, warning_handler):
            new_handler.setFormatter(handler.formatter)
            logger.addHandler(new_handler)

        logger.removeHandler(handler)
        replaced += 1
    return replaced
