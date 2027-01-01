CREATE TABLE jobs (
    uid INTEGER PRIMARY KEY,
    type TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    sort REAL NOT NULL,
    priority INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'running' CHECK(state IN ('running', 'failed', 'completed')),
    device TEXT NOT NULL,
    worker_name TEXT NOT NULL,
    lease TEXT UNIQUE,
    started REAL,
    progress REAL NOT NULL DEFAULT 0,
    detail TEXT NOT NULL DEFAULT '',
    retry INTEGER NOT NULL,
    errors TEXT NOT NULL,
    finished TEXT,
    result TEXT,
    parallel INTEGER,
    phase TEXT NOT NULL,
    eta REAL,
    estimate TEXT NOT NULL,
    paused_at REAL,
    assignment TEXT,
    parent_uid INTEGER,
    dispatch_eta REAL
);
CREATE INDEX job_state ON jobs(state, device);
CREATE INDEX job_history ON jobs(state, finished DESC, uid DESC);
