"""Fresh queue schema. UIDs are global across both queues and all attempts."""

import sqlite3

from .const import DATA_PATH

SCHEMA_VERSION = 9

# The waiting view relies on identical column order in both queues.
WAITING_FIELDS = """
        uid INTEGER PRIMARY KEY, type TEXT NOT NULL,
        payload TEXT NOT NULL, sort REAL NOT NULL, priority INTEGER NOT NULL,
        retry INTEGER NOT NULL DEFAULT 0, errors TEXT NOT NULL DEFAULT '[]',
        eta REAL, estimates TEXT, parent_uid INTEGER
"""

SCHEMA = f"""
    BEGIN;
    PRAGMA user_version = {SCHEMA_VERSION};
    CREATE TABLE devices(
        id TEXT PRIMARY KEY NOT NULL, config TEXT NOT NULL, inventory TEXT NOT NULL,
        paused INTEGER NOT NULL, deadline REAL, llm_paused_until INTEGER, llm_skip TEXT,
        seen REAL NOT NULL DEFAULT 0, cpu REAL NOT NULL DEFAULT 0, memory INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE virtual_devices(
        id TEXT PRIMARY KEY NOT NULL, alias TEXT NOT NULL, base_url TEXT NOT NULL,
        api_key TEXT NOT NULL, model TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0,
        offline INTEGER NOT NULL DEFAULT 0, deadline REAL
    );
    CREATE TABLE device_auth(
        device TEXT PRIMARY KEY NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
        serial TEXT, pending TEXT, contact INTEGER NOT NULL, expires INTEGER NOT NULL,
        requested INTEGER NOT NULL DEFAULT 0, approved_until INTEGER NOT NULL DEFAULT 0, presence TEXT
    );
    CREATE TABLE settings(name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
    CREATE TABLE sequence(value INTEGER NOT NULL);
    INSERT INTO sequence VALUES(0);
    CREATE TABLE waiting_media({WAITING_FIELDS},
        CHECK(type IN ('video','photo','whisper','whisper_llm'))
    );
    CREATE TABLE waiting_llm({WAITING_FIELDS}, CHECK(type='llm'));
    CREATE VIEW waiting AS
        SELECT * FROM waiting_media UNION ALL SELECT * FROM waiting_llm;
    CREATE TABLE jobs(
        uid INTEGER PRIMARY KEY, type TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
        sort REAL NOT NULL, priority INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'running' CHECK(state IN ('running','failed','completed')),
        device TEXT NOT NULL, worker_name TEXT NOT NULL, lease TEXT UNIQUE, started REAL,
        progress REAL NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '',
        retry INTEGER NOT NULL, errors TEXT NOT NULL, finished TEXT, result TEXT, parallel INTEGER,
        phase TEXT NOT NULL, eta REAL, estimate TEXT NOT NULL, paused_at REAL, assignment TEXT,
        parent_uid INTEGER, dispatch_eta REAL
    );
    CREATE INDEX job_state ON jobs(state,device);
    CREATE INDEX job_history ON jobs(state,finished DESC,uid DESC);
    CREATE TABLE model_history(
        family TEXT NOT NULL, provider TEXT NOT NULL, device TEXT NOT NULL,
        features TEXT NOT NULL, seconds REAL NOT NULL, units REAL NOT NULL
    );
    CREATE INDEX samples ON model_history(family,provider);
    CREATE TABLE eta_models(
        family TEXT NOT NULL, provider TEXT NOT NULL, count INTEGER NOT NULL, model BLOB NOT NULL,
        PRIMARY KEY(family,provider)
    );
    COMMIT;
"""


def database(*, debug=False):
    path = DATA_PATH / f"queue-v{SCHEMA_VERSION}.sqlite3"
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
            db.executescript(SCHEMA)
        elif empty or version != SCHEMA_VERSION:
            raise ValueError(f"Incompatible schema in {path}. Start with a new manager volume.")
    except Exception:
        db.close()
        raise
    return db


def waiting_table(task_type):
    return "waiting_llm" if task_type == "llm" else "waiting_media"
