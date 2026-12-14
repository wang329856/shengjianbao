//! Transactional meeting speaker roster and attribution editing. Transcript text is immutable here.
use crate::state::AppState;
use serde::Serialize;
use sqlx::{Sqlite, SqlitePool, Transaction};
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct MeetingSpeaker {
    pub name: String,
    pub segments: i64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameSpeakerResult {
    pub updated: u64,
    pub export_warning: Option<String>,
}
pub(crate) fn validate_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
        return Err("说话人名称须为 1 至 64 个字符，不能包含换行或控制字符".into());
    }
    Ok(name)
}
async fn list(pool: &SqlitePool, meeting: &str) -> Result<Vec<MeetingSpeaker>, String> {
    sqlx::query_as("SELECT names.name, COUNT(t.id) AS segments FROM (SELECT name FROM meeting_speakers WHERE meeting_id = ? UNION SELECT speaker FROM transcripts WHERE meeting_id = ? AND speaker IS NOT NULL AND TRIM(speaker) <> '') names LEFT JOIN transcripts t ON t.meeting_id = ? AND t.speaker = names.name GROUP BY names.name ORDER BY MIN(t.audio_start_time), names.name")
        .bind(meeting).bind(meeting).bind(meeting).fetch_all(pool).await.map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn get_meeting_speakers(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<Vec<MeetingSpeaker>, String> {
    list(state.db_manager.pool(), &meeting_id).await
}
async fn exists(
    tx: &mut Transaction<'_, Sqlite>,
    meeting: &str,
    name: &str,
) -> Result<bool, String> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM meeting_speakers WHERE meeting_id = ? AND name = ? UNION SELECT 1 FROM transcripts WHERE meeting_id = ? AND speaker = ?)")
        .bind(meeting).bind(name).bind(meeting).bind(name).fetch_one(&mut **tx).await.map_err(|e| e.to_string())
}
enum Edit<'a> {
    Add(&'a str),
    Rename(&'a str, &'a str),
    Delete(&'a str, Option<&'a str>),
    Assign(&'a str, Option<&'a str>),
}
async fn edit(pool: &SqlitePool, meeting: &str, operation: Edit<'_>) -> Result<u64, String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let found: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM meetings WHERE id = ?)")
        .bind(meeting)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    if !found {
        return Err("未找到会议，请刷新后重试".into());
    }
    let updated = match operation {
        Edit::Add(name) => {
            let name = validate_name(name)?;
            if exists(&mut tx, meeting, name).await? {
                return Err("此说话人名称已存在".into());
            }
            sqlx::query("INSERT INTO meeting_speakers VALUES (?, ?)")
                .bind(meeting)
                .bind(name)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            0
        }
        Edit::Rename(old, new) => {
            let new = validate_name(new)?;
            if !exists(&mut tx, meeting, old).await? {
                return Err("未找到此说话人，请刷新后重试".into());
            }
            if old == new {
                tx.commit().await.map_err(|e| e.to_string())?;
                return Ok(0);
            }
            if exists(&mut tx, meeting, new).await? {
                return Err("此名称已被另一位说话人使用，请使用不同名称，避免误合并发言".into());
            }
            sqlx::query("INSERT OR IGNORE INTO manual_speaker_assignments SELECT id FROM transcripts WHERE meeting_id=? AND speaker=?")
                .bind(meeting).bind(old).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            sqlx::query("INSERT INTO meeting_speakers VALUES (?, ?)")
                .bind(meeting)
                .bind(new)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            let n = sqlx::query(
                "UPDATE transcripts SET speaker = ? WHERE meeting_id = ? AND speaker = ?",
            )
            .bind(new)
            .bind(meeting)
            .bind(old)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .rows_affected();
            sqlx::query("DELETE FROM meeting_speakers WHERE meeting_id = ? AND name = ?")
                .bind(meeting)
                .bind(old)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            n
        }
        Edit::Delete(name, replacement) => {
            if !exists(&mut tx, meeting, name).await? {
                return Err("未找到此说话人，请刷新后重试".into());
            }
            if let Some(replacement) = replacement {
                validate_name(replacement)?;
                if name == replacement || !exists(&mut tx, meeting, replacement).await? {
                    return Err("请选择另一位已有说话人，或清除归属".into());
                }
            }
            sqlx::query("INSERT OR IGNORE INTO manual_speaker_assignments SELECT id FROM transcripts WHERE meeting_id=? AND speaker=?")
                .bind(meeting).bind(name).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            let n = sqlx::query(
                "UPDATE transcripts SET speaker = ? WHERE meeting_id = ? AND speaker = ?",
            )
            .bind(replacement)
            .bind(meeting)
            .bind(name)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .rows_affected();
            sqlx::query("DELETE FROM meeting_speakers WHERE meeting_id = ? AND name = ?")
                .bind(meeting)
                .bind(name)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            n
        }
        Edit::Assign(id, name) => {
            let name = name.map(validate_name).transpose()?;
            let old: Option<Option<String>> = sqlx::query_scalar(
                "SELECT speaker FROM transcripts WHERE meeting_id = ? AND id = ?",
            )
            .bind(meeting)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
            let old = old.ok_or("未找到本会议中的发言，请刷新后重试")?;
            sqlx::query("INSERT OR IGNORE INTO manual_speaker_assignments VALUES (?)")
                .bind(id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            if let Some(name) = name {
                sqlx::query("INSERT OR IGNORE INTO meeting_speakers VALUES (?, ?)")
                    .bind(meeting)
                    .bind(name)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?;
            }
            if old.as_deref() == name {
                0
            } else {
                sqlx::query("UPDATE transcripts SET speaker = ? WHERE meeting_id = ? AND id = ?")
                    .bind(name)
                    .bind(meeting)
                    .bind(id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?
                    .rows_affected()
            }
        }
    };
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query("UPDATE meetings SET updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(meeting)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    if updated > 0 {
        // Completion/failure/cancellation use pending-status CAS, so a running stale job cannot restore this result.
        sqlx::query("UPDATE summary_processes SET result_backup = COALESCE(result, result_backup), result_backup_timestamp = CASE WHEN result IS NOT NULL THEN ? ELSE result_backup_timestamp END, result = NULL, status = 'idle', updated_at = ? WHERE meeting_id = ?")
            .bind(&now).bind(&now).bind(meeting).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(updated)
}
pub(crate) async fn sync_export(pool: &SqlitePool, meeting: &str) -> Result<(), String> {
    let folder: Option<String> =
        sqlx::query_scalar("SELECT folder_path FROM meetings WHERE id = ?")
            .bind(meeting)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?
            .flatten();
    let Some(folder) = folder else {
        return Ok(());
    };
    let folder = std::path::PathBuf::from(folder);
    let rows: Vec<crate::database::models::Transcript> = sqlx::query_as(
        "SELECT * FROM transcripts WHERE meeting_id = ? ORDER BY segment_order, id",
    )
    .bind(meeting)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;
    let segments: Vec<_> = rows.iter().enumerate().map(|(i,t)| serde_json::json!({"id":t.id,"text":t.transcript,"speaker":t.speaker,"timestamp":t.timestamp,"audio_start_time":t.audio_start_time,"audio_end_time":t.audio_end_time,"duration":t.duration,"sequence_id":i})).collect();
    let speakers = list(pool, meeting).await?;
    let output = serde_json::json!({"version":"1.1","last_updated":chrono::Utc::now().to_rfc3339(),"total_segments":segments.len(),"segments":segments,"speakers":speakers});
    let tmp = folder.join(".transcripts-speaker-names.tmp");
    std::fs::write(
        &tmp,
        serde_json::to_vec_pretty(&output).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, folder.join("transcripts.json")).map_err(|e| e.to_string())
}
async fn perform<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting: &str,
    operation: Edit<'_>,
) -> Result<RenameSpeakerResult, String> {
    let _job = crate::audio::common::try_acquire_meeting_job()?;
    if crate::audio::recording_commands::is_recording().await {
        return Err("请先结束录音，再编辑历史会议的说话人".into());
    }
    let updated = edit(state.db_manager.pool(), meeting, operation).await?;
    let export_warning = sync_export(state.db_manager.pool(), meeting)
        .await
        .err()
        .map(|_| "说话人已保存，但录音目录中的转写导出文件同步失败，请检查目录权限".into());
    // List-only roster edits preserve the summary, including in existing UI event listeners.
    if updated > 0 {
        let _ = app.emit(
            "meeting-speakers-updated",
            serde_json::json!({"meeting_id":meeting,"renamed":true}),
        );
    }
    Ok(RenameSpeakerResult {
        updated,
        export_warning,
    })
}
#[tauri::command]
pub async fn rename_meeting_speaker<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    old_name: String,
    new_name: String,
) -> Result<RenameSpeakerResult, String> {
    perform(app, state, &meeting_id, Edit::Rename(&old_name, &new_name)).await
}
#[tauri::command]
pub async fn add_meeting_speaker<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    name: String,
) -> Result<RenameSpeakerResult, String> {
    perform(app, state, &meeting_id, Edit::Add(&name)).await
}
#[tauri::command]
pub async fn delete_meeting_speaker<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    name: String,
    replacement: Option<String>,
) -> Result<RenameSpeakerResult, String> {
    perform(
        app,
        state,
        &meeting_id,
        Edit::Delete(&name, replacement.as_deref()),
    )
    .await
}
#[tauri::command]
pub async fn assign_transcript_speaker<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    transcript_id: String,
    speaker_name: Option<String>,
) -> Result<RenameSpeakerResult, String> {
    perform(
        app,
        state,
        &meeting_id,
        Edit::Assign(&transcript_id, speaker_name.as_deref()),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    async fn fixture() -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        for id in ["a", "b"] {
            sqlx::query("INSERT INTO meetings (id,title,created_at,updated_at) VALUES (?, 'Test', '2026-10-18T00:00:00Z', '2026-10-18T00:00:00Z')").bind(id).execute(&pool).await.unwrap();
        }
        sqlx::query("INSERT INTO transcripts (id,meeting_id,transcript,timestamp,speaker) VALUES ('a1','a','原文  \n保持标点！','now','甲'),('a2','a','第二句','now','甲'),('b1','b','他场','now','甲')").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO summary_processes (meeting_id,status,created_at,updated_at,start_time,result) VALUES ('a','pending','2026-10-18T00:00:00Z','2026-10-18T00:00:00Z','2026-10-18T00:00:00Z','原纪要')").execute(&pool).await.unwrap();
        pool
    }
    #[test]
    fn validates_names() {
        assert!(validate_name(" ").is_err());
        assert!(validate_name("a\nb").is_err());
        assert!(validate_name(&"名".repeat(65)).is_err());
        assert_eq!(validate_name(" 甲 ").unwrap(), "甲");
    }
    #[tokio::test]
    async fn unused_roster_collision_and_summary_are_preserved() {
        let pool = fixture().await;
        assert_eq!(edit(&pool, "a", Edit::Add(" 乙 ")).await.unwrap(), 0);
        assert_eq!(
            list(&pool, "a")
                .await
                .unwrap()
                .iter()
                .find(|s| s.name == "乙")
                .unwrap()
                .segments,
            0
        );
        assert!(edit(&pool, "a", Edit::Add("乙")).await.is_err());
        assert!(edit(&pool, "a", Edit::Rename("甲", "乙")).await.is_err());
        assert_eq!(edit(&pool, "a", Edit::Rename("乙", "丙")).await.unwrap(), 0);
        assert_eq!(edit(&pool, "a", Edit::Delete("丙", None)).await.unwrap(), 0);
        assert_eq!(
            edit(&pool, "a", Edit::Assign("a1", Some("甲")))
                .await
                .unwrap(),
            0
        );
        let result: Option<String> =
            sqlx::query_scalar("SELECT result FROM summary_processes WHERE meeting_id='a'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(result.as_deref(), Some("原纪要"));
        assert!(edit(&pool, "missing", Edit::Add("新")).await.is_err());
    }
    #[tokio::test]
    async fn assign_delete_rollback_scope_and_exact_text() {
        let pool = fixture().await;
        assert!(edit(&pool, "a", Edit::Assign("b1", Some("不应创建")))
            .await
            .is_err());
        assert!(!list(&pool, "a")
            .await
            .unwrap()
            .iter()
            .any(|s| s.name == "不应创建"));
        assert_eq!(
            edit(&pool, "a", Edit::Assign("a1", Some("乙")))
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            edit(&pool, "a", Edit::Assign("a1", Some("乙")))
                .await
                .unwrap(),
            0
        );
        assert!(edit(&pool, "a", Edit::Delete("乙", Some("不存在")))
            .await
            .is_err());
        assert!(edit(&pool, "a", Edit::Delete("乙", Some("乙")))
            .await
            .is_err());
        assert_eq!(
            edit(&pool, "a", Edit::Delete("甲", Some("乙")))
                .await
                .unwrap(),
            1
        );
        assert_eq!(edit(&pool, "a", Edit::Delete("乙", None)).await.unwrap(), 2);
        let rows: Vec<(String, Option<String>, String)> =
            sqlx::query_as("SELECT id,speaker,transcript FROM transcripts ORDER BY id")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(
            rows,
            vec![
                ("a1".into(), None, "原文  \n保持标点！".into()),
                ("a2".into(), None, "第二句".into()),
                ("b1".into(), Some("甲".into()), "他场".into())
            ]
        );
        let summary: (Option<String>, String, String) = sqlx::query_as(
            "SELECT result,result_backup,status FROM summary_processes WHERE meeting_id='a'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(summary, (None, "原纪要".into(), "idle".into()));
        let saved = crate::database::repositories::summary::SummaryProcessesRepository::update_process_completed(&pool,"a",chrono::DateTime::parse_from_rfc3339("2026-10-18T00:00:00Z").unwrap().with_timezone(&chrono::Utc),serde_json::json!({"stale":true}),1,0.0).await.unwrap();
        assert!(!saved);
    }
    #[tokio::test]
    async fn export_contains_unused_roster_and_corrected_segments() {
        let pool = fixture().await;
        let directory = tempfile::tempdir().unwrap();
        sqlx::query("UPDATE meetings SET folder_path = ? WHERE id='a'")
            .bind(directory.path().to_string_lossy().as_ref())
            .execute(&pool)
            .await
            .unwrap();
        edit(&pool, "a", Edit::Add("未发言")).await.unwrap();
        edit(&pool, "a", Edit::Assign("a1", Some("乙")))
            .await
            .unwrap();
        sync_export(&pool, "a").await.unwrap();
        let output: serde_json::Value = serde_json::from_slice(
            &std::fs::read(directory.path().join("transcripts.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(output["total_segments"], 2);
        assert!(output["speakers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["name"] == "未发言" && s["segments"] == 0));
        assert!(output["segments"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["id"] == "a1" && s["speaker"] == "乙" && s["text"] == "原文  \n保持标点！"));
    }
    #[tokio::test]
    async fn migration_backfills_legacy_labels_and_cascades() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::raw_sql(include_str!(
            "../../../migrations/20250916100000_initial_schema.sql"
        ))
        .execute(&pool)
        .await
        .unwrap();
        sqlx::raw_sql(include_str!(
            "../../../migrations/20251110000001_add_speaker_field.sql"
        ))
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("INSERT INTO meetings VALUES ('a','test','now','now')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO transcripts (id,meeting_id,transcript,timestamp,speaker) VALUES ('a1','a','原文','now','旧名称')").execute(&pool).await.unwrap();
        sqlx::raw_sql(include_str!(
            "../../../migrations/20261018000000_add_meeting_speakers.sql"
        ))
        .execute(&pool)
        .await
        .unwrap();
        let name: String = sqlx::query_scalar("SELECT name FROM meeting_speakers")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(name, "旧名称");
        sqlx::query("DELETE FROM meetings WHERE id='a'")
            .execute(&pool)
            .await
            .unwrap();
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM meeting_speakers")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 0);
    }
}
