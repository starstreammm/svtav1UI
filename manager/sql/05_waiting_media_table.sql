CREATE TABLE waiting_media (
    uid INTEGER PRIMARY KEY,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    sort REAL NOT NULL,
    priority INTEGER NOT NULL,
    retry INTEGER NOT NULL DEFAULT 0,
    errors TEXT NOT NULL DEFAULT '[]',
    eta REAL,
    estimates TEXT,
    parent_uid INTEGER,
    CHECK(type IN ('video', 'photo', 'whisper', 'whisper_llm'))
);
