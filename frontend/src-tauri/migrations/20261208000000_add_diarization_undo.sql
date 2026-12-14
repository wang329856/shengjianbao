CREATE TABLE diarization_undo (
    meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    transcript_id TEXT PRIMARY KEY REFERENCES transcripts(id) ON DELETE CASCADE,
    previous_speaker TEXT,
    assigned_speaker TEXT NOT NULL
);
CREATE INDEX diarization_undo_meeting ON diarization_undo(meeting_id);
CREATE TABLE diarization_added_speakers (
    meeting_id TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (meeting_id, name),
    FOREIGN KEY (meeting_id, name) REFERENCES meeting_speakers(meeting_id, name) ON DELETE CASCADE
);
CREATE TABLE manual_speaker_assignments (
    transcript_id TEXT PRIMARY KEY REFERENCES transcripts(id) ON DELETE CASCADE
);
