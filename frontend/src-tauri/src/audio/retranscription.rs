// Retranscription module - allows re-processing stored audio with different settings

use crate::audio::decoder::decode_audio_file;
use crate::audio::vad::get_speech_chunks_with_progress;
use super::common::{create_transcript_segments, split_segment_at_silence, write_transcripts_json};
use super::constants::AUDIO_EXTENSIONS;
use crate::config::{DEFAULT_WHISPER_MODEL, DEFAULT_PARAKEET_MODEL};
use crate::parakeet_engine::ParakeetEngine;
use crate::state::AppState;
use crate::whisper_engine::WhisperEngine;
use anyhow::{anyhow, Result};
use log::{debug, error, info, warn};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Global flag to track if retranscription is in progress
static RETRANSCRIPTION_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

/// Global flag to signal cancellation
static RETRANSCRIPTION_CANCELLED: AtomicBool = AtomicBool::new(false);

/// RAII guard for RETRANSCRIPTION_IN_PROGRESS flag
/// Ensures flag is cleared even if retranscription panics or returns early
struct RetranscriptionGuard;

impl RetranscriptionGuard {
    /// Create guard and set flag atomically
    fn acquire() -> Result<Self, String> {
        if RETRANSCRIPTION_IN_PROGRESS
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("Retranscription already in progress".to_string());
        }
        Ok(RetranscriptionGuard)
    }
}

impl Drop for RetranscriptionGuard {
    fn drop(&mut self) {
        RETRANSCRIPTION_IN_PROGRESS.store(false, Ordering::SeqCst);
    }
}

/// VAD redemption time in milliseconds - bridges natural pauses in speech
/// Batch processing needs longer redemption (2000ms) than the live pipeline
/// (500ms) because the entire file is processed at once by VAD with no
/// latency requirement, and short redemption fragments speech at every
/// natural sentence/topic pause (500ms-2s)
const VAD_REDEMPTION_TIME_MS: u32 = 2000;

/// Progress update emitted during retranscription
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetranscriptionProgress {
    pub meeting_id: String,
    pub stage: String, // "decoding", "transcribing", "saving"
    pub progress_percentage: u32,
    pub message: String,
}

/// Result of retranscription
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetranscriptionResult {
    pub meeting_id: String,
    pub segments_count: usize,
    pub duration_seconds: f64,
    pub language: Option<String>,
}

/// Error during retranscription
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetranscriptionError {
    pub meeting_id: String,
    pub error: String,
}

/// Check if retranscription is currently in progress
pub fn is_retranscription_in_progress() -> bool {
    RETRANSCRIPTION_IN_PROGRESS.load(Ordering::SeqCst)
}

/// Cancel ongoing retranscription
pub fn cancel_retranscription() {
    RETRANSCRIPTION_CANCELLED.store(true, Ordering::SeqCst);
}

/// Start retranscription of a meeting's audio
pub async fn start_retranscription<R: Runtime>(
    app: AppHandle<R>,
    meeting_id: String,
    meeting_folder_path: String,
    language: Option<String>,
    model: Option<String>,
    provider: Option<String>,
) -> Result<RetranscriptionResult> {
    let completion_provider = provider.clone();
    let result = async {
        let meeting_job = super::common::try_acquire_meeting_job().map_err(|e| anyhow!(e))?;
        if super::recording_commands::is_recording().await {
            return Err(anyhow!("请先结束录音，再重新转写"));
        }
        // Acquire guard - ensures flag is cleared even on panic/early return
        let _guard = RetranscriptionGuard::acquire().map_err(|e| anyhow!(e))?;

        // Reset cancellation flag
        RETRANSCRIPTION_CANCELLED.store(false, Ordering::SeqCst);

        let use_parakeet = provider.as_deref() == Some("parakeet");
        let use_qwen = provider.as_deref() == Some("qwen");
        let use_meeting_api = provider.as_deref() == Some("meeting-api");
        let use_filetrans = provider.as_deref() == Some("bailian-filetrans");
        let result = run_retranscription(app.clone(), meeting_id.clone(), meeting_folder_path, language, model, provider).await;

        // Unload the engine after the batch job (success, failure, or cancellation)
        if use_meeting_api {
            super::transcription::meeting_api::auto_release_after_job(&meeting_job).await;
        } else if !use_filetrans {
            super::common::unload_engine_after_batch(use_parakeet, use_qwen).await;
        }
        drop(meeting_job);
        result
    }.await;

    // Guard will automatically clear flag on drop
    // No need for manual: RETRANSCRIPTION_IN_PROGRESS.store(false, Ordering::SeqCst);

    match &result {
        Ok(res) => {
            let _ = app.emit(
                "retranscription-complete",
                serde_json::json!({
                    "meeting_id": res.meeting_id,
                    "segments_count": res.segments_count,
                    "duration_seconds": res.duration_seconds,
                    "language": res.language,
                    "provider": completion_provider
                }),
            );
        }
        Err(e) => {
            let _ = app.emit(
                "retranscription-error",
                RetranscriptionError {
                    meeting_id: meeting_id.clone(),
                    error: e.to_string(),
                },
            );
        }
    }

    result
}

/// Find audio file in meeting folder
/// Tries common names first, then scans for any file with an audio extension
pub(crate) fn find_audio_file(folder: &Path) -> Result<PathBuf> {
    let candidates = [
        "audio.mp4", "audio.m4a", "audio.wav", "audio.mp3",
        "audio.flac", "audio.ogg", "recording.mp4",
        "audio.mkv", "audio.webm", "audio.wma",
    ];

    for name in candidates {
        let path = folder.join(name);
        if path.exists() {
            return Ok(path);
        }
    }

    // Fallback: scan folder for any file with an audio extension
    if let Ok(entries) = std::fs::read_dir(folder) {
        for entry in entries.flatten() {
            let path = entry.path();
            if let Some(ext) = path.extension() {
                let ext = ext.to_string_lossy().to_lowercase();
                if AUDIO_EXTENSIONS.contains(&ext.as_str()) {
                    return Ok(path);
                }
            }
        }
    }

    Err(anyhow!("No audio file found in: {}", folder.display()))
}

