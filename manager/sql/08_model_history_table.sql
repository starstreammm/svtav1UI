CREATE TABLE model_history (
    family TEXT NOT NULL,
    provider TEXT NOT NULL,
    device TEXT NOT NULL,
    features TEXT NOT NULL,
    seconds REAL NOT NULL,
    units REAL NOT NULL
);
CREATE INDEX samples ON model_history(family, provider);
