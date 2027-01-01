CREATE TABLE virtual_devices (
    id TEXT PRIMARY KEY NOT NULL,
    alias TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key TEXT NOT NULL,
    model TEXT NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    offline INTEGER NOT NULL DEFAULT 0,
    deadline REAL
);