/// Internal function to run retranscription
async fn run_retranscription<R: Runtime>(
    app: AppHandle<R>,
    meeting_id: String,
    meeting_folder_path: String,
    language: Option<String>,
    model: Option<String>,
    provider: Option<String>,
) -> Result<RetranscriptionResult> {
    let folder_path = PathBuf::from(&meeting_folder_path);
    let audio_path = find_audio_file(&folder_path)?;

    // Whole-file cloud transcription bypasses in-memory decode and local VAD.
    if provider.as_deref() == Some("bailian-filetrans") {
        if model
            .as_deref()
            .is_some_and(|name| name != super::transcription::bailian_filetrans::MODEL)
        {
            return Err(anyhow!("百炼文件转写模型配置不匹配"));
        }
        return run_filetrans(&app, meeting_id, &folder_path, &audio_path, language).await;
    }

    // Determine which provider to use (default to whisper)
    let use_parakeet = provider.as_deref() == Some("parakeet");
    let use_qwen = provider.as_deref() == Some("qwen");

    info!(
        "Starting retranscription for meeting {} with language {:?}, model {:?}, provider {:?}",
        meeting_id, language, model, provider
    );

    // Emit progress: decoding
    emit_progress(&app, &meeting_id, "decoding", 5, "Decoding audio file...");

    // Check for cancellation
    if RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst) {
        return Err(anyhow!("已取消重新转写"));
    }

    // Decode the audio file (CPU-intensive, run in blocking task)
    let path_for_decode = audio_path.clone();
    let decoded = tokio::task::spawn_blocking(move || {
        decode_audio_file(&path_for_decode)
    })
    .await
    .map_err(|e| anyhow!("Decode task panicked: {}", e))??;
    let duration_seconds = decoded.duration_seconds;

    info!(
        "Decoded audio: {:.2}s, {}Hz, {} channels",
        duration_seconds, decoded.sample_rate, decoded.channels
    );

    emit_progress(&app, &meeting_id, "decoding", 15, "Converting audio format...");

    // Check for cancellation
    if RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst) {
        return Err(anyhow!("已取消重新转写"));
    }

    // Convert to 16kHz mono format (CPU-intensive, run in blocking task)
    let audio_samples = tokio::task::spawn_blocking(move || {
        decoded.to_whisper_format()
    })
    .await
    .map_err(|e| anyhow!("Resample task panicked: {}", e))?;
    info!("Converted to 16kHz mono format: {} samples", audio_samples.len());

    emit_progress(&app, &meeting_id, "vad", 20, "正在检测发言片段…");

    // Check for cancellation
    if RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst) {
        return Err(anyhow!("已取消重新转写"));
    }

    // Use VAD to find natural speech boundaries (same approach as live transcription)
    // IMPORTANT: Run VAD in a blocking task to avoid blocking the async runtime
    // For large files (35+ minutes), VAD processing can take several minutes
    let app_for_vad = app.clone();
    let meeting_id_for_vad = meeting_id.clone();

    let speech_segments = tokio::task::spawn_blocking(move || {
        get_speech_chunks_with_progress(
            &audio_samples,
            VAD_REDEMPTION_TIME_MS,
            |vad_progress, segments_found| {
                // Map VAD progress (0-100) to overall progress (20-25)
                let overall_progress = 20 + (vad_progress as f32 * 0.05) as u32;
                emit_progress(
                    &app_for_vad,
                    &meeting_id_for_vad,
                    "vad",
                    overall_progress,
                    &format!("正在检测发言片段… {}%（已找到 {} 段）", vad_progress, segments_found),
                );

                // Return false to cancel if cancellation requested
                !RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst)
            },
        )
    })
    .await
    .map_err(|e| anyhow!("VAD task panicked: {}", e))?
    .map_err(|e| anyhow!("VAD processing failed: {}", e))?;

    let total_segments = speech_segments.len();
    info!("VAD detected {} speech segments (redemption_time={}ms)", total_segments, VAD_REDEMPTION_TIME_MS);

    // Diagnostic: log segment duration distribution
    if !speech_segments.is_empty() {
        let durations_ms: Vec<f64> = speech_segments.iter()
            .map(|s| s.end_timestamp_ms - s.start_timestamp_ms)
            .collect();
        let total_speech_ms: f64 = durations_ms.iter().sum();
        let avg_duration = total_speech_ms / durations_ms.len() as f64;
        let min_duration = durations_ms.iter().cloned().fold(f64::INFINITY, f64::min);
        let max_duration = durations_ms.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        info!(
            "VAD segment stats: avg={:.0}ms, min={:.0}ms, max={:.0}ms, total_speech={:.1}s/{:.1}s ({:.0}%)",
            avg_duration, min_duration, max_duration,
            total_speech_ms / 1000.0, duration_seconds,
            (total_speech_ms / 1000.0 / duration_seconds) * 100.0
        );
        // Log first 10 segments for detailed inspection
        for (i, seg) in speech_segments.iter().take(10).enumerate() {
            let dur = seg.end_timestamp_ms - seg.start_timestamp_ms;
            debug!("  Segment {}: {:.0}ms-{:.0}ms ({:.0}ms, {} samples)",
                i, seg.start_timestamp_ms, seg.end_timestamp_ms, dur, seg.samples.len());
        }
        if total_segments > 10 {
            debug!("  ... and {} more segments", total_segments - 10);
        }
    }

    if total_segments == 0 {
        warn!("音频中未检测到发言");
        return Err(anyhow!("音频中未检测到发言"));
    }

    emit_progress(&app, &meeting_id, "transcribing", 25, "正在加载转写引擎…");

    // Initialize the appropriate engine once (not per-segment)
    let api_engine = if provider.as_deref() == Some("meeting-api") {
        Some(crate::audio::transcription::meeting_api::MeetingApiProvider::from_app(&app).map_err(|e| anyhow!(e))?)
    } else { None };
    use crate::audio::transcription::TranscriptionProvider;
    let whisper_engine = if api_engine.is_none() && !use_parakeet && !use_qwen {
        Some(get_or_init_whisper(&app, model.as_deref()).await?)
    } else {
        None
    };
    let parakeet_engine = if use_parakeet {
        Some(get_or_init_parakeet(&app, model.as_deref()).await?)
    } else {
        None
    };
    let qwen_engine = if use_qwen {
        Some(
            crate::qwen_engine::commands::engine_for_batch(&app, model.as_deref())
                .await
                .map_err(|error| anyhow!(error))?,
        )
    } else {
        None
    };

    // Split very long segments at silence boundaries for better transcription quality.
    // Hard cuts at arbitrary sample positions lose words at boundaries. Instead, scan
    // for the lowest-energy window near the target split point and cut there.
    const MAX_SEGMENT_SAMPLES: usize = 25 * 16000; // 25 seconds at 16kHz

    let mut processable_segments: Vec<crate::audio::vad::SpeechSegment> = Vec::new();
    for segment in &speech_segments {
        if segment.samples.len() > MAX_SEGMENT_SAMPLES {
            debug!(
                "Splitting large segment ({:.0}ms, {} samples) at silence boundaries",
                segment.end_timestamp_ms - segment.start_timestamp_ms,
                segment.samples.len()
            );

            let sub_segments = split_segment_at_silence(segment, MAX_SEGMENT_SAMPLES);
            debug!("Split into {} sub-segments", sub_segments.len());
            processable_segments.extend(sub_segments);
        } else {
            processable_segments.push(segment.clone());
        }
    }

    let processable_count = processable_segments.len();
    info!("Processing {} segments (after splitting)", processable_count);

    // Process each speech segment with progress updates
    let mut all_transcripts: Vec<(String, f64, f64)> = Vec::new(); // (text, start_ms, end_ms)
    let mut total_confidence = 0.0f32;

    for (i, segment) in processable_segments.iter().enumerate() {
        // Check for cancellation before each segment
        if RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst) {
            return Err(anyhow!("已取消重新转写"));
        }

        // Calculate progress (25% to 80% range for transcription)
        let progress = 25 + ((i as f32 / processable_count as f32) * 55.0) as u32;
        let segment_duration_sec = (segment.end_timestamp_ms - segment.start_timestamp_ms) / 1000.0;
        emit_progress(
            &app,
            &meeting_id,
            "transcribing",
            progress,
            &format!(
                "正在转写第 {} / {} 段（{:.1} 秒）…",
                i + 1,
                processable_count,
                segment_duration_sec
            ),
        );

        // Skip very short segments (< 100ms of audio = 1600 samples at 16kHz)
        if segment.samples.len() < 1600 {
            debug!("Skipping short segment {} with {} samples", i, segment.samples.len());
            continue;
        }

        // Transcribe this segment
        let (text, conf) = if let Some(engine) = &api_engine {
            let result = engine.transcribe(segment.samples.clone(), language.clone()).await.map_err(|e| anyhow!(e))?;
            (result.text, result.confidence.unwrap_or(0.0))
        } else if use_qwen {
            let engine = qwen_engine.as_ref().unwrap();
            let text = engine
                .transcribe(segment.samples.clone())
                .await
                .map_err(|e| anyhow!("Qwen transcription failed on segment {}: {}", i, e))?;
            (text, 0.9f32)
        } else if use_parakeet {
            let engine = parakeet_engine.as_ref().unwrap();
            let text = engine
                .transcribe_audio(segment.samples.clone())
                .await
                .map_err(|e| anyhow!("Parakeet transcription failed on segment {}: {}", i, e))?;
            (text, 0.9f32)
        } else {
            let engine = whisper_engine.as_ref().unwrap();
            let (text, conf, _) = engine
                .transcribe_audio_with_confidence(segment.samples.clone(), language.clone())
                .await
                .map_err(|e| anyhow!("Whisper transcription failed on segment {}: {}", i, e))?;
            (text, conf)
        };

        // Skip empty transcripts
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            debug!(
                "Segment {}/{}: {:.1}s, conf={:.2}",
                i + 1, processable_count, segment_duration_sec, conf
            );
            all_transcripts.push((text, segment.start_timestamp_ms, segment.end_timestamp_ms));
            total_confidence += conf;
        } else {
            debug!("Segment {}/{}: {:.1}s — empty transcription", i + 1, processable_count, segment_duration_sec);
        }
    }

    let transcribed_count = all_transcripts.len();
    let avg_confidence = if transcribed_count > 0 {
        total_confidence / transcribed_count as f32
    } else {
        0.0
    };

    info!(
        "Transcription complete: {} segments transcribed out of {}, avg confidence: {:.2}",
        transcribed_count, processable_count, avg_confidence
    );

    // Check for cancellation
    if RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst) {
        return Err(anyhow!("已取消重新转写"));
    }

    emit_progress(&app, &meeting_id, "saving", 80, "正在保存转写…");

    // Create transcript segments with proper timestamps from VAD
    let segments = create_transcript_segments(&all_transcripts);

    // Save to database
    let app_state = app
        .try_state::<AppState>()
        .ok_or_else(|| anyhow!("App state not available"))?;

    save_filetrans_result(app_state.db_manager.pool(), &folder_path, &meeting_id, &segments, &RETRANSCRIPTION_CANCELLED).await?;

    // Find audio filename for metadata
    let audio_filename = audio_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("audio.mp4")
        .to_string();

    if let Err(e) = write_retranscription_metadata(
        &folder_path,
        &meeting_id,
        duration_seconds,
        &audio_filename,
    ) {
        warn!("Failed to update metadata.json: {}", e);
    }

    emit_progress(&app, &meeting_id, "complete", 100, "重新转写完成");

    Ok(RetranscriptionResult {
        meeting_id,
        segments_count: segments.len(),
        duration_seconds,
        language,
    })
}

