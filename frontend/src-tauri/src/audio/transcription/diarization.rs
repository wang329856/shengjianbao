//! Whole-recording native Rust speaker diarization via sherpa-onnx (3D-Speaker CAM++ / ERes2Net).
//! Updates speaker labels across existing transcript segments using global voiceprint clustering
//! without requiring any external Python service and without overwriting user-edited text.

use super::meeting_api::load_config;
use super::{speaker_models, speaker_names};
use std::collections::HashMap;
use crate::state::AppState;
use sherpa_onnx::{SpeakerEmbeddingExtractor, SpeakerEmbeddingExtractorConfig};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, Runtime};

static DIARIZING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
struct Guard;
impl Drop for Guard {
    fn drop(&mut self) {
        DIARIZING.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn diarize_meeting<R: Runtime>(
    app: AppHandle<R>,
    meeting_id: String,
    options: Option<Refinement>,
) -> Result<usize, String> {
    let _meeting_job = crate::audio::common::try_acquire_meeting_job()?;
    if crate::audio::recording_commands::is_recording().await {
        return Err("请等待录音、导入或重新转写结束后，再区分说话人".into());
    }
    if DIARIZING
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::SeqCst,
            std::sync::atomic::Ordering::SeqCst,
        )
        .is_err()
    {
        return Err("已有说话人识别任务正在运行".into());
    }
    let _guard = Guard;
    diarize_inner(app, meeting_id, options).await
}

fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return -1.0;
    }
    let mut dot = 0.0f32;
    let mut na = 0.0f32;
    let mut nb = 0.0f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom <= 1e-12 || !denom.is_finite() {
        return -1.0;
    }
    (dot / denom).clamp(-1.0, 1.0)
}

fn normalize_embedding(mut emb: Vec<f32>) -> Option<Vec<f32>> {
    if emb.is_empty() || !emb.iter().all(|v| v.is_finite()) {
        return None;
    }
    let norm = emb.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm <= 1e-12 {
        return None;
    }
    for v in &mut emb {
        *v /= norm;
    }
    Some(emb)
}

/// Average-linkage agglomerative clustering on L2-normalized speaker embeddings.
/// Returns 1-based speaker cluster indices ordered by first appearance in the meeting.
pub(crate) fn cluster_embeddings(
    embeddings: &[Option<Vec<f32>>],
    max_speakers: Option<usize>,
    similarity_threshold: f32,
) -> Vec<Option<usize>> {
    let valid_indices: Vec<usize> = embeddings
        .iter()
        .enumerate()
        .filter_map(|(idx, emb)| emb.as_ref().map(|_| idx))
        .collect();

    if valid_indices.is_empty() {
        return vec![None; embeddings.len()];
    }

    // Start with one cluster per valid segment.
    let mut clusters: Vec<Vec<usize>> = valid_indices.iter().map(|&idx| vec![idx]).collect();
    let target_cap = max_speakers.map(|n| n.max(1));

    loop {
        if clusters.len() <= 1 {
            break;
        }
        let mut best_pair = (0usize, 1usize);
        let mut best_sim = f32::NEG_INFINITY;

        for i in 0..clusters.len() {
            for j in (i + 1)..clusters.len() {
                let mut sum = 0.0f32;
                let mut count = 0usize;
                for &a in &clusters[i] {
                    if let Some(ea) = embeddings[a].as_ref() {
                        for &b in &clusters[j] {
                            if let Some(eb) = embeddings[b].as_ref() {
                                sum += cosine_similarity(ea, eb);
                                count += 1;
                            }
                        }
                    }
                }
                if count > 0 {
                    let avg = sum / count as f32;
                    if avg > best_sim {
                        best_sim = avg;
                        best_pair = (i, j);
                    }
                }
            }
        }

        let must_merge_for_cap = target_cap.is_some_and(|cap| clusters.len() > cap);
        if !must_merge_for_cap && best_sim < similarity_threshold {
            break;
        }

        let (i, j) = best_pair;
        let merged = clusters.remove(j);
        clusters[i].extend(merged);
    }

    // Order clusters deterministically by earliest segment appearance.
    for cluster in &mut clusters {
        cluster.sort_unstable();
    }
    clusters.sort_by_key(|c| c[0]);

    let mut result = vec![None; embeddings.len()];
    for (cluster_idx, members) in clusters.into_iter().enumerate() {
        for seg_idx in members {
            result[seg_idx] = Some(cluster_idx + 1);
        }
    }
    result
}

