//! Narrow file authorization and lightweight timing metadata for HTML media playback.
use super::{constants::AUDIO_EXTENSIONS, retranscription::find_audio_file};
use crate::state::AppState;
use serde::Serialize;
use sqlx::SqlitePool;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeetingAudioFile {
    pub path: String,
    pub file_name: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct MeetingTimelineSegment {
    pub id: String,
    pub start: Option<f64>,
    pub end: Option<f64>,
}

fn io_error(action: &str, error: std::io::Error) -> String {
    format!(
        "{}：{}。请检查录音文件是否可用及当前用户的读取权限",
        action, error
    )
}

fn validate_audio_child(folder: &Path, candidate: &Path) -> Result<Option<PathBuf>, String> {
    let resolved = match std::fs::canonicalize(candidate) {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_error("无法访问会议录音", e)),
    };
    if resolved.parent() != Some(folder) {
        return Err("会议录音指向会议目录之外，无法授权播放".into());
    }
    let metadata = std::fs::metadata(&resolved).map_err(|e| io_error("无法读取录音信息", e))?;
    let supported = resolved
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false);
    if !metadata.is_file() || !supported {
        return Err("会议录音不是受支持的普通音频文件".into());
    }
    std::fs::File::open(&resolved).map_err(|e| io_error("无法读取会议录音", e))?;
    Ok(Some(resolved))
}

fn resolve_audio_folder(folder: &Path) -> Result<Option<PathBuf>, String> {
    let folder = match std::fs::canonicalize(folder) {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_error("无法访问会议目录", e)),
    };
    // find_audio_file intentionally hides read_dir errors; probe here so permission
    // failures are actionable instead of being reported as a missing recording.
    let entries = std::fs::read_dir(&folder).map_err(|e| io_error("无法读取会议目录", e))?;
    for entry in entries {
        entry.map_err(|e| io_error("无法读取会议目录内容", e))?;
    }
    match find_audio_file(&folder) {
        Ok(candidate) => validate_audio_child(&folder, &candidate),
        Err(_) => Ok(None),
    }
}

async fn resolve_audio(pool: &SqlitePool, meeting: &str) -> Result<Option<PathBuf>, String> {
    let folder: Option<Option<String>> =
        sqlx::query_scalar("SELECT folder_path FROM meetings WHERE id = ?")
            .bind(meeting)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;
    match folder.flatten().filter(|path| !path.trim().is_empty()) {
        Some(path) => resolve_audio_folder(Path::new(&path)),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn resolve_meeting_audio<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<Option<MeetingAudioFile>, String> {
    let Some(path) = resolve_audio(state.db_manager.pool(), &meeting_id).await? else {
        return Ok(None);
    };
    app.asset_protocol_scope()
        .allow_file(&path)
        .map_err(|e| format!("无法授权读取会议录音：{}", e))?;
    Ok(Some(MeetingAudioFile {
        file_name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        path: path.to_string_lossy().into_owned(),
    }))
}

async fn timeline(pool: &SqlitePool, meeting: &str) -> Result<Vec<MeetingTimelineSegment>, String> {
    let mut rows: Vec<MeetingTimelineSegment> = sqlx::query_as(
        "SELECT id, audio_start_time AS start, audio_end_time AS end FROM transcripts WHERE meeting_id = ? ORDER BY segment_order, id"
    ).bind(meeting).fetch_all(pool).await.map_err(|e| e.to_string())?;
    for row in &mut rows {
        row.start = row.start.filter(|v| v.is_finite() && *v >= 0.0);
        row.end = row.end.filter(|v| v.is_finite() && *v >= 0.0);
    }
    Ok(rows)
}

#[tauri::command]
pub async fn get_meeting_transcript_timeline(
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<Vec<MeetingTimelineSegment>, String> {
    timeline(state.db_manager.pool(), &meeting_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("meetily-playback-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn missing_and_supported_recording() {
        let folder = Folder::new();
        assert!(resolve_audio_folder(&folder.0).unwrap().is_none());
        assert!(resolve_audio_folder(&folder.0.join("missing"))
            .unwrap()
            .is_none());
        std::fs::write(folder.0.join("audio.wav"), b"RIFF").unwrap();
        let path = resolve_audio_folder(&folder.0).unwrap().unwrap();
        assert_eq!(
            path,
            std::fs::canonicalize(folder.0.join("audio.wav")).unwrap()
        );
    }

    #[test]
    fn rejects_directory_and_outside_files() {
        let folder = Folder::new();
        std::fs::create_dir(folder.0.join("audio.wav")).unwrap();
        assert!(resolve_audio_folder(&folder.0)
            .unwrap_err()
            .contains("普通音频"));
        let outside = Folder::new();
        std::fs::write(outside.0.join("audio.wav"), b"RIFF").unwrap();
        assert!(validate_audio_child(
            &std::fs::canonicalize(&folder.0).unwrap(),
            &outside.0.join("audio.wav")
        )
        .unwrap_err()
        .contains("目录之外"));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_escaping_symlink() {
        let folder = Folder::new();
        let outside = Folder::new();
        std::fs::write(outside.0.join("audio.wav"), b"RIFF").unwrap();
        std::os::unix::fs::symlink(outside.0.join("audio.wav"), folder.0.join("audio.wav"))
            .unwrap();
        assert!(resolve_audio_folder(&folder.0)
            .unwrap_err()
            .contains("目录之外"));
    }

    #[tokio::test]
    async fn database_scope_order_and_truthful_unknown_times() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE meetings (id TEXT PRIMARY KEY, folder_path TEXT)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("CREATE TABLE transcripts (id TEXT PRIMARY KEY, meeting_id TEXT, segment_order INTEGER, audio_start_time REAL, audio_end_time REAL)").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO meetings VALUES ('a', NULL)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO transcripts VALUES ('late', 'a', 2, 10, 12), ('unknown', 'a', 0, NULL, NULL), ('equal-b', 'a', 1, 5, 8), ('equal-a', 'a', 1, 5, 7), ('other', 'b', 0, 0, 2)").execute(&pool).await.unwrap();
        assert!(resolve_audio(&pool, "a").await.unwrap().is_none());
        assert!(resolve_audio(&pool, "missing").await.unwrap().is_none());
        let rows = timeline(&pool, "a").await.unwrap();
        assert_eq!(
            rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["unknown", "equal-a", "equal-b", "late"]
        );
        assert!(rows[0].start.is_none());
        assert!(rows[0].end.is_none());
        assert_eq!(rows[1].start, Some(5.0));
        let folder = Folder::new();
        std::fs::write(folder.0.join("audio.wav"), b"RIFF").unwrap();
        sqlx::query("UPDATE meetings SET folder_path = ? WHERE id = 'a'")
            .bind(folder.0.to_string_lossy().as_ref())
            .execute(&pool)
            .await
            .unwrap();
        assert!(resolve_audio(&pool, "a")
            .await
            .unwrap()
            .unwrap()
            .ends_with("audio.wav"));
    }
}