async fn run_filetrans<R: Runtime>(
    app: &AppHandle<R>,
    meeting_id: String,
    folder: &Path,
    audio: &Path,
    language: Option<String>,
) -> Result<RetranscriptionResult> {
    let config = super::transcription::meeting_api::load_config(app)
        .map_err(|e| anyhow!(e))?
        .filetrans
        .ok_or_else(|| anyhow!("请先配置独立的百炼文件转写服务"))?;
    let result = super::transcription::bailian_filetrans::transcribe(
        &config,
        audio,
        language.as_deref(),
        &RETRANSCRIPTION_CANCELLED,
        |stage, progress, message| emit_progress(app, &meeting_id, stage, progress, message),
    )
    .await
    .map_err(|e| anyhow!(e))?;
    let segments = create_transcript_segments(&result.sentences);
    if segments.is_empty() {
        return Err(anyhow!("未返回有效发言；原转写已保留"));
    }
    if RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst) {
        return Err(anyhow!("已取消重新转写；原转写已保留"));
    }
    emit_progress(app, &meeting_id, "saving", 85, "正在备份并保存完整转写…");
    let state = app
        .try_state::<AppState>()
        .ok_or_else(|| anyhow!("App state not available"))?;
    let pool = state.db_manager.pool();
    save_filetrans_result(pool, folder, &meeting_id, &segments, &RETRANSCRIPTION_CANCELLED).await?;
    let filename = audio
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("audio.mp4");
    if let Err(error) =
        write_retranscription_metadata(folder, &meeting_id, result.duration_seconds, filename)
    {
        warn!("Filetrans saved, but metadata update failed: {}", error);
    }
    emit_progress(app, &meeting_id, "complete", 100, "百炼文件转写完成");
    Ok(RetranscriptionResult {
        meeting_id,
        segments_count: segments.len(),
        duration_seconds: result.duration_seconds,
        language,
    })
}

