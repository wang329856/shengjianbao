//! Exact-text paragraph edits. Recording files are never modified.
use crate::state::AppState;
use serde::Serialize;
use sqlx::{Sqlite, SqlitePool, Transaction};
use tauri::{AppHandle, Emitter, Runtime};

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct EditSegment {
    #[sqlx(default)]
    pub recognition: Option<String>,
    pub id: String,
    #[sqlx(rename = "transcript")]
    pub text: String,
    pub speaker: Option<String>,
    pub audio_start_time: Option<f64>,
    pub audio_end_time: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptEditContext {
    pub segment: EditSegment,
    pub next: Option<EditSegment>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptEditResult {
    pub updated: u64,
    pub export_warning: Option<String>,
}

#[derive(sqlx::FromRow)]
struct StoredSegment {
    #[sqlx(default)]
    recognition: Option<String>,
    id: String,
    transcript: String,
    speaker: Option<String>,
    timestamp: String,
    audio_start_time: Option<f64>,
    audio_end_time: Option<f64>,
    segment_order: i64,
}

impl StoredSegment {
    fn public(&self) -> EditSegment {
        EditSegment {
            recognition:self.recognition.clone(),
            id: self.id.clone(),
            text: self.transcript.clone(),
            speaker: self.speaker.clone(),
            audio_start_time: self.audio_start_time,
            audio_end_time: self.audio_end_time,
        }
    }
}

async fn segment(
    tx: &mut Transaction<'_, Sqlite>,
    meeting: &str,
    id: &str,
) -> Result<StoredSegment, String> {
    sqlx::query_as("SELECT * FROM transcripts WHERE meeting_id = ? AND id = ?")
        .bind(meeting)
        .bind(id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "未找到本会议中的段落，请刷新后重试".into())
}

async fn next_segment(
    tx: &mut Transaction<'_, Sqlite>,
    meeting: &str,
    first: &StoredSegment,
) -> Result<Option<StoredSegment>, String> {
    sqlx::query_as("SELECT * FROM transcripts WHERE meeting_id = ? AND (segment_order > ? OR (segment_order = ? AND id > ?)) ORDER BY segment_order, id LIMIT 1")
        .bind(meeting).bind(first.segment_order).bind(first.segment_order).bind(&first.id)
        .fetch_optional(&mut **tx).await.map_err(|e| e.to_string())
}

async fn context(
    pool: &SqlitePool,
    meeting: &str,
    id: &str,
) -> Result<TranscriptEditContext, String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let current = segment(&mut tx, meeting, id).await?;
    let next = next_segment(&mut tx, meeting, &current)
        .await?
        .map(|s| s.public());
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(TranscriptEditContext {
        segment: current.public(),
        next,
    })
}

#[tauri::command]
pub async fn get_transcript_edit_context(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    transcript_id: String,
) -> Result<TranscriptEditContext, String> {
    context(state.db_manager.pool(), &meeting_id, &transcript_id).await
}

enum Edit<'a> {
    Text {
        id: &'a str,
        expected: &'a str,
        text: &'a str,
    },
    Split {
        id: &'a str,
        expected: &'a str,
        text: &'a str,
        at: usize,
        time: Option<f64>,
    },
    Merge {
        first: &'a str,
        second: &'a str,
        expected_first: &'a str,
        expected_second: &'a str,
        speaker: Option<&'a str>,
    },
}

fn expect_text(actual: &str, expected: &str) -> Result<(), String> {
    if actual != expected {
        return Err("此段落已发生变化，请刷新后重新编辑；当前草稿仍保留".into());
    }
    Ok(())
}

