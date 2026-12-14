"""Check the actual native summary-settings upsert against shipped SQLite migrations."""
from pathlib import Path
import re
import sqlite3

root = Path(__file__).resolve().parents[1]
source = (root / 'frontend/src-tauri/src/api/api.rs').read_text(encoding='utf-8')
statement = re.search(r'sqlx::query\("(INSERT INTO settings \(id,provider,model,whisperModel,ollamaEndpoint,customOpenAIConfig\).*?)"\)', source).group(1)
db = sqlite3.connect(':memory:')
for migration in sorted((root / 'frontend/src-tauri/migrations').glob('*.sql')):
    db.executescript(migration.read_text(encoding='utf-8'))
db.execute("INSERT OR REPLACE INTO settings (id,provider,model,whisperModel,customOpenAIConfig) VALUES ('1','builtin-ai','old-model','large-v3','old-config')")
db.commit()
previous = db.execute("SELECT provider,model,customOpenAIConfig FROM settings WHERE id='1'").fetchone()
db.execute("CREATE TRIGGER fail_settings BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END")
try:
    with db:
        db.execute(statement, ('custom-openai', 'new-model', 'large-v3', None, 'new-config'))
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError('Expected simulated write failure')
assert db.execute("SELECT provider,model,customOpenAIConfig FROM settings WHERE id='1'").fetchone() == previous
db.execute('DROP TRIGGER fail_settings')
with db:
    db.execute(statement, ('custom-openai', 'new-model', 'large-v3', None, 'new-config'))
assert db.execute("SELECT provider,model,customOpenAIConfig FROM settings WHERE id='1'").fetchone() == ('custom-openai', 'new-model', 'new-config')
print('Actual summary-settings SQL passed: failure preserves prior settings; success switches model and connection together.')
