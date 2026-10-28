"""OSLO-33: routine log lines go to stdout, warnings and errors stay on stderr."""

import logging
import sys

from core.log_streams import split_stderr_handlers


def _logger_with_stderr_handler(name: str) -> logging.Logger:
    logger = logging.getLogger(name)
    logger.handlers.clear()
    logger.propagate = False
    logger.setLevel(logging.DEBUG)
    handler = logging.StreamHandler(sys.__stderr__)
    handler.setFormatter(logging.Formatter("%(levelname)s|%(message)s"))
    logger.addHandler(handler)
    return logger


def test_info_goes_to_stdout_and_warning_to_stderr(capfd):
    logger = _logger_with_stderr_handler("oslo33.split")

    assert split_stderr_handlers(logger) == 1
    logger.info("startup complete")
    logger.warning("disk almost full")
    logger.error("task failed")

    out, err = capfd.readouterr()
    assert "INFO|startup complete" in out
    assert "disk almost full" not in out
    assert "task failed" not in out
    assert "WARNING|disk almost full" in err
    assert "ERROR|task failed" in err
    assert "startup complete" not in err


def test_debug_respects_original_handler_level(capfd):
    logger = _logger_with_stderr_handler("oslo33.level")
    logger.handlers[0].setLevel(logging.INFO)

    split_stderr_handlers(logger)
    logger.debug("hidden detail")
    logger.info("visible")

    out, _err = capfd.readouterr()
    assert "hidden detail" not in out
    assert "visible" in out


def test_calling_twice_does_not_duplicate_lines(capfd):
    logger = _logger_with_stderr_handler("oslo33.twice")

    assert split_stderr_handlers(logger) == 1
    assert split_stderr_handlers(logger) == 0
    assert len(logger.handlers) == 2
    logger.info("only once")

    out, _err = capfd.readouterr()
    assert out.count("only once") == 1


def test_other_handlers_are_left_alone(tmp_path):
    logger = logging.getLogger("oslo33.others")
    logger.handlers.clear()
    file_handler = logging.FileHandler(tmp_path / "app.log")
    stdout_handler = logging.StreamHandler(sys.__stdout__)
    logger.addHandler(file_handler)
    logger.addHandler(stdout_handler)

    try:
        assert split_stderr_handlers(logger) == 0
        assert logger.handlers == [file_handler, stdout_handler]
    finally:
        file_handler.close()
        logger.handlers.clear()


def test_celery_logger_setup_signal_splits_handlers(capfd):
    from celery.signals import after_setup_logger, after_setup_task_logger

    import core.celery_app  # noqa: F401  (connects the signal receivers)

    for signal, name in (
        (after_setup_logger, "oslo33.celery.root"),
        (after_setup_task_logger, "oslo33.celery.task"),
    ):
        logger = _logger_with_stderr_handler(name)
        signal.send(
            sender=None,
            logger=logger,
            loglevel=logging.INFO,
            logfile=None,
            format="",
            colorize=False,
        )
        logger.info("Task tasks.demo succeeded")

        out, err = capfd.readouterr()
        assert "Task tasks.demo succeeded" in out, name
        assert "Task tasks.demo succeeded" not in err, name