/// Browser selectionStart counts UTF16 code units, Rust slicing counts bytes.
pub(crate) fn split_utf16(text: &str, offset: usize) -> Result<(&str, &str), String> {
    let mut units = 0;
    let mut boundary = None;
    for (bytes, character) in text.char_indices() {
        if units == offset {
            boundary = Some(bytes);
            break;
        }
        units += character.len_utf16();
        if units > offset {
            return Err("拆分位置位于字符内部，请移动光标后重试".into());
        }
    }
    if offset == units && boundary.is_none() {
        boundary = Some(text.len());
    }
    let bytes = boundary.ok_or("拆分位置无效，请重新放置光标")?;
    let (first, second) = text.split_at(bytes);
    if first.trim().is_empty() || second.trim().is_empty() {
        return Err("请在段落中间拆分，两侧都须有文字".into());
    }
    Ok((first, second))
}

fn validate_time(time: Option<f64>, start: Option<f64>, end: Option<f64>) -> Result<(), String> {
    if let Some(time) = time {
        if !time.is_finite()
            || time < 0.0
            || start.is_some_and(|start| time <= start)
            || end.is_some_and(|end| time >= end)
        {
            return Err("拆分时间须为有效非负秒数，并位于段落已知起止时间之间".into());
        }
    }
    Ok(())
}

fn duration(start: Option<f64>, end: Option<f64>) -> Option<f64> {
    match (start, end) {
        (Some(start), Some(end))
            if start.is_finite() && end.is_finite() && start >= 0.0 && end >= start =>
        {
            Some(end - start)
        }
        _ => None,
    }
}

