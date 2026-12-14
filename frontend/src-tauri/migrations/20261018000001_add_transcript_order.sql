-- Stable paragraph order survives edits with missing or equal recording times.
ALTER TABLE transcripts ADD COLUMN segment_order INTEGER;

WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (
        PARTITION BY meeting_id ORDER BY audio_start_time, timestamp, id
    ) - 1 AS position FROM transcripts
)
UPDATE transcripts SET segment_order = (SELECT position FROM ranked WHERE ranked.id = transcripts.id);

CREATE INDEX transcripts_meeting_order ON transcripts(meeting_id, segment_order, id);

-- Existing recording/import writers omit this column. Append in their insertion
-- order; writers accepting unordered input sort it before inserting.
CREATE TRIGGER transcripts_append_order AFTER INSERT ON transcripts
WHEN NEW.segment_order IS NULL
BEGIN
    UPDATE transcripts SET segment_order = (
        SELECT COALESCE(MAX(segment_order), -1) + 1 FROM transcripts
        WHERE meeting_id = NEW.meeting_id AND id <> NEW.id
    ) WHERE id = NEW.id;
END;
