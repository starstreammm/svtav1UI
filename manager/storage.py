"""Fresh queue schema. UIDs are global across both queues and all attempts."""

import sqlite3

from .const import DATA_PATH

SCHEMA_VERSION = 8

# The waiting view relies on identical column order in both queues.
WAITING_FIELDS = """
        uid INTEGER PRIMARY KEY, type TEXT NOT NULL,
        payload TEXT NOT NULL, sort REAL NOT NULL, priority INTEGER NOT NULL,
        retry INTEGER DEFAULT 0, errors TEXT DEFAULT '[]', eta REAL, estimates TEXT, parent_uid INTEGER
"""

SCHEMA = f"""
    BEGIN;
    PRAGMA user_version = {SCHEMA_VERSION};
    CREATE TABLE devices(
        id TEXT PRIMARY KEY, config TEXT NOT NULL, paused INTEGER DEFAULT 1,
        deadline REAL, llm_paused_until INTEGER, inventory TEXT, seen REAL DEFAULT 0,
        cpu REAL DEFAULT 0, memory INTEGER DEFAULT 0
    );
    CREATE TABLE virtual_devices(
        id TEXT PRIMARY KEY, alias TEXT NOT NULL, base_url TEXT NOT NULL,
        api_key TEXT NOT NULL, model TEXT NOT NULL, paused INTEGER DEFAULT 0,
        offline INTEGER DEFAULT 0, deadline REAL
    );
    CREATE TABLE device_auth(
        device TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
        serial TEXT, pending TEXT, contact INTEGER NOT NULL, expires INTEGER NOT NULL,
        requested INTEGER DEFAULT 0, approved_until INTEGER DEFAULT 0, presence TEXT
    );
    CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE sequence(value INTEGER NOT NULL);
    INSERT INTO sequence VALUES(0);
    CREATE TABLE waiting_media({WAITING_FIELDS},
        CHECK(type IN ('video','photo','whisper','whisper_llm'))
    );
    CREATE TABLE waiting_llm({WAITING_FIELDS}, CHECK(type='llm'));
    CREATE VIEW waiting AS
        SELECT * FROM waiting_media UNION ALL SELECT * FROM waiting_llm;
    CREATE TABLE jobs(
        uid INTEGER PRIMARY KEY, type TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT,
        sort REAL, priority INTEGER, state TEXT DEFAULT 'running', device TEXT,
        lease TEXT UNIQUE, started REAL, progress REAL DEFAULT 0, detail TEXT DEFAULT '',
        retry INTEGER, errors TEXT, finished TEXT, result TEXT, parallel INTEGER,
        phase TEXT, eta REAL, estimate TEXT, paused_at REAL, assignment TEXT,
        parent_uid INTEGER, worker_name TEXT, dispatch_eta REAL
    );
    CREATE INDEX job_state ON jobs(state,device);
    CREATE INDEX job_history ON jobs(state,finished DESC,uid DESC);
    CREATE TABLE model_history(
        family TEXT, provider TEXT, device TEXT, features TEXT, seconds REAL, units REAL
    );
    CREATE INDEX samples ON model_history(family,provider);
    CREATE TABLE eta_models(
        family TEXT, provider TEXT, count INTEGER, model BLOB, PRIMARY KEY(family,provider)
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
        if not db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone():
            db.executescript(SCHEMA)
        elif db.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION:
            raise ValueError(f"Incompatible schema in {path}. Start with a new manager volume.")
        else:
            # Only a new heartbeat can establish that a worker is still online.
            with db:
                db.execute("UPDATE devices SET seen=0 WHERE seen!=0")
    except Exception:
        db.close()
        raise
    return db


def waiting_table(task_type):
    return "waiting_llm" if task_type == "llm" else "waiting_media"
