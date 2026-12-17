CREATE TABLE topic_memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT NOT NULL REFERENCES notebook_topics(id) ON DELETE CASCADE,
    source TEXT REFERENCES meetings(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('background','decision','task','question','term')),
    body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 320),
    archived INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(topic, kind, body)
);
CREATE INDEX memory_source ON topic_memory(source);
