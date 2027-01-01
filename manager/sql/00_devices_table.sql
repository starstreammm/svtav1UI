CREATE TABLE devices (
    id TEXT PRIMARY KEY NOT NULL,
    config TEXT NOT NULL,
    inventory TEXT NOT NULL,
    paused INTEGER NOT NULL,
    deadline REAL,
    llm_paused_until INTEGER,
    llm_skip TEXT,
    seen REAL NOT NULL DEFAULT 0,
    cpu REAL NOT NULL DEFAULT 0,
    memory INTEGER NOT NULL DEFAULT 0
);
