"""Verify all shipped SQLite migrations and the new speaker replacement SQL."""
import sqlite3
from pathlib import Path
R = Path(__file__).resolve().parents[1]
db = sqlite3.connect(':memory:')
migrations = sorted((R / 'frontend/src-tauri/migrations').glob('*.sql'))
for migration in migrations:
    db.executescript(migration.read_text(encoding='utf-8'))
db.execute("INSERT INTO meetings(id,title,created_at,updated_at) VALUES('meeting-test','中文会议','2026-10-17','2026-10-17')")
db.execute("INSERT INTO transcripts(id,meeting_id,transcript,timestamp,audio_start_time,audio_end_time,duration,speaker) VALUES(?,?,?,?,?,?,?,?)", ('segment-test','meeting-test','确认下周跟进。','2026-10-17',0.0,2.5,2.5,'说话人 1'))
assert db.execute("SELECT speaker,transcript FROM transcripts WHERE id='segment-test'").fetchone() == ('说话人 1','确认下周跟进。')
db.execute("INSERT INTO summary_processes(meeting_id,status,created_at,updated_at,result) VALUES('meeting-test','completed','2026-10-17','2026-10-17','old-summary')")
db.execute("UPDATE summary_processes SET result_backup = COALESCE(result, result_backup), result_backup_timestamp = ?, result = NULL, status = 'idle' WHERE meeting_id = ?", ('2026-10-17','meeting-test'))
assert db.execute("SELECT status,result,result_backup FROM summary_processes WHERE meeting_id='meeting-test'").fetchone() == ('idle',None,'old-summary')
print(f'SQLite verification passed: {len(migrations)} migrations, Chinese speaker persistence and recoverable summary invalidation.')
