"""Fresh queue schema. UIDs are global across both queues and all attempts."""

import sqlite3

from .const import DATA_PATH

# The waiting view relies on identical column order in both queues.
WAITING_FIELDS = """
        payload TEXT NOT NULL, sort REAL NOT NULL, priority INTEGER NOT NULL,
        retry INTEGER DEFAULT 0, errors TEXT DEFAULT '[]', eta REAL, estimates TEXT, parent_uid INTEGER
"""

SCHEMA = f"""
    BEGIN;
    CREATE TABLE devices(
        id TEXT PRIMARY KEY, config TEXT NOT NULL, paused INTEGER DEFAULT 1,
        deadline REAL, inventory TEXT, seen REAL DEFAULT 0,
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
    CREATE TABLE waiting_media(
        uid INTEGER PRIMARY KEY, type TEXT NOT NULL CHECK(type IN
            ('video','photo','whisper','whisper_llm','whisper_video','whisper_video_llm')),
        {WAITING_FIELDS}
    );
    CREATE TABLE waiting_llm(
        uid INTEGER PRIMARY KEY, type TEXT NOT NULL CHECK(type='llm'),
        {WAITING_FIELDS}
    );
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
    path = DATA_PATH / "queue-v7.sqlite3"
    legacy = DATA_PATH / "queue-v6.sqlite3"
    if debug:
        for existing in (path, legacy):
            try:
                existing.lstat()
            except FileNotFoundError:
                continue
            raise FileExistsError(f"Cannot start --test with an existing database: {existing}")
        db = sqlite3.connect(":memory:")
    else:
        DATA_PATH.mkdir(mode=0o700, exist_ok=True)
        db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    with db:
        if not db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone():
            if not debug and legacy.exists():
                raise FileExistsError(
                    f"Cannot import {legacy}. Back up the old manager volume and start "
                    "with a new volume, or restore a populated v7 database."
                )
            db.executescript(SCHEMA)
        else:
            # Only a new heartbeat can establish that a worker is still online.
            db.execute("UPDATE devices SET seen=0 WHERE seen!=0")
    return db


def waiting_table(task_type):
    return "waiting_llm" if task_type == "llm" else "waiting_media"