fn extract_segment_audio(audio_16k: &[f32], start_sec: f64, end_sec: f64) -> Option<Vec<f32>> {
    if !start_sec.is_finite() || !end_sec.is_finite() || end_sec <= start_sec {
        return None;
    }
    let start = (start_sec.max(0.0) * 16_000.0).round() as usize;
    let end = ((end_sec.max(0.0) * 16_000.0).round() as usize).min(audio_16k.len());
    if end <= start {
        return None;
    }
    let len = end - start;
    // Need at least 0.4s of audio for a reliable voiceprint
    if len < 6_400 {
        return None;
    }
    // Use centered window up to 6 seconds to avoid edge noise
    let window = len.min(16_000 * 6);
    let offset = start + (len - window) / 2;
    Some(audio_16k[offset..offset + window].to_vec())
}

#[derive(serde::Deserialize)]
pub struct Refinement {
    model: String,
    count: Option<u32>,
}

async fn diarize_inner<R: Runtime>(app: AppHandle<R>, meeting_id: String, options: Option<Refinement>) -> Result<usize, String> {
    let mut config = load_config(&app)?;
    if let Some(options) = options {
        if options.count.is_some_and(|count| !(1..=50).contains(&count)) { return Err("人数应为 1–50 或留空".into()); }
        config.num_speakers = options.count.map(|count| count as _);
        if !options.model.is_empty() { config.speaker_model = options.model; }
    }
    let (model_id, model_path) =
        speaker_models::resolve_model_path(&app, &config.speaker_model).ok_or_else(|| {
            "未找到可用的本机说话人模型（assets/campplus.onnx），请检查安装包或重新下载模型"
                .to_string()
        })?;

    let state = app.state::<AppState>();
    let pool = state.db_manager.pool();

    let folder: Option<String> = sqlx::query_scalar("SELECT folder_path FROM meetings WHERE id = ?")
        .bind(&meeting_id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    let folder = PathBuf::from(folder.ok_or("本次会议未保存录音，无法识别说话人")?);
    let audio_path = crate::audio::retranscription::find_audio_file(&folder)
        .map_err(|e| format!("未找到会议录音文件：{}", e))?;

    let transcripts: Vec<crate::database::models::Transcript> = sqlx::query_as(
        "SELECT * FROM transcripts WHERE meeting_id = ? ORDER BY segment_order, id",
    )
    .bind(&meeting_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    if transcripts.is_empty() {
        return Err("当前会议尚无转写内容，无法分配说话人".into());
    }

    let _ = app.emit(
        "diarization-progress",
        serde_json::json!({
            "meeting_id": meeting_id,
            "message": format!("正在使用本机声纹模型（{}）对全场发言进行全局聚类…", model_id)
        }),
    );

    let spans: Vec<(Option<f64>, Option<f64>)> = transcripts
        .iter()
        .map(|t| (t.audio_start_time, t.audio_end_time))
        .collect();
    let num_speakers = config.num_speakers.map(|n| n as usize);

    let assignments = tokio::task::spawn_blocking(move || -> Result<Vec<Option<usize>>, String> {
        let decoded = crate::audio::decoder::decode_audio_file(&audio_path)
            .map_err(|e| format!("解码会议录音失败：{}", e))?;
        let audio = decoded.to_whisper_format();
        if audio.is_empty() {
            return Err("会议录音为空，无法识别说话人".into());
        }
        if audio.len() > 16_000 * 60 * 180 {
            return Err("单次说话人全局聚类最多支持 3 小时录音".into());
        }

        let extractor = SpeakerEmbeddingExtractor::create(&SpeakerEmbeddingExtractorConfig {
            model: Some(
                model_path
                    .to_str()
                    .ok_or("说话人模型路径包含无效字符")?
                    .to_owned(),
            ),
            num_threads: 4,
            ..Default::default()
        })
        .ok_or_else(|| "加载本机说话人声纹模型失败，请检查模型文件与运行库".to_string())?;

        let mut embeddings: Vec<Option<Vec<f32>>> = Vec::with_capacity(spans.len());
        for (start_opt, end_opt) in spans {
            let emb = match (start_opt, end_opt) {
                (Some(start), Some(end)) => {
                    extract_segment_audio(&audio, start, end).and_then(|slice| {
                        let stream = extractor.create_stream()?;
                        stream.accept_waveform(16_000, &slice);
                        stream.input_finished();
                        if !extractor.is_ready(&stream) {
                            return None;
                        }
                        extractor.compute(&stream).and_then(normalize_embedding)
                    })
                }
                _ => None,
            };
            embeddings.push(emb);
        }

        Ok(cluster_embeddings(&embeddings, num_speakers, 0.48))
    })
    .await
    .map_err(|e| e.to_string())??;

    let labeled_count = assignments.iter().filter(|a| a.is_some()).count();
    if labeled_count == 0 {
        return Err("未能从当前录音段落中提取到有效声纹（可能片段过短或缺少时间戳），原记录已保留".into());
    }

    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let overrides: Vec<String> = sqlx::query_scalar("SELECT t.id FROM transcripts t JOIN manual_speaker_assignments m ON m.transcript_id=t.id WHERE t.meeting_id=?")
        .bind(&meeting_id).fetch_all(&mut *tx).await.map_err(|e| e.to_string())?;
    let overrides: std::collections::HashSet<_> = overrides.into_iter().collect();
    let old: Vec<_> = transcripts.iter().map(|row| row.speaker.as_deref()).collect();
    let manual: Vec<_> = transcripts.iter().map(|row| overrides.contains(&row.id)).collect();
    let next = match_named_speakers(&old, &assignments, &manual);
    let existing: Vec<String> = sqlx::query_scalar("SELECT name FROM meeting_speakers WHERE meeting_id=?")
        .bind(&meeting_id).fetch_all(&mut *tx).await.map_err(|e| e.to_string())?;
    let mut known: std::collections::HashSet<_> = existing.into_iter().collect();
    let mut changed = false;
    for (row, label) in transcripts.iter().zip(next) {
        let Some(label) = label else { continue };
        if row.speaker.as_ref() == Some(&label) { continue; }
        if !changed {
            sqlx::query("DELETE FROM diarization_undo WHERE meeting_id = ?")
                .bind(&meeting_id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            sqlx::query("DELETE FROM diarization_added_speakers WHERE meeting_id=?")
                .bind(&meeting_id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
            changed = true;
        }
        sqlx::query("INSERT INTO diarization_undo VALUES (?, ?, ?, ?)")
            .bind(&meeting_id).bind(&row.id).bind(&row.speaker).bind(&label)
            .execute(&mut *tx).await.map_err(|e| e.to_string())?;
        sqlx::query("UPDATE transcripts SET speaker = ? WHERE id = ? AND meeting_id = ?")
            .bind(&label).bind(&row.id).bind(&meeting_id)
            .execute(&mut *tx).await.map_err(|e| e.to_string())?;
        if known.insert(label.clone()) {
            sqlx::query("INSERT INTO diarization_added_speakers VALUES (?,?)")
                .bind(&meeting_id).bind(label).execute(&mut *tx).await.map_err(|e| e.to_string())?;
        }
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    if changed {
        notify_labels(&app, pool, &meeting_id).await;
    }
    Ok(labeled_count)
}

pub(crate) fn named(name: &str) -> bool {
        !name.trim().is_empty() && !["说话人", "Speaker", "speaker"].iter().any(|prefix|
                name.strip_prefix(*prefix).is_some_and(|suffix| suffix.trim_matches([' ', '_', '-']).parse::<usize>().is_ok()))
}

fn match_named_speakers(old: &[Option<&str>], clusters: &[Option<usize>], manual: &[bool]) -> Vec<Option<String>> {
    let mut votes: HashMap<usize, HashMap<&str, usize>> = HashMap::new();
    let mut reserved = std::collections::HashSet::new();
    let stride = clusters.iter().flatten().copied().max().unwrap_or(1).max(1);
    for ((label, cluster), &locked) in old.iter().zip(clusters).zip(manual) {
        if let Some(name) = label.filter(|_| locked) { reserved.insert(name); }
        if let (Some(name), Some(cluster)) = (label, cluster) {
            if locked || named(name) { *votes.entry(*cluster).or_default().entry(*name).or_default() += 1; }
        }
    }
    old.iter().zip(clusters).zip(manual).map(|((label, cluster), &locked)| {
        if locked { return label.map(str::to_owned); }
        if let Some(name) = label.filter(|name| named(name)) { return Some(name.to_owned()); }
        let Some(cluster) = cluster else { return label.map(str::to_owned); };
        if let Some(counts) = votes.get(cluster) {
            let total: usize = counts.values().sum();
            if let Some((name, _)) = counts.iter().find(|(_, count)| **count * 3 >= total * 2) {
                return Some((*name).to_owned());
            }
        }
        let mut index = *cluster;
        let mut generated = format!("说话人 {index}");
        while reserved.contains(generated.as_str()) {
            index += stride;
            generated = format!("说话人 {index}");
        }
        Some(generated)
    }).collect()
}

async fn notify_labels<R: Runtime>(app: &AppHandle<R>, pool: &sqlx::SqlitePool, meeting: &str) {
    if let Err(error) = speaker_names::sync_export(pool, meeting).await {
        log::warn!("同步说话人导出失败：{error}");
    }
    let _ = app.emit("meeting-speakers-updated", serde_json::json!({"meeting_id":meeting,"preserve_summary":true}));
}

#[tauri::command]
pub async fn has_diarization_undo(state: tauri::State<'_, AppState>, meeting_id: String) -> Result<bool, String> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM diarization_undo u JOIN transcripts t ON t.id=u.transcript_id WHERE u.meeting_id=? AND t.speaker=u.assigned_speaker AND NOT EXISTS (SELECT 1 FROM manual_speaker_assignments m WHERE m.transcript_id=t.id))")
        .bind(meeting_id).fetch_one(state.db_manager.pool()).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn undo_diarization<R: Runtime>(app: AppHandle<R>, state: tauri::State<'_, AppState>, meeting_id: String) -> Result<u64, String> {
    let _job = crate::audio::common::try_acquire_meeting_job()?;
    let pool = state.db_manager.pool();
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let count = sqlx::query("UPDATE transcripts AS t SET speaker=u.previous_speaker FROM diarization_undo AS u WHERE u.meeting_id=? AND t.meeting_id=u.meeting_id AND t.id=u.transcript_id AND t.speaker=u.assigned_speaker AND NOT EXISTS (SELECT 1 FROM manual_speaker_assignments m WHERE m.transcript_id=t.id)")
        .bind(&meeting_id).execute(&mut *tx).await.map_err(|e| e.to_string())?.rows_affected();
    sqlx::query("DELETE FROM diarization_undo WHERE meeting_id=?")
        .bind(&meeting_id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM meeting_speakers WHERE meeting_id=? AND name IN (SELECT name FROM diarization_added_speakers WHERE meeting_id=?) AND NOT EXISTS (SELECT 1 FROM transcripts t WHERE t.meeting_id=meeting_speakers.meeting_id AND t.speaker=meeting_speakers.name)")
        .bind(&meeting_id).bind(&meeting_id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    sqlx::query("DELETE FROM diarization_added_speakers WHERE meeting_id=?")
        .bind(&meeting_id).execute(&mut *tx).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    if count > 0 { notify_labels(&app, pool, &meeting_id).await; }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refinement_uses_named_anchors_and_preserves_ambiguity_and_manual_clear() {
        let names = [Some("李老师"), Some("说话人 2"), Some("赵工"), Some("王工"), None, None];
        let groups = [Some(2), Some(2), Some(1), Some(1), Some(1), Some(2)];
        let result = match_named_speakers(&names, &groups, &[false, false, false, false, false, true]);
        assert_eq!(result.iter().map(Option::as_deref).collect::<Vec<_>>(),
            vec![Some("李老师"),Some("李老师"),Some("赵工"),Some("王工"),Some("说话人 1"),None]);
    }

    #[test]
    fn cluster_embeddings_separates_orthogonal_voices_and_respects_speaker_cap() {
        let v1a = Some(vec![1.0, 0.0, 0.0]);
        let v2a = Some(vec![0.0, 1.0, 0.0]);
        let v1b = Some(vec![0.98, 0.19, 0.0]);
        let v3a = Some(vec![0.0, 0.1, 0.99]);

        let auto = cluster_embeddings(&[v1a.clone(), v2a.clone(), None, v1b.clone(), v3a.clone()], None, 0.48);
        assert_eq!(auto, vec![Some(1), Some(2), None, Some(1), Some(3)]);

        let capped = cluster_embeddings(&[v1a, v2a, None, v1b, v3a], Some(2), 0.48);
        let distinct: std::collections::HashSet<usize> = capped.iter().filter_map(|&v| v).collect();
        assert_eq!(distinct.len(), 2);
        assert_eq!(capped[0], capped[3]);
        assert_eq!(capped[2], None);
    }
}
