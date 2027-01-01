CREATE VIEW waiting AS
    SELECT * FROM waiting_media
    UNION ALL
    SELECT * FROM waiting_llm;