/// Keep backups and validate all writes before replacing the previous transcript.
async fn save_filetrans_result(
    pool: &sqlx::SqlitePool,
    folder: &Path,
    meeting_id: &str,
    segments: &[crate::api::TranscriptSegment],
    cancel: &AtomicBool,
) -> Result<()> {
    if segments.is_empty() { return Err(anyhow!("未返回有效发言；原转写已保留")); }
    if cancel.load(Ordering::SeqCst) { return Err(anyhow!("已取消重新转写；原转写已保留")); }
    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM optimization_snapshot WHERE meeting_id=?").bind(meeting_id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO optimization_snapshot SELECT t.*, EXISTS(SELECT 1 FROM manual_speaker_assignments WHERE transcript_id=t.id) FROM transcripts t WHERE meeting_id=?")
        .bind(meeting_id).execute(&mut *tx).await?;
    let old: Vec<crate::database::models::Transcript> =
        sqlx::query_as("SELECT * FROM transcripts WHERE meeting_id = ? ORDER BY segment_order, id")
            .bind(meeting_id)
            .fetch_all(&mut *tx)
            .await?;
    let locked: std::collections::HashSet<String> = sqlx::query_scalar("SELECT id FROM optimization_snapshot WHERE meeting_id=? AND locked=1")
        .bind(meeting_id).fetch_all(&mut *tx).await?.into_iter().collect();
    let backup_id = uuid::Uuid::new_v4();
    // Keep both the exact previous export and database rows, including speaker labels.
    let target = folder.join("transcripts.json");
    let backup = folder.join(format!("transcripts-before-filetrans-{backup_id}.json"));
    let had_export = target.exists();
    if had_export {
        std::fs::copy(&target, &backup)?;
    }
    std::fs::write(
        folder.join(format!(
            "transcripts-database-before-filetrans-{backup_id}.json"
        )),
        serde_json::to_vec_pretty(&old)?,
    )?;
    let staged = tempfile::tempdir_in(folder)?;
    let mut segments = segments.to_vec();
    sqlx::query("DELETE FROM transcripts WHERE meeting_id = ?")
        .bind(meeting_id)
        .execute(&mut *tx)
        .await?;
    for (index, segment) in segments.iter_mut().enumerate() {
        let anchor = trusted_overlap(segment, &old, &locked);
        segment.speaker = anchor.clone().flatten();
        sqlx::query("INSERT INTO transcripts (id, meeting_id, transcript, timestamp, audio_start_time, audio_end_time, duration, segment_order, speaker) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(&segment.id).bind(meeting_id).bind(&segment.text).bind(&segment.timestamp)
            .bind(segment.audio_start_time).bind(segment.audio_end_time).bind(segment.duration).bind(index as i64)
            .bind(&segment.speaker)
            .execute(&mut *tx).await?;
        if anchor.is_some() {
            sqlx::query("INSERT INTO manual_speaker_assignments VALUES (?)").bind(&segment.id).execute(&mut *tx).await?;
        }
    }
    write_transcripts_json(staged.path(), &segments)?;
    if cancel.load(Ordering::SeqCst) {
        return Err(anyhow!("已取消重新转写；原转写已保留"));
    }
    // No cancellation during this short commit boundary: disk and database must agree.
    std::fs::rename(staged.path().join("transcripts.json"), &target)?;
    if let Err(error) = tx.commit().await {
        let restored = if had_export {
            std::fs::copy(&backup, &target).map(|_| ())
        } else {
            std::fs::remove_file(&target)
        };
        if restored.is_err() {
            return Err(anyhow!(
                "数据库保存失败，导出恢复失败；原数据备份位于 {}",
                backup.display()
            ));
        }
        return Err(anyhow!("数据库保存失败，原转写已恢复：{}", error));
    }
    Ok(())
}

/// Emit progress event
fn trusted_overlap(segment: &crate::api::TranscriptSegment, old: &[crate::database::models::Transcript], locked: &std::collections::HashSet<String>) -> Option<Option<String>> {
    let (start, end) = (segment.audio_start_time?, segment.audio_end_time?);
    if end <= start { return None; }
    let mut choice = None;
    let mut coverage = 0.0;
    for row in old {
        let (Some(left), Some(right)) = (row.audio_start_time, row.audio_end_time) else { continue };
        let overlap = end.min(right) - start.max(left);
        if overlap <= 0.0 { continue; }
        if !locked.contains(&row.id) && !row.speaker.as_deref().is_some_and(super::transcription::diarization::named) { continue; }
        if choice.as_ref().is_some_and(|name| name != &row.speaker) { return Some(None); }
        choice = Some(row.speaker.clone());
        coverage += overlap;
    }
    if coverage >= (end-start)*0.67 { choice } else { choice.map(|_| None) }
}

#[tauri::command]
pub async fn optimization_snapshot(state: tauri::State<'_, AppState>, meeting_id: String, restore: bool) -> Result<bool,String> {
    let pool = state.db_manager.pool();
    let present: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM optimization_snapshot WHERE meeting_id=?)")
        .bind(&meeting_id).fetch_one(pool).await.map_err(|error|error.to_string())?;
    if !restore || !present { return Ok(present); }
    let _job = super::common::try_acquire_meeting_job()?;
    restore_snapshot(pool, &meeting_id).await.map_err(|error|error.to_string())?;
    super::transcription::speaker_names::sync_export(pool, &meeting_id).await?;
    Ok(true)
}