async fn edit(pool: &SqlitePool, meeting: &str, operation: Edit<'_>) -> Result<u64, String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let updated = match operation {
        Edit::Text { id, expected, text } => {
            let old = segment(&mut tx, meeting, id).await?;
            expect_text(&old.transcript, expected)?;
            if old.transcript == text {
                0
            } else {
                sqlx::query("UPDATE transcripts SET transcript = ?, summary = NULL, action_items = NULL, key_points = NULL WHERE meeting_id = ? AND id = ?")
                    .bind(text).bind(meeting).bind(id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
                1
            }
        }
        Edit::Split {
            id,
            expected,
            text,
            at,
            time,
        } => {
            let old = segment(&mut tx, meeting, id).await?;
            expect_text(&old.transcript, expected)?;
            let (first, second) = split_utf16(text, at)?;
            validate_time(time, old.audio_start_time, old.audio_end_time)?;
            // Shift ties too: split insertion must be immediately after the first
            // paragraph even in legacy databases with duplicate order values.
            sqlx::query("UPDATE transcripts SET segment_order = segment_order + 2 WHERE meeting_id = ? AND (segment_order > ? OR (segment_order = ? AND id > ?))")
                .bind(meeting).bind(old.segment_order).bind(old.segment_order).bind(id)
                .execute(&mut *tx).await.map_err(|e| e.to_string())?;
            sqlx::query("UPDATE transcripts SET transcript = ?, audio_end_time = ?, duration = ?, summary = NULL, action_items = NULL, key_points = NULL WHERE meeting_id = ? AND id = ?")
                .bind(first).bind(time).bind(duration(old.audio_start_time, time)).bind(meeting).bind(id)
                .execute(&mut *tx).await.map_err(|e| e.to_string())?;
            let new_id = format!("transcript-{}", uuid::Uuid::new_v4());
            sqlx::query("INSERT INTO transcripts (id, meeting_id, transcript, timestamp, speaker, audio_start_time, audio_end_time, duration, segment_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .bind(&new_id).bind(meeting).bind(second).bind(&old.timestamp)
                .bind(&old.speaker).bind(time).bind(old.audio_end_time).bind(duration(time, old.audio_end_time))
                .bind(old.segment_order + 1).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            sqlx::query("INSERT INTO manual_speaker_assignments SELECT ? FROM manual_speaker_assignments WHERE transcript_id=?")
                .bind(&new_id).bind(id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            sqlx::query("UPDATE transcripts SET recognition=(SELECT CASE WHEN json_valid(recognition) THEN json_remove(recognition,'$.sourceId') END FROM transcripts WHERE id=?) WHERE id=?")
                .bind(id).bind(&new_id).execute(&mut *tx).await.map_err(|error| error.to_string())?;
            sqlx::query("INSERT INTO diarization_undo SELECT meeting_id, ?, previous_speaker, assigned_speaker FROM diarization_undo WHERE transcript_id=?")
                .bind(&new_id).bind(id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            2
        }
        Edit::Merge {
            first,
            second,
            expected_first,
            expected_second,
            speaker,
        } => {
            let old = segment(&mut tx, meeting, first).await?;
            expect_text(&old.transcript, expected_first)?;
            let next = next_segment(&mut tx, meeting, &old)
                .await?
                .filter(|next| next.id == second)
                .ok_or("只能合并本会议中紧邻的下一段，请刷新后重试")?;
            expect_text(&next.transcript, expected_second)?;
            let speaker = speaker
                .map(super::speaker_names::validate_name)
                .transpose()?;
            if let Some(speaker) = speaker {
                sqlx::query(
                    "INSERT OR IGNORE INTO meeting_speakers (meeting_id, name) VALUES (?, ?)",
                )
                .bind(meeting)
                .bind(speaker)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            }
            // Overlapping speakers may have a first paragraph that ends later
            // than its neighbor. Keep that known coverage, while an unknown
            // ending of the last paragraph must remain unknown.
            let merged_end = next.audio_end_time.map(|end| {
                old.audio_end_time
                    .map_or(end, |first_end| first_end.max(end))
            });
            sqlx::query("UPDATE transcripts SET transcript = ?, speaker = ?, audio_end_time = ?, duration = ?, summary = NULL, action_items = NULL, key_points = NULL WHERE meeting_id = ? AND id = ?")
                .bind(format!("{}\n{}", old.transcript, next.transcript)).bind(speaker).bind(merged_end)
                .bind(duration(old.audio_start_time, merged_end)).bind(meeting).bind(first)
                .execute(&mut *tx).await.map_err(|e| e.to_string())?;
            sqlx::query("DELETE FROM transcripts WHERE meeting_id = ? AND id = ?")
                .bind(meeting)
                .bind(second)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            sqlx::query("INSERT OR IGNORE INTO manual_speaker_assignments VALUES (?)")
                .bind(first).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            2
        }
    };
    if updated > 0 {
        let now = chrono::Utc::now().to_rfc3339();
        sqlx::query("UPDATE meetings SET updated_at = ? WHERE id = ?")
            .bind(&now)
            .bind(meeting)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
        // Pending-status + start-time CAS in summary completion prevents any
        // earlier pending generation from restoring the invalidated result.
        sqlx::query("UPDATE summary_processes SET result_backup = COALESCE(result, result_backup), result_backup_timestamp = CASE WHEN result IS NOT NULL THEN ? ELSE result_backup_timestamp END, result = NULL, status = 'idle', updated_at = ? WHERE meeting_id = ?")
            .bind(&now).bind(&now).bind(meeting).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(updated)
}

async fn export_result(pool: &SqlitePool, meeting: &str, updated: u64) -> TranscriptEditResult {
    let export_warning = if updated > 0 {
        super::speaker_names::sync_export(pool, meeting)
            .await
            .err()
            .map(|_| "段落已保存，但录音目录中的转写导出文件同步失败，请检查目录权限".into())
    } else {
        None
    };
    TranscriptEditResult {
        updated,
        export_warning,
    }
}

async fn perform<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting: &str,
    operation: Edit<'_>,
) -> Result<TranscriptEditResult, String> {
    let _job = crate::audio::common::try_acquire_meeting_job()?;
    if crate::audio::recording_commands::is_recording().await {
        return Err("请先结束录音，再编辑历史会议段落".into());
    }
    let updated = edit(state.db_manager.pool(), meeting, operation).await?;
    let result = export_result(state.db_manager.pool(), meeting, updated).await;
    if updated > 0 {
        let _ = app.emit(
            "meeting-transcripts-updated",
            serde_json::json!({"meeting_id":meeting}),
        );
    }
    Ok(result)
}

#[tauri::command]
pub async fn edit_meeting_transcript<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    transcript_id: String,
    expected_text: String,
    text: String,
) -> Result<TranscriptEditResult, String> {
    perform(
        app,
        state,
        &meeting_id,
        Edit::Text {
            id: &transcript_id,
            expected: &expected_text,
            text: &text,
        },
    )
    .await
}

#[tauri::command]
pub async fn split_meeting_transcript<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    transcript_id: String,
    expected_text: String,
    text: String,
    split_at: usize,
    split_time: Option<f64>,
) -> Result<TranscriptEditResult, String> {
    perform(
        app,
        state,
        &meeting_id,
        Edit::Split {
            id: &transcript_id,
            expected: &expected_text,
            text: &text,
            at: split_at,
            time: split_time,
        },
    )
    .await
}

#[tauri::command]
pub async fn merge_meeting_transcripts<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    first_id: String,
    second_id: String,
    expected_first_text: String,
    expected_second_text: String,
    speaker_name: Option<String>,
) -> Result<TranscriptEditResult, String> {
    perform(
        app,
        state,
        &meeting_id,
        Edit::Merge {
            first: &first_id,
            second: &second_id,
            expected_first: &expected_first_text,
            expected_second: &expected_second_text,
            speaker: speaker_name.as_deref(),
        },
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
            sqlx::query("INSERT INTO meetings (id,title,created_at,updated_at) VALUES (?, 'Test', '2026-10-18T00:00:00Z', '2026-10-18T00:00:00Z')")
                .bind(id).execute(&pool).await.unwrap();
        }
        sqlx::query("INSERT INTO transcripts (id,meeting_id,transcript,timestamp,speaker,audio_start_time,audio_end_time) VALUES ('z','a','甲😀\n 乙','now','甲',2,8),('a','a','第二段\n','now','乙',2,9),('n','a','无时间','now',NULL,NULL,NULL),('b1','b','他场','now','甲',0,1)")
            .execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO meeting_speakers (meeting_id,name) VALUES ('a','未发言')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO summary_processes (meeting_id,status,created_at,updated_at,start_time,result) VALUES ('a','pending','2026-10-18T00:00:00Z','2026-10-18T00:00:00Z','2026-10-18T00:00:00Z','原纪要')")
            .execute(&pool).await.unwrap();
        pool
    }

    async fn ids(pool: &SqlitePool) -> Vec<String> {
        sqlx::query_scalar(
            "SELECT id FROM transcripts WHERE meeting_id='a' ORDER BY segment_order,id",
        )
        .fetch_all(pool)
        .await
        .unwrap()
    }

    #[test]
    fn utf16_boundaries_and_exact_whitespace() {
        assert!(split_utf16("甲😀\n 乙", 2).is_err());
        assert_eq!(split_utf16("甲😀\n 乙", 3).unwrap(), ("甲😀", "\n 乙"));
        assert_eq!(split_utf16("a\r\nb", 2).unwrap(), ("a\r", "\nb"));
        for offset in [0, 6, 99] {
            assert!(split_utf16("甲😀\n 乙", offset).is_err());
        }
        for time in [f64::NAN, f64::INFINITY, -1.0, 2.0, 8.0] {
            assert!(validate_time(Some(time), Some(2.0), Some(8.0)).is_err());
        }
        assert!(validate_time(None, None, Some(8.0)).is_ok());
        assert!(validate_time(Some(0.0), None, Some(8.0)).is_ok());
    }

    #[tokio::test]
    async fn exact_edit_noop_scope_conflict_and_summary_cas() {
        let pool = fixture().await;
        assert_eq!(
            edit(
                &pool,
                "a",
                Edit::Text {
                    id: "z",
                    expected: "甲😀\n 乙",
                    text: "甲😀\n 乙"
                }
            )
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
        assert!(edit(
            &pool,
            "a",
            Edit::Text {
                id: "b1",
                expected: "他场",
                text: "跨场"
            }
        )
        .await
        .is_err());
        assert!(edit(
            &pool,
            "a",
            Edit::Text {
                id: "z",
                expected: "旧文",
                text: "覆盖"
            }
        )
        .await
        .is_err());
        let exact = "  新文\r\n😀\n";
        assert_eq!(
            edit(
                &pool,
                "a",
                Edit::Text {
                    id: "z",
                    expected: "甲😀\n 乙",
                    text: exact
                }
            )
            .await
            .unwrap(),
            1
        );
        assert_eq!(context(&pool, "a", "z").await.unwrap().segment.text, exact);
        let summary: (Option<String>, String, String) = sqlx::query_as(
            "SELECT result,result_backup,status FROM summary_processes WHERE meeting_id='a'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(summary, (None, "原纪要".into(), "idle".into()));
        edit(
            &pool,
            "a",
            Edit::Text {
                id: "z",
                expected: exact,
                text: "再改",
            },
        )
        .await
        .unwrap();
        let backup: String =
            sqlx::query_scalar("SELECT result_backup FROM summary_processes WHERE meeting_id='a'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(backup, "原纪要");
        let saved = crate::database::repositories::summary::SummaryProcessesRepository::update_process_completed(&pool,"a",chrono::DateTime::parse_from_rfc3339("2026-10-18T00:00:00Z").unwrap().with_timezone(&chrono::Utc),serde_json::json!({"stale":true}),1,0.0).await.unwrap();
        assert!(!saved);
    }

    #[tokio::test]
    async fn split_and_merge_keep_order_outer_bounds_and_roster() {
        let pool = fixture().await;
        assert_eq!(ids(&pool).await, vec!["z", "a", "n"]);
        assert!(edit(
            &pool,
            "a",
            Edit::Split {
                id: "z",
                expected: "甲😀\n 乙",
                text: "甲😀\n 乙",
                at: 2,
                time: Some(5.0)
            }
        )
        .await
        .is_err());
        assert_eq!(ids(&pool).await, vec!["z", "a", "n"]);
        edit(
            &pool,
            "a",
            Edit::Split {
                id: "z",
                expected: "甲😀\n 乙",
                text: "甲😀\n 乙",
                at: 3,
                time: Some(5.0),
            },
        )
        .await
        .unwrap();
        let ctx = context(&pool, "a", "z").await.unwrap();
        let next = ctx.next.unwrap();
        assert_ne!(next.id, "a");
        assert_eq!(
            (ctx.segment.text.as_str(), next.text.as_str()),
            ("甲😀", "\n 乙")
        );
        assert_eq!(
            (
                ctx.segment.audio_start_time,
                ctx.segment.audio_end_time,
                next.audio_start_time,
                next.audio_end_time
            ),
            (Some(2.0), Some(5.0), Some(5.0), Some(8.0))
        );
        assert_eq!(
            ids(&pool).await,
            vec!["z".to_string(), next.id.clone(), "a".into(), "n".into()]
        );
        assert!(edit(
            &pool,
            "a",
            Edit::Merge {
                first: "z",
                second: "a",
                expected_first: "甲😀",
                expected_second: "第二段\n",
                speaker: Some("甲")
            }
        )
        .await
        .is_err());
        assert!(edit(
            &pool,
            "a",
            Edit::Merge {
                first: "z",
                second: &next.id,
                expected_first: "甲😀",
                expected_second: "陈旧",
                speaker: Some("不应创建")
            }
        )
        .await
        .is_err());
        edit(
            &pool,
            "a",
            Edit::Merge {
                first: "z",
                second: &next.id,
                expected_first: "甲😀",
                expected_second: "\n 乙",
                speaker: Some("乙"),
            },
        )
        .await
        .unwrap();
        let merged = context(&pool, "a", "z").await.unwrap().segment;
        assert_eq!(merged.text, "甲😀\n\n 乙");
        assert_eq!(merged.speaker.as_deref(), Some("乙"));
        assert_eq!(
            (merged.audio_start_time, merged.audio_end_time),
            (Some(2.0), Some(8.0))
        );
        assert_eq!(ids(&pool).await, vec!["z", "a", "n"]);
        let names: Vec<String> =
            sqlx::query_scalar("SELECT name FROM meeting_speakers WHERE meeting_id='a'")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert!(names.contains(&"未发言".into()));
        assert!(names.contains(&"甲".into()));
        assert!(names.contains(&"乙".into()));
        assert!(!names.contains(&"不应创建".into()));
    }

    #[tokio::test]
    async fn unknown_timestamps_stay_unknown_and_export_failure_keeps_commit() {
        let pool = fixture().await;
        sqlx::query("UPDATE transcripts SET audio_end_time=12 WHERE id='n'")
            .execute(&pool)
            .await
            .unwrap();
        edit(
            &pool,
            "a",
            Edit::Split {
                id: "n",
                expected: "无时间",
                text: "无时间",
                at: 1,
                time: None,
            },
        )
        .await
        .unwrap();
        let ctx = context(&pool, "a", "n").await.unwrap();
        let next = ctx.next.unwrap();
        assert_eq!(
            (
                ctx.segment.audio_start_time,
                ctx.segment.audio_end_time,
                next.audio_start_time,
                next.audio_end_time
            ),
            (None, None, None, Some(12.0))
        );
        let folder = tempfile::tempdir().unwrap();
        sqlx::query("UPDATE meetings SET folder_path=? WHERE id='a'")
            .bind(folder.path().to_string_lossy().as_ref())
            .execute(&pool)
            .await
            .unwrap();
        assert!(export_result(&pool, "a", 2).await.export_warning.is_none());
        let output: serde_json::Value =
            serde_json::from_slice(&std::fs::read(folder.path().join("transcripts.json")).unwrap())
                .unwrap();
        assert_eq!(output["segments"][2]["id"], "n");
        assert_eq!(output["segments"][3]["id"], next.id);
        assert!(output["segments"][2]["audio_start_time"].is_null());
        assert!(output["speakers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["name"] == "未发言"));
        let missing = folder.path().join("missing");
        sqlx::query("UPDATE meetings SET folder_path=? WHERE id='a'")
            .bind(missing.to_string_lossy().as_ref())
            .execute(&pool)
            .await
            .unwrap();
        assert!(export_result(&pool, "a", 0).await.export_warning.is_none());
        let count = edit(
            &pool,
            "a",
            Edit::Text {
                id: "n",
                expected: "无",
                text: "已保存",
            },
        )
        .await
        .unwrap();
        assert!(export_result(&pool, "a", count)
            .await
            .export_warning
            .is_some());
        assert_eq!(
            context(&pool, "a", "n").await.unwrap().segment.text,
            "已保存"
        );
    }

    #[tokio::test]
    async fn merge_preserves_overlapping_coverage_and_unknown_last_ending() {
        for (first_end, next_end, expected_end) in [
            (Some(20.0), Some(5.0), Some(20.0)),
            (Some(20.0), None, None),
            (None, Some(5.0), Some(5.0)),
        ] {
            let pool = fixture().await;
            sqlx::query("UPDATE transcripts SET audio_start_time=1,audio_end_time=? WHERE id='z'")
                .bind(first_end)
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("UPDATE transcripts SET audio_start_time=3,audio_end_time=? WHERE id='a'")
                .bind(next_end)
                .execute(&pool)
                .await
                .unwrap();
            edit(
                &pool,
                "a",
                Edit::Merge {
                    first: "z",
                    second: "a",
                    expected_first: "甲😀\n 乙",
                    expected_second: "第二段\n",
                    speaker: Some("甲"),
                },
            )
            .await
            .unwrap();
            let merged = context(&pool, "a", "z").await.unwrap().segment;
            assert_eq!(merged.audio_start_time, Some(1.0));
            assert_eq!(merged.audio_end_time, expected_end);
            let stored_duration: Option<f64> =
                sqlx::query_scalar("SELECT duration FROM transcripts WHERE id='z'")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
            assert_eq!(stored_duration, expected_end.map(|end| end - 1.0));
        }
    }

    #[tokio::test]
    async fn transaction_failure_rolls_back_all_split_writes() {
        let pool = fixture().await;
        sqlx::raw_sql("CREATE TRIGGER reject_split BEFORE INSERT ON transcripts WHEN NEW.id LIKE 'transcript-%' BEGIN SELECT RAISE(ABORT, 'test rejection'); END;").execute(&pool).await.unwrap();
        assert!(edit(
            &pool,
            "a",
            Edit::Split {
                id: "z",
                expected: "甲😀\n 乙",
                text: "甲😀\n 乙",
                at: 3,
                time: Some(5.0)
            }
        )
        .await
        .is_err());
        assert_eq!(ids(&pool).await, vec!["z", "a", "n"]);
        let ctx = context(&pool, "a", "z").await.unwrap();
        assert_eq!(ctx.segment.text, "甲😀\n 乙");
        assert_eq!(ctx.segment.audio_end_time, Some(8.0));
        let result: String =
            sqlx::query_scalar("SELECT result FROM summary_processes WHERE meeting_id='a'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(result, "原纪要");
    }

    #[tokio::test]
    async fn migration_backfills_chronology_and_appends_new_unknown_times() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        for migration in [
            include_str!("../../../migrations/20250916100000_initial_schema.sql"),
            include_str!("../../../migrations/20251006000000_add_audio_sync_fields.sql"),
        ] {
            sqlx::raw_sql(migration).execute(&pool).await.unwrap();
        }
        sqlx::query(
            "INSERT INTO meetings (id,title,created_at,updated_at) VALUES ('a','Test','now','now')",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("INSERT INTO transcripts (id,meeting_id,transcript,timestamp,audio_start_time) VALUES ('later','a','Later','now',9),('z','a','Tie Z','now',2),('a','a','Tie A','now',2),('unknown','a','Unknown','now',NULL)").execute(&pool).await.unwrap();
        sqlx::raw_sql(include_str!(
            "../../../migrations/20261018000001_add_transcript_order.sql"
        ))
        .execute(&pool)
        .await
        .unwrap();
        assert_eq!(ids(&pool).await, vec!["unknown", "a", "z", "later"]);
        sqlx::query("INSERT INTO transcripts (id,meeting_id,transcript,timestamp) VALUES ('new','a','New unknown','now')").execute(&pool).await.unwrap();
        assert_eq!(ids(&pool).await, vec!["unknown", "a", "z", "later", "new"]);
    }

    #[tokio::test]
    async fn automatic_save_sorts_and_full_and_paginated_reads_agree() {
        let pool = fixture().await;
        let make = |id: &str, start: Option<f64>| crate::api::TranscriptSegment {
            manual:false, recognition:None, confidence:None,
            speaker: Some("说话人 1".into()),
            id: id.into(),
            text: id.into(),
            timestamp: "2026-10-18T00:00:00Z".into(),
            audio_start_time: start,
            audio_end_time: start.map(|s| s + 1.0),
            duration: start.map(|_| 1.0),
        };
        let meeting =
            crate::database::repositories::transcript::TranscriptsRepository::save_transcript(
                &pool,
                "Sorted",
                &[
                    make("last", Some(9.0)),
                    make("first", Some(1.0)),
                    make("unknown", None),
                ],
                None,
            )
            .await
            .unwrap();
        let full = crate::database::repositories::meeting::MeetingsRepository::get_meeting(
            &pool, &meeting,
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(
            full.transcripts
                .iter()
                .map(|t| t.text.as_str())
                .collect::<Vec<_>>(),
            vec!["unknown", "first", "last"]
        );
        let (page,total) = crate::database::repositories::meeting::MeetingsRepository::get_meeting_transcripts_paginated(&pool,&meeting,1,1).await.unwrap();
        assert_eq!(total, 3);
        assert_eq!(page[0].transcript, "first");
        assert_eq!(page[0].speaker.as_deref(), Some("说话人 1"));
    }
}
