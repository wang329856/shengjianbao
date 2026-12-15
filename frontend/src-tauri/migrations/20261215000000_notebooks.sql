CREATE TABLE notebook_topics (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 60),
    parent TEXT REFERENCES notebook_topics(id) ON DELETE SET NULL,
    template TEXT NOT NULL DEFAULT '',
    words TEXT NOT NULL DEFAULT ''
);
CREATE TABLE meeting_topics (
    meeting TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    topic TEXT NOT NULL REFERENCES notebook_topics(id) ON DELETE CASCADE
);
ALTER TABLE transcripts ADD COLUMN recognition TEXT;
CREATE TABLE optimization_snapshot AS SELECT *, 0 AS locked FROM transcripts WHERE 0;
CREATE INDEX snapshot_by_meeting ON optimization_snapshot(meeting_id);
CREATE TRIGGER remove_optimization_snapshot AFTER DELETE ON meetings BEGIN
    DELETE FROM optimization_snapshot WHERE meeting_id=OLD.id;
END;
