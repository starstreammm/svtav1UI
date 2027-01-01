CREATE TABLE device_auth (
    device TEXT PRIMARY KEY NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    serial TEXT,
    pending TEXT,
    contact INTEGER NOT NULL,
    expires INTEGER NOT NULL,
    requested INTEGER NOT NULL DEFAULT 0,
    approved_until INTEGER NOT NULL DEFAULT 0,
    presence TEXT
);
