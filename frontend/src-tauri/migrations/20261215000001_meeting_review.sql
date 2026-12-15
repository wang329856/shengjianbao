CREATE TABLE meeting_review (
    meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
    content TEXT NOT NULL
);
CREATE TABLE review_preferences (
    id INTEGER PRIMARY KEY CHECK(id=1),
    words TEXT NOT NULL,
    auto_topic INTEGER NOT NULL DEFAULT 0
);
