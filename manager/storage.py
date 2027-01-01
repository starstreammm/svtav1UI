"""Queue schema initialization and upgrades. UIDs are global across both queues."""

import sqlite3
from pathlib import Path

from .const import DATA_PATH

SQL_PATH = Path(__file__).with_name("sql")
BASE_VERSION = 9  # The database filename stays fixed across in-place upgrades.
SCHEMA_VERSION = 9
SCHEMA_FILES = (
    "00_devices_table.sql",
    "01_virtual_devices_table.sql",
    "02_device_auth_table.sql",
    "03_settings_table.sql",
    "04_sequence_table.sql",
    "05_waiting_media_table.sql",
    "06_waiting_llm_table.sql",
    "07_jobs_table.sql",
    "08_model_history_table.sql",
    "09_eta_models_table.sql",
    "10_waiting_view.sql",
)


def _schema_sql(name):
    return (SQL_PATH / name).read_text(encoding="utf-8")


def database(*, debug=False):
    path = DATA_PATH / f"queue-v{BASE_VERSION}.sqlite3"
    try:
        databases = [p for p in DATA_PATH.iterdir() if p.match("queue-v*.sqlite3")]
    except FileNotFoundError:
        databases = []
    for existing in databases:
        if debug:
            raise FileExistsError(f"Cannot start --test with an existing database: {existing}")
        if existing != path:
            raise FileExistsError(
                f"Cannot import {existing}. Back up the old manager volume and start with a new volume."
            )
    if not debug:
        DATA_PATH.mkdir(mode=0o700, exist_ok=True)
    db = sqlite3.connect(":memory:" if debug else path)
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        empty = db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone() is None
        if empty and version == 0:
            scripts = [_schema_sql(name) for name in SCHEMA_FILES]
            scripts.append("INSERT INTO sequence VALUES(0);")
        elif empty or not BASE_VERSION <= version <= SCHEMA_VERSION:
            raise ValueError(f"Incompatible schema in {path}. Start with a new manager volume.")
        else:
            scripts = [
                _schema_sql(f"{v:02d}_to_{v + 1:02d}_patch.sql") for v in range(version, SCHEMA_VERSION)
            ]
        if scripts:
            db.executescript(
                "\n".join(["BEGIN;", *scripts, f"PRAGMA user_version = {SCHEMA_VERSION};", "COMMIT;"])
            )
    except Exception:
        db.close()
        raise
    return db


def waiting_table(task_type):
    return "waiting_llm" if task_type == "llm" else "waiting_media"
