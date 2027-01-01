CREATE TABLE eta_models (
    family TEXT NOT NULL,
    provider TEXT NOT NULL,
    count INTEGER NOT NULL,
    model BLOB NOT NULL,
    PRIMARY KEY(family, provider)
);
