CREATE TABLE meeting_speakers (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    PRIMARY KEY (meeting_id, name)
);
INSERT OR IGNORE INTO meeting_speakers (meeting_id, name)
SELECT meeting_id, speaker FROM transcripts WHERE speaker IS NOT NULL AND TRIM(speaker) <> '';
-- Preserve labels created by recording, imports and subsequent diarization too.
CREATE TRIGGER transcript_speaker_insert AFTER INSERT ON transcripts
WHEN NEW.speaker IS NOT NULL AND TRIM(NEW.speaker) <> ''
BEGIN
    INSERT OR IGNORE INTO meeting_speakers (meeting_id, name) VALUES (NEW.meeting_id, NEW.speaker);
END;
CREATE TRIGGER transcript_speaker_update AFTER UPDATE OF speaker ON transcripts
WHEN NEW.speaker IS NOT NULL AND TRIM(NEW.speaker) <> ''
BEGIN
    INSERT OR IGNORE INTO meeting_speakers (meeting_id, name) VALUES (NEW.meeting_id, NEW.speaker);
END;