async fn restore_snapshot(pool: &sqlx::SqlitePool, meeting: &str) -> Result<()> {
    let mut tx = pool.begin().await?;
    let fields = "id,meeting_id,transcript,timestamp,speaker,summary,action_items,key_points,audio_start_time,audio_end_time,duration,segment_order,recognition";
    sqlx::query("DELETE FROM transcripts WHERE meeting_id=?").bind(meeting).execute(&mut *tx).await?;
    if sqlx::query(&format!("INSERT INTO transcripts ({fields}) SELECT {fields} FROM optimization_snapshot WHERE meeting_id=?"))
        .bind(meeting).execute(&mut *tx).await?.rows_affected() == 0 { return Err(anyhow!("备份不存在")); }
    sqlx::query("INSERT INTO manual_speaker_assignments SELECT id FROM optimization_snapshot WHERE meeting_id=? AND locked=1").bind(meeting).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM optimization_snapshot WHERE meeting_id=?").bind(meeting).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

fn emit_progress<R: Runtime>(
    app: &AppHandle<R>,
    meeting_id: &str,
    stage: &str,
    progress: u32,
    message: &str,
) {
    let _ = app.emit(
        "retranscription-progress",
        RetranscriptionProgress {
            meeting_id: meeting_id.to_string(),
            stage: stage.to_string(),
            progress_percentage: progress,
            message: message.to_string(),
        },
    );
}

/// Get or initialize the Whisper engine, auto-loading the model if needed
/// If `requested_model` is provided, ensures that specific model is loaded
async fn get_or_init_whisper<R: Runtime>(
    app: &AppHandle<R>,
    requested_model: Option<&str>,
) -> Result<Arc<WhisperEngine>> {
    use crate::whisper_engine::commands::WHISPER_ENGINE;

    let engine = {
        let guard = WHISPER_ENGINE.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().cloned()
    };

    match engine {
        Some(e) => {
            // Determine which model to use
            let target_model = match requested_model {
                Some(model) => model.to_string(),
                None => get_configured_whisper_model(app).await?,
            };

            // Check if the correct model is already loaded
            let current_model = e.get_current_model().await;
            let needs_load = match &current_model {
                Some(loaded) => loaded != &target_model,
                None => true,
            };

            if needs_load {
                info!(
                    "Loading Whisper model '{}' (current: {:?})",
                    target_model, current_model
                );

                // Discover available models first (populates the internal cache)
                info!("Discovering available Whisper models...");
                if let Err(discover_err) = e.discover_models().await {
                    warn!("Error during model discovery (continuing anyway): {}", discover_err);
                }

                match e.load_model(&target_model).await {
                    Ok(_) => {
                        info!("Whisper model '{}' loaded successfully", target_model);
                        Ok(e)
                    }
                    Err(load_err) => {
                        error!("Failed to load Whisper model '{}': {}", target_model, load_err);
                        Err(anyhow!("Failed to load Whisper model '{}': {}", target_model, load_err))
                    }
                }
            } else {
                info!("Whisper model '{}' already loaded", target_model);
                Ok(e)
            }
        }
        None => Err(anyhow!("Whisper engine not initialized")),
    }
}

/// Get the configured Whisper model name from the database
async fn get_configured_whisper_model<R: Runtime>(app: &AppHandle<R>) -> Result<String> {
    debug!("Getting configured Whisper model from database...");

    let app_state = app
        .try_state::<AppState>()
        .ok_or_else(|| {
            error!("App state not available");
            anyhow!("App state not available")
        })?;

    debug!("Querying transcript_settings table...");

    // Query the transcript settings from the database - get both provider and model
    let result: Option<(String, String)> = sqlx::query_as(
        "SELECT provider, model FROM transcript_settings WHERE id = '1'"
    )
    .fetch_optional(app_state.db_manager.pool())
    .await
    .map_err(|e| {
        error!("Failed to query transcript config: {}", e);
        anyhow!("Failed to query transcript config: {}", e)
    })?;

    match result {
        Some((provider, model)) => {
            info!("Found transcript config: provider={}, model={}", provider, model);

            // Check if provider is Whisper-based
            if provider == "localWhisper" || provider == "whisper" {
                Ok(model)
            } else {
                error!("Retranscription requires Whisper provider, but configured provider is: {}", provider);
                Err(anyhow!("Retranscription requires Whisper. Current provider '{}' does not support retranscription with language selection.", provider))
            }
        },
        None => {
            // Default to configured Whisper model if no config exists
            warn!("No transcript config found, using default model '{}'", DEFAULT_WHISPER_MODEL);
            Ok(DEFAULT_WHISPER_MODEL.to_string())
        }
    }
}

/// Get or initialize the Parakeet engine, auto-loading the model if needed
async fn get_or_init_parakeet<R: Runtime>(
    app: &AppHandle<R>,
    requested_model: Option<&str>,
) -> Result<Arc<ParakeetEngine>> {
    use crate::parakeet_engine::commands::PARAKEET_ENGINE;

    let engine = {
        let guard = PARAKEET_ENGINE.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().cloned()
    };

    match engine {
        Some(e) => {
            // Determine which model to use
            let target_model = match requested_model {
                Some(model) => model.to_string(),
                None => get_configured_parakeet_model(app).await?,
            };

            // Check if the correct model is already loaded
            let current_model = e.get_current_model().await;
            let needs_load = match &current_model {
                Some(loaded) => loaded != &target_model,
                None => true,
            };

            if needs_load {
                info!(
                    "Loading Parakeet model '{}' (current: {:?})",
                    target_model, current_model
                );

                // Discover available models first
                info!("Discovering available Parakeet models...");
                if let Err(discover_err) = e.discover_models().await {
                    warn!("Error during Parakeet model discovery (continuing anyway): {}", discover_err);
                }

                match e.load_model(&target_model).await {
                    Ok(_) => {
                        info!("Parakeet model '{}' loaded successfully", target_model);
                        Ok(e)
                    }
                    Err(load_err) => {
                        error!("Failed to load Parakeet model '{}': {}", target_model, load_err);
                        Err(anyhow!("Failed to load Parakeet model '{}': {}", target_model, load_err))
                    }
                }
            } else {
                info!("Parakeet model '{}' already loaded", target_model);
                Ok(e)
            }
        }
        None => Err(anyhow!("Parakeet engine not initialized")),
    }
}

/// Get the configured Parakeet model name from the database
async fn get_configured_parakeet_model<R: Runtime>(app: &AppHandle<R>) -> Result<String> {
    debug!("Getting configured Parakeet model from database...");

    let app_state = app
        .try_state::<AppState>()
        .ok_or_else(|| {
            error!("App state not available");
            anyhow!("App state not available")
        })?;

    // Query the transcript settings from the database
    let result: Option<(String, String)> = sqlx::query_as(
        "SELECT provider, model FROM transcript_settings WHERE id = '1'"
    )
    .fetch_optional(app_state.db_manager.pool())
    .await
    .map_err(|e| {
        error!("Failed to query transcript config: {}", e);
        anyhow!("Failed to query transcript config: {}", e)
    })?;

    match result {
        Some((provider, model)) => {
            info!("Found transcript config: provider={}, model={}", provider, model);

            if provider == "parakeet" {
                Ok(model)
            } else {
                // Default to configured Parakeet model
                warn!("Configured provider is not Parakeet, using default model");
                Ok(DEFAULT_PARAKEET_MODEL.to_string())
            }
        },
        None => {
            // Default to configured Parakeet model if no config exists
            warn!("No transcript config found, using default Parakeet model");
            Ok(DEFAULT_PARAKEET_MODEL.to_string())
        }
    }
}

/// Write or update metadata.json for retranscription (preserves existing fields, adds retranscribed_at)
fn write_retranscription_metadata(
    folder: &Path,
    meeting_id: &str,
    duration_seconds: f64,
    audio_filename: &str,
) -> Result<()> {
    let metadata_path = folder.join("metadata.json");
    let temp_path = folder.join(".metadata.json.tmp");
    let now = chrono::Utc::now().to_rfc3339();

    // Try to read existing metadata and update it
    let json = if metadata_path.exists() {
        let existing = std::fs::read_to_string(&metadata_path)?;
        let mut value: serde_json::Value = serde_json::from_str(&existing)?;
        if let Some(obj) = value.as_object_mut() {
            obj.insert("duration_seconds".to_string(), serde_json::json!(duration_seconds));
            obj.insert("retranscribed_at".to_string(), serde_json::json!(now));
            obj.insert("status".to_string(), serde_json::json!("completed"));
            obj.insert("transcript_file".to_string(), serde_json::json!("transcripts.json"));
            obj.remove("detected_summary_language");
        }
        value
    } else {
        serde_json::json!({
            "version": "1.0",
            "meeting_id": meeting_id,
            "created_at": now,
            "completed_at": now,
            "retranscribed_at": now,
            "duration_seconds": duration_seconds,
            "audio_file": audio_filename,
            "transcript_file": "transcripts.json",
            "status": "completed",
            "source": "retranscription"
        })
    };

    let json_string = serde_json::to_string_pretty(&json)?;
    std::fs::write(&temp_path, &json_string)?;
    std::fs::rename(&temp_path, &metadata_path)?;

    info!("Wrote metadata.json to {}", metadata_path.display());
    Ok(())
}

// Tauri commands

/// Response when retranscription is started
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RetranscriptionStarted {
    pub meeting_id: String,
    pub message: String,
}

// Start retranscription (Beta gated using configContext.betaFeatures)
#[tauri::command]
pub async fn start_retranscription_command<R: Runtime>(
    app: AppHandle<R>,
    meeting_id: String,
    meeting_folder_path: String,
    language: Option<String>,
    model: Option<String>,
    provider: Option<String>,
) -> Result<RetranscriptionStarted, String> {

    // Check if retranscription is already in progress (guard will be acquired in start_retranscription)
    if RETRANSCRIPTION_IN_PROGRESS.load(Ordering::SeqCst) {
        return Err("Retranscription already in progress".to_string());
    }

    // Clone values for the spawned task
    let meeting_id_clone = meeting_id.clone();

    // Spawn the retranscription in a background task
    tauri::async_runtime::spawn(async move {
        let result = start_retranscription(
            app,
            meeting_id_clone,
            meeting_folder_path,
            language,
            model,
            provider,
        )
        .await;

        // Errors are already emitted as events in start_retranscription
        // so we just log here for debugging
        if let Err(e) = result {
            error!("Retranscription failed: {}", e);
        }
    });

    Ok(RetranscriptionStarted {
        meeting_id,
        message: "Retranscription started".to_string(),
    })
}

#[tauri::command]
pub async fn cancel_retranscription_command() -> Result<(), String> {
    if !is_retranscription_in_progress() {
        return Err("No retranscription in progress".to_string());
    }
    cancel_retranscription();
    Ok(())
}

#[tauri::command]
pub async fn is_retranscription_in_progress_command() -> bool {
    is_retranscription_in_progress()
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn filetrans_fixture() -> (tempfile::TempDir, sqlx::SqlitePool) {
        let dir = tempfile::tempdir().unwrap();
        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(dir.path().join("fixture.db")).create_if_missing(true).foreign_keys(true);
        let pool = sqlx::sqlite::SqlitePoolOptions::new().max_connections(1)
            .connect_with(options).await.unwrap();
        for statement in [
            "CREATE TABLE transcripts (id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL, transcript TEXT NOT NULL, timestamp TEXT NOT NULL, speaker TEXT, summary TEXT, action_items TEXT, key_points TEXT, audio_start_time REAL, audio_end_time REAL, duration REAL, segment_order INTEGER)",
            "CREATE TABLE summary_processes (meeting_id TEXT PRIMARY KEY, status TEXT, result TEXT, result_backup TEXT, result_backup_timestamp TEXT)",
            "INSERT INTO transcripts (id, meeting_id, transcript, timestamp, speaker, segment_order) VALUES ('old', 'meeting', '原始转写', 'old-time', '原说话人', 0)",
            "INSERT INTO summary_processes (meeting_id, status, result, result_backup) VALUES ('meeting', 'completed', '原纪要', '更早纪要')",
        ] {
            sqlx::query(statement).execute(&pool).await.unwrap();
        }
        std::fs::write(dir.path().join("transcripts.json"), b"exact original export\r\n").unwrap();
        sqlx::query("CREATE TABLE meetings(id TEXT PRIMARY KEY)").execute(&pool).await.unwrap();
        sqlx::query("CREATE TABLE manual_speaker_assignments(transcript_id TEXT PRIMARY KEY REFERENCES transcripts(id) ON DELETE CASCADE)").execute(&pool).await.unwrap();
        sqlx::raw_sql(include_str!("../../migrations/20261215000000_notebooks.sql")).execute(&pool).await.unwrap();
        (dir, pool)
    }

    async fn assert_original_filetrans_state(pool: &sqlx::SqlitePool, folder: &Path) {
        let rows: Vec<(String, String, Option<String>)> = sqlx::query_as("SELECT id, transcript, speaker FROM transcripts ORDER BY id")
            .fetch_all(pool).await.unwrap();
        assert_eq!(rows, vec![("old".into(), "原始转写".into(), Some("原说话人".into()))]);
        let summary: (String, Option<String>, Option<String>) = sqlx::query_as("SELECT status, result, result_backup FROM summary_processes WHERE meeting_id = 'meeting'")
            .fetch_one(pool).await.unwrap();
        assert_eq!(summary, ("completed".into(), Some("原纪要".into()), Some("更早纪要".into())));
        assert_eq!(std::fs::read(folder.join("transcripts.json")).unwrap(), b"exact original export\r\n");
    }

    #[tokio::test]
    async fn filetrans_sql_failure_rolls_back_deleted_rows_and_summary() {
        let (dir, pool) = filetrans_fixture().await;
        // Abort during INSERT after the old rows have already been deleted in the transaction.
        sqlx::query("CREATE TRIGGER reject_filetrans BEFORE INSERT ON transcripts WHEN NEW.id != 'old' BEGIN SELECT RAISE(ABORT, 'simulated disk/database failure'); END")
            .execute(&pool).await.unwrap();
        let segments = create_transcript_segments(&[("新转写".into(), 100.0, 900.0)]);
        assert!(save_filetrans_result(&pool, dir.path(), "meeting", &segments, &AtomicBool::new(false)).await.is_err());
        assert_original_filetrans_state(&pool, dir.path()).await;
        pool.close().await;
    }

    #[tokio::test]
    async fn filetrans_commit_failure_restores_already_replaced_export() {
        let (dir, pool) = filetrans_fixture().await;
        // A deferred FK violation surfaces only at COMMIT, after the export rename.
        for statement in [
            "CREATE TABLE commit_parent (id TEXT PRIMARY KEY)",
            "CREATE TABLE commit_guard (id TEXT REFERENCES commit_parent(id) DEFERRABLE INITIALLY DEFERRED)",
            "CREATE TRIGGER fail_filetrans_commit AFTER INSERT ON transcripts BEGIN INSERT INTO commit_guard (id) VALUES (NEW.id); END",
        ] {
            sqlx::query(statement).execute(&pool).await.unwrap();
        }
        let segments = create_transcript_segments(&[("新转写".into(), 100.0, 900.0)]);
        let error = save_filetrans_result(&pool, dir.path(), "meeting", &segments, &AtomicBool::new(false)).await.unwrap_err();
        assert!(error.to_string().contains("数据库保存失败，原转写已恢复"));
        assert_original_filetrans_state(&pool, dir.path()).await;
        pool.close().await;
    }

    #[tokio::test]
    async fn filetrans_export_write_failure_and_cancel_preserve_old_data() {
        let (dir, pool) = filetrans_fixture().await;
        let segments = create_transcript_segments(&[("新转写".into(), 100.0, 900.0)]);
        // A file where a directory is expected causes a real filesystem write failure,
        // without relying on platform-specific permission bits or ACLs.
        assert!(save_filetrans_result(&pool, &dir.path().join("transcripts.json"), "meeting", &segments, &AtomicBool::new(false)).await.is_err());
        assert_original_filetrans_state(&pool, dir.path()).await;
        assert!(save_filetrans_result(&pool, dir.path(), "meeting", &segments, &AtomicBool::new(true)).await.is_err());
        assert_original_filetrans_state(&pool, dir.path()).await;
        assert!(save_filetrans_result(&pool, dir.path(), "meeting", &[], &AtomicBool::new(false)).await.is_err());
        assert_original_filetrans_state(&pool, dir.path()).await;
        pool.close().await;
    }

    #[tokio::test]
    async fn optimization_keeps_locks_and_restores_original_rows() {
        let (dir,pool) = filetrans_fixture().await;
        sqlx::raw_sql("UPDATE transcripts SET audio_start_time=0,audio_end_time=2; INSERT INTO manual_speaker_assignments VALUES('old'); INSERT INTO transcripts(id,meeting_id,transcript,timestamp,audio_start_time,audio_end_time,segment_order) VALUES('clear','meeting','旧','now',2,4,1); INSERT INTO manual_speaker_assignments VALUES('clear');").execute(&pool).await.unwrap();
        let segments = create_transcript_segments(&[("甲".into(),0.,1000.),("乙".into(),1000.,2000.),("丙".into(),2000.,4000.)]);
        save_filetrans_result(&pool,dir.path(),"meeting",&segments,&AtomicBool::new(false)).await.unwrap();
        let labels:Vec<Option<String>> = sqlx::query_scalar("SELECT speaker FROM transcripts JOIN manual_speaker_assignments ON transcript_id=id ORDER BY segment_order").fetch_all(&pool).await.unwrap();
        assert_eq!(labels,vec![Some("原说话人".into()),Some("原说话人".into()),None]);
        restore_snapshot(&pool,"meeting").await.unwrap();
        assert!(restore_snapshot(&pool,"meeting").await.is_err());
        assert_eq!(sqlx::query_scalar::<_,String>("SELECT transcript FROM transcripts JOIN manual_speaker_assignments ON transcript_id=id WHERE id='old'").fetch_one(&pool).await.unwrap(),"原始转写");
    }

    #[tokio::test]
    async fn filetrans_success_replaces_export_and_rows_and_preserves_summary() {
        let (dir, pool) = filetrans_fixture().await;
        let segments = create_transcript_segments(&[("新转写".into(), 7_200_000.0, 7_201_500.0)]);
        save_filetrans_result(&pool, dir.path(), "meeting", &segments, &AtomicBool::new(false)).await.unwrap();
        let row: (String, f64, f64, Option<String>) = sqlx::query_as("SELECT transcript, audio_start_time, audio_end_time, speaker FROM transcripts WHERE meeting_id = 'meeting'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!(row, ("新转写".into(), 7200.0, 7201.5, None));
        let summary: (String, Option<String>, Option<String>) = sqlx::query_as("SELECT status, result, result_backup FROM summary_processes WHERE meeting_id = 'meeting'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!(summary, ("completed".into(), Some("原纪要".into()), Some("更早纪要".into())));
        let paths: Vec<_> = std::fs::read_dir(dir.path()).unwrap().map(|entry| entry.unwrap().path()).collect();
        let export_backup = paths.iter().find(|path| path.file_name().unwrap().to_string_lossy().starts_with("transcripts-before-filetrans-")).unwrap();
        assert_eq!(std::fs::read(export_backup).unwrap(), b"exact original export\r\n");
        let db_backup = paths.iter().find(|path| path.file_name().unwrap().to_string_lossy().starts_with("transcripts-database-before-filetrans-")).unwrap();
        let old: serde_json::Value = serde_json::from_slice(&std::fs::read(db_backup).unwrap()).unwrap();
        assert_eq!(old[0]["transcript"], "原始转写");
        assert_eq!(old[0]["speaker"], "原说话人");
        let export: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.path().join("transcripts.json")).unwrap()).unwrap();
        assert_eq!(export["segments"][0]["text"], "新转写");
        assert_eq!(export["segments"][0]["audio_start_time"], 7200.0);
        pool.close().await;
    }

    #[test]
    fn test_create_transcript_segments_empty() {
        let transcripts: Vec<(String, f64, f64)> = vec![];
        let segments = create_transcript_segments(&transcripts);
        assert!(segments.is_empty());
    }

    #[test]
    fn test_create_transcript_segments_single() {
        let transcripts = vec![
            ("Hello world".to_string(), 0.0, 1500.0), // 0-1.5 seconds
        ];
        let segments = create_transcript_segments(&transcripts);

        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0].text, "Hello world");
        assert_eq!(segments[0].audio_start_time, Some(0.0));
        assert_eq!(segments[0].audio_end_time, Some(1.5));
        assert_eq!(segments[0].duration, Some(1.5));
    }

    #[test]
    fn test_create_transcript_segments_multiple() {
        let transcripts = vec![
            ("First segment".to_string(), 0.0, 2000.0),      // 0-2 seconds
            ("Second segment".to_string(), 3000.0, 5000.0),  // 3-5 seconds
            ("Third segment".to_string(), 6500.0, 8000.0),   // 6.5-8 seconds
        ];
        let segments = create_transcript_segments(&transcripts);

        assert_eq!(segments.len(), 3);

        // First segment
        assert_eq!(segments[0].text, "First segment");
        assert_eq!(segments[0].audio_start_time, Some(0.0));
        assert_eq!(segments[0].audio_end_time, Some(2.0));
        assert_eq!(segments[0].duration, Some(2.0));

        // Second segment
        assert_eq!(segments[1].text, "Second segment");
        assert_eq!(segments[1].audio_start_time, Some(3.0));
        assert_eq!(segments[1].audio_end_time, Some(5.0));
        assert_eq!(segments[1].duration, Some(2.0));

        // Third segment
        assert_eq!(segments[2].text, "Third segment");
        assert_eq!(segments[2].audio_start_time, Some(6.5));
        assert_eq!(segments[2].audio_end_time, Some(8.0));
        assert_eq!(segments[2].duration, Some(1.5));
    }

    #[test]
    fn test_create_transcript_segments_trims_whitespace() {
        let transcripts = vec![
            ("  Hello with spaces  ".to_string(), 0.0, 1000.0),
        ];
        let segments = create_transcript_segments(&transcripts);

        assert_eq!(segments.len(), 1);
        assert_eq!(segments[0].text, "Hello with spaces");
    }

    #[test]
    fn test_create_transcript_segments_generates_unique_ids() {
        let transcripts = vec![
            ("Segment one".to_string(), 0.0, 1000.0),
            ("Segment two".to_string(), 1000.0, 2000.0),
        ];
        let segments = create_transcript_segments(&transcripts);

        assert_eq!(segments.len(), 2);
        assert_ne!(segments[0].id, segments[1].id);
        assert!(segments[0].id.starts_with("transcript-"));
        assert!(segments[1].id.starts_with("transcript-"));
    }

    #[test]
    fn test_cancellation_flag() {
        // Reset flag to known state
        RETRANSCRIPTION_CANCELLED.store(false, Ordering::SeqCst);
        RETRANSCRIPTION_IN_PROGRESS.store(false, Ordering::SeqCst);

        assert!(!is_retranscription_in_progress());

        // Test cancellation
        cancel_retranscription();
        assert!(RETRANSCRIPTION_CANCELLED.load(Ordering::SeqCst));

        // Reset for other tests
        RETRANSCRIPTION_CANCELLED.store(false, Ordering::SeqCst);
    }

    #[test]
    fn test_vad_redemption_time_constant() {
        // Batch processing uses 2000ms to bridge natural pauses in full-file VAD
        assert_eq!(VAD_REDEMPTION_TIME_MS, 2000);
    }

    #[test]
    fn test_find_audio_file_common_candidates() {
        let dir = tempfile::tempdir().unwrap();

        // No audio file → error
        assert!(find_audio_file(dir.path()).is_err());

        // Create audio.mp4 — should be found first
        std::fs::write(dir.path().join("audio.mp4"), b"fake").unwrap();
        let found = find_audio_file(dir.path()).unwrap();
        assert_eq!(found.file_name().unwrap(), "audio.mp4");
    }

    #[test]
    fn test_find_audio_file_non_mp4_extensions() {
        let dir = tempfile::tempdir().unwrap();

        // Create audio.wav (imported as .wav, not .mp4)
        std::fs::write(dir.path().join("audio.wav"), b"fake").unwrap();
        let found = find_audio_file(dir.path()).unwrap();
        assert_eq!(found.file_name().unwrap(), "audio.wav");
    }

    #[test]
    fn test_find_audio_file_fallback_scan() {
        let dir = tempfile::tempdir().unwrap();

        // Create a file with an audio extension but non-standard name
        std::fs::write(dir.path().join("my_recording.flac"), b"fake").unwrap();
        // Also add a non-audio file that should be ignored
        std::fs::write(dir.path().join("notes.txt"), b"text").unwrap();

        let found = find_audio_file(dir.path()).unwrap();
        assert_eq!(found.file_name().unwrap(), "my_recording.flac");
    }

    #[test]
    fn test_find_audio_file_priority_order() {
        let dir = tempfile::tempdir().unwrap();

        // Create both audio.m4a and audio.mp4 — mp4 should win (listed first in candidates)
        std::fs::write(dir.path().join("audio.m4a"), b"fake").unwrap();
        std::fs::write(dir.path().join("audio.mp4"), b"fake").unwrap();
        let found = find_audio_file(dir.path()).unwrap();
        assert_eq!(found.file_name().unwrap(), "audio.mp4");
    }

    #[test]
    fn test_find_audio_file_empty_folder() {
        let dir = tempfile::tempdir().unwrap();
        let result = find_audio_file(dir.path());
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("No audio file found"));
    }

    #[test]
    fn test_find_audio_file_nonexistent_folder() {
        let result = find_audio_file(Path::new("/nonexistent/path/12345"));
        assert!(result.is_err());
    }

    #[test]
    fn test_audio_extensions_constant() {
        // Verify all expected formats are covered
        assert!(AUDIO_EXTENSIONS.contains(&"mp4"));
        assert!(AUDIO_EXTENSIONS.contains(&"m4a"));
        assert!(AUDIO_EXTENSIONS.contains(&"wav"));
        assert!(AUDIO_EXTENSIONS.contains(&"mp3"));
        assert!(AUDIO_EXTENSIONS.contains(&"flac"));
        assert!(AUDIO_EXTENSIONS.contains(&"ogg"));
        assert!(AUDIO_EXTENSIONS.contains(&"aac"));
        // FFmpeg-backed formats
        assert!(AUDIO_EXTENSIONS.contains(&"mkv"));
        assert!(AUDIO_EXTENSIONS.contains(&"webm"));
        assert!(AUDIO_EXTENSIONS.contains(&"wma"));
        // Non-audio formats
        assert!(!AUDIO_EXTENSIONS.contains(&"txt"));
        assert!(!AUDIO_EXTENSIONS.contains(&"pdf"));
    }

    #[test]
    fn retranscription_metadata_replaces_stale_duration_without_losing_existing_fields() {
        let dir = tempfile::tempdir().unwrap();
        let metadata_path = dir.path().join("metadata.json");
        std::fs::write(
            &metadata_path,
            serde_json::to_string_pretty(&serde_json::json!({
                "meeting_id": "existing-meeting",
                "duration_seconds": 2523.2,
                "audio_file": "recording.m4a",
                "summary_language": "fr",
                "detected_summary_language": "en",
                "custom_field": "preserve me"
            }))
            .unwrap(),
        )
        .unwrap();

        write_retranscription_metadata(
            dir.path(),
            "ignored-for-existing-metadata",
            5046.4,
            "recording.m4a",
        )
        .unwrap();

        let metadata: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(metadata_path).unwrap()).unwrap();
        assert_eq!(metadata["duration_seconds"], 5046.4);
        assert_eq!(metadata["meeting_id"], "existing-meeting");
        assert_eq!(metadata["audio_file"], "recording.m4a");
        assert_eq!(metadata["summary_language"], "fr");
        assert_eq!(metadata["custom_field"], "preserve me");
        assert!(metadata.get("detected_summary_language").is_none());
    }
}
