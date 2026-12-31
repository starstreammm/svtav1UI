"""One manager process, one writer for the console and daily log files."""

import asyncio
import logging
import sys
from contextlib import contextmanager
from logging.handlers import QueueHandler, QueueListener, TimedRotatingFileHandler
from queue import Queue

from .const import DATA_PATH

log = logging.getLogger("manager")
_records = Queue()


def set_level(level: str):
    log.setLevel(level)
    # Never enable third-party request traces (provider URLs, headers, etc.).
    logging.getLogger().setLevel(max(log.level, logging.WARNING))


async def drain_logs():
    # Uvicorn re-raises SIGTERM after lifespan shutdown, before normal process cleanup.
    await asyncio.to_thread(_records.join)


@contextmanager
def manager_logs(*, persistent: bool):
    outputs = [logging.StreamHandler(sys.stdout)]
    if persistent:
        try:
            DATA_PATH.mkdir(mode=0o700, exist_ok=True)
            directory = DATA_PATH / "logs"
            directory.mkdir(mode=0o700, exist_ok=True)
            outputs.append(
                TimedRotatingFileHandler(
                    directory / "manager.log", when="midnight", backupCount=6, encoding="utf-8"
                )
            )
        except OSError:
            log.exception("Cannot open manager log file; using console only")
    formatter = logging.Formatter("%(asctime)s %(levelname)s %(module)s: %(message)s")
    for output in outputs:
        output.setFormatter(formatter)

    # Keep slow volume writes and rotation off the event loop. Drain on shutdown.
    listener = QueueListener(_records, *outputs)
    handler = QueueHandler(_records)
    root = logging.getLogger()
    set_level("ERROR")
    root.addHandler(handler)
    listener.start()
    try:
        yield
    finally:
        root.removeHandler(handler)
        listener.stop()
        for output in outputs:
            output.close()
