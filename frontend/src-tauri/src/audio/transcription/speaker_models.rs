//! Catalog, download manager, and path resolver for local speaker-embedding models (sherpa-onnx).

use anyhow::{anyhow, bail, Context, Result};
use futures_util::StreamExt;
use once_cell::sync::Lazy;
use reqwest::header::{RANGE, USER_AGENT};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::fs::{self, OpenOptions};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

use crate::model_sources::DOWNLOAD_USER_AGENT;

pub const DEFAULT_SPEAKER_MODEL_ID: &str = "campplus-zh";

#[derive(Clone, Copy)]
pub struct SpeakerModelSpec {
    pub id: &'static str,
    pub display_name: &'static str,
    pub filename: &'static str,
    pub size_bytes: u64,
    pub size_mb: u64,
    pub bundled: bool,
    pub chinese_rating: u8,
    pub chinese_label: &'static str,
    pub load_level: &'static str,
    pub load_label: &'static str,
    pub load_requirement: &'static str,
    pub description: &'static str,
}

pub const SPEAKER_MODELS: &[SpeakerModelSpec] = &[
    SpeakerModelSpec {
        id: "campplus-zh",
        display_name: "3D-Speaker CAM++（中文内置版）",
        filename: "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx",
        size_bytes: 28_281_139,
        size_mb: 27,
        bundled: true,
        chinese_rating: 4,
        chinese_label: "优秀 · 中文会议默认",
        load_level: "minimal",
        load_label: "极低负载",
        load_requirement: "安装包内置免下载，轻薄本 CPU 实时无感",
        description: "阿里达摩院 3D-Speaker 中文声纹模型，开箱即用，与转写并行几乎无延迟。",
    },
    SpeakerModelSpec {
        id: "campplus-zh-en-advanced",
        display_name: "3D-Speaker CAM++（中英混合增强）",
        filename: "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
        size_bytes: 28_281_165,
        size_mb: 27,
        bundled: false,
        chinese_rating: 5,
        chinese_label: "极佳 · 中英混说优选",
        load_level: "minimal",
        load_label: "极低负载",
        load_requirement: "27 MB，与内置版同级轻快，CPU 实时流畅",
        description: "针对中英夹杂技术讨论与跨国团队会议强化训练，体积小巧、区分度更高。",
    },
    SpeakerModelSpec {
        id: "eres2netv2-zh",
        display_name: "3D-Speaker ERes2NetV2（中文高精旗舰）",
        filename: "3dspeaker_speech_eres2netv2_sv_zh-cn_16k-common.onnx",
        size_bytes: 71_441_527,
        size_mb: 68,
        bundled: false,
        chinese_rating: 5,
        chinese_label: "旗舰级 · 多人会议推荐",
        load_level: "low",
        load_label: "低负载",
        load_requirement: "68 MB，普通电脑 CPU 可流畅实时运行",
        description: "多尺度声纹特征融合架构，在多人轮流发言、短句与会议室混响环境下更稳定。",
    },
    SpeakerModelSpec {
        id: "eres2net-large-zh",
        display_name: "3D-Speaker ERes2Net Large（复杂会议精校）",
        filename: "3dspeaker_speech_eres2net_large_sv_zh-cn_3dspeaker_16k.onnx",
        size_bytes: 116_058_711,
        size_mb: 111,
        bundled: false,
        chinese_rating: 5,
        chinese_label: "极高 · 声线接近场景",
        load_level: "medium",
        load_label: "中等负载",
        load_requirement: "111 MB，建议 8 核以上 CPU 或用于会后精校",
        description: "更大参数容量，适合参会人数较多、音色相近的中文会议精校区分。",
    },
];

static ACTIVE_DOWNLOADS: Lazy<Mutex<HashMap<String, CancellationToken>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

pub fn find_spec(model_id: &str) -> Option<&'static SpeakerModelSpec> {
    SPEAKER_MODELS.iter().find(|spec| spec.id == model_id)
}

pub fn models_root<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{}", error))?
        .join("models")
        .join("speakers");
    std::fs::create_dir_all(&root).map_err(|error| format!("无法创建说话人模型目录：{}", error))?;
    Ok(root)
}

pub fn bundled_campplus_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .resource_dir()
        .ok()
        .map(|root| root.join("assets/campplus.onnx"))
        .filter(|path| path.is_file())
        .or_else(|| {
            // Development fallback when running directly from src-tauri
            let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets/campplus.onnx");
            dev.is_file().then_some(dev)
        })
}

pub fn downloaded_model_path(models_root: &Path, spec: &SpeakerModelSpec) -> PathBuf {
    models_root.join(spec.filename)
}

pub fn partial_model_path(models_root: &Path, spec: &SpeakerModelSpec) -> PathBuf {
    models_root.join(format!("{}.part", spec.filename))
}

pub fn is_downloaded_valid(models_root: &Path, spec: &SpeakerModelSpec) -> bool {
    downloaded_model_path(models_root, spec)
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() == spec.size_bytes)
}

/// Resolve the ONNX file path for a requested speaker model ID.
/// Falls back to bundled `campplus.onnx` if the selected downloadable model is not installed.
pub fn resolve_model_path<R: Runtime>(
    app: &AppHandle<R>,
    model_id: &str,
) -> Option<(String, PathBuf)> {
    let spec = find_spec(model_id).unwrap_or(&SPEAKER_MODELS[0]);
    if spec.bundled {
        return bundled_campplus_path(app).map(|path| (spec.id.to_string(), path));
    }
    if let Ok(root) = models_root(app) {
        if is_downloaded_valid(&root, spec) {
            return Some((spec.id.to_string(), downloaded_model_path(&root, spec)));
        }
    }
    bundled_campplus_path(app).map(|path| (DEFAULT_SPEAKER_MODEL_ID.to_string(), path))
}

pub fn resolve_exact_model_path<R: Runtime>(
    app: &AppHandle<R>,
    model_id: &str,
) -> Result<(String, PathBuf), String> {
    let spec = find_spec(model_id).ok_or_else(|| format!("未知的说话人模型：{}", model_id))?;
    if spec.bundled {
        let path = bundled_campplus_path(app)
            .ok_or_else(|| "安装包内置声纹模型 assets/campplus.onnx 缺失，请重新安装应用".to_string())?;
        return Ok((spec.id.to_string(), path));
    }
    let root = models_root(app)?;
    if is_downloaded_valid(&root, spec) {
        Ok((spec.id.to_string(), downloaded_model_path(&root, spec)))
    } else {
        Err(format!("说话人模型「{}」尚未下载完成，请先下载", spec.display_name))
    }
}

pub fn model_sources(spec: &SpeakerModelSpec) -> Vec<String> {
    vec![
        format!(
            "https://hf-mirror.com/csukuangfj/speaker-embedding-models/resolve/main/{}",
            spec.filename
        ),
        format!(
            "https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/{}",
            spec.filename
        ),
        format!(
            "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/{}",
            spec.filename
        ),
    ]
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SpeakerModelStatus {
    Available,
    NotDownloaded,
    Partial { downloaded_bytes: u64 },
    Downloading { progress: u8 },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakerModelInfo {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub size_mb: u64,
    pub size_bytes: u64,
    pub downloaded_bytes: u64,
    pub bundled: bool,
    pub chinese_rating: u8,
    pub chinese_label: String,
    pub load_level: String,
    pub load_label: String,
    pub load_requirement: String,
    pub status: SpeakerModelStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakerDownloadProgressEvent {
    pub model_id: String,
    pub progress: u8,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub speed_mbps: f64,
    pub status: String,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn speaker_list_models<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<SpeakerModelInfo>, String> {
    let root = models_root(&app)?;
    let bundled_exists = bundled_campplus_path(&app).is_some();
    let active = ACTIVE_DOWNLOADS.lock().await;

    Ok(SPEAKER_MODELS
        .iter()
        .map(|spec| {
            let (status, downloaded_bytes) = if spec.bundled {
                if bundled_exists {
                    (SpeakerModelStatus::Available, spec.size_bytes)
                } else {
                    (SpeakerModelStatus::NotDownloaded, 0)
                }
            } else if active.contains_key(spec.id) {
                let partial_len = partial_model_path(&root, spec)
                    .metadata()
                    .map(|m| m.len())
                    .unwrap_or(0);
                let progress = ((partial_len * 100) / spec.size_bytes.max(1)).min(99) as u8;
                (SpeakerModelStatus::Downloading { progress }, partial_len)
            } else if is_downloaded_valid(&root, spec) {
                (SpeakerModelStatus::Available, spec.size_bytes)
            } else {
                let partial_len = partial_model_path(&root, spec)
                    .metadata()
                    .map(|m| m.len())
                    .unwrap_or(0);
                if partial_len > 0 && partial_len < spec.size_bytes {
                    (
                        SpeakerModelStatus::Partial {
                            downloaded_bytes: partial_len,
                        },
                        partial_len,
                    )
                } else {
                    (SpeakerModelStatus::NotDownloaded, 0)
                }
            };

            SpeakerModelInfo {
                id: spec.id.to_string(),
                display_name: spec.display_name.to_string(),
                description: spec.description.to_string(),
                size_mb: spec.size_mb,
                size_bytes: spec.size_bytes,
                downloaded_bytes,
                bundled: spec.bundled,
                chinese_rating: spec.chinese_rating,
                chinese_label: spec.chinese_label.to_string(),
                load_level: spec.load_level.to_string(),
                load_label: spec.load_label.to_string(),
                load_requirement: spec.load_requirement.to_string(),
                status,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn speaker_download_model<R: Runtime>(
    app: AppHandle<R>,
    model_id: String,
) -> Result<(), String> {
    let spec = find_spec(&model_id).ok_or_else(|| format!("不支持的说话人模型：{}", model_id))?;
    if spec.bundled {
        return Ok(());
    }
    let root = models_root(&app)?;
    if is_downloaded_valid(&root, spec) {
        return Ok(());
    }

    let token = {
        let mut active = ACTIVE_DOWNLOADS.lock().await;
        if active.contains_key(spec.id) {
            return Err("该说话人模型已在下载中".into());
        }
        let token = CancellationToken::new();
        active.insert(spec.id.to_string(), token.clone());
        token
    };

    let result = download_file(&app, &root, spec, token).await;
    ACTIVE_DOWNLOADS.lock().await.remove(spec.id);

    match result {
        Ok(()) => {
            let _ = app.emit(
                "speaker-model-download-progress",
                SpeakerDownloadProgressEvent {
                    model_id: spec.id.to_string(),
                    progress: 100,
                    downloaded_mb: spec.size_bytes as f64 / 1_048_576.0,
                    total_mb: spec.size_bytes as f64 / 1_048_576.0,
                    speed_mbps: 0.0,
                    status: "completed".into(),
                    error: None,
                },
            );
            Ok(())
        }
        Err(error) => {
            let msg = error.to_string();
            let cancelled = msg.starts_with("CANCELLED:");
            let _ = app.emit(
                "speaker-model-download-progress",
                SpeakerDownloadProgressEvent {
                    model_id: spec.id.to_string(),
                    progress: 0,
                    downloaded_mb: 0.0,
                    total_mb: spec.size_bytes as f64 / 1_048_576.0,
                    speed_mbps: 0.0,
                    status: if cancelled { "cancelled" } else { "error" }.into(),
                    error: if cancelled { None } else { Some(msg.clone()) },
                },
            );
            Err(msg)
        }
    }
}

async fn download_file<R: Runtime>(
    app: &AppHandle<R>,
    root: &Path,
    spec: &'static SpeakerModelSpec,
    token: CancellationToken,
) -> Result<()> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .build()
        .context("初始化下载客户端失败")?;

    let final_path = downloaded_model_path(root, spec);
    let part_path = partial_model_path(root, spec);
    let mut last_error: Option<anyhow::Error> = None;

    for url in model_sources(spec) {
        if token.is_cancelled() {
            bail!("CANCELLED: 已取消下载，断点已保留");
        }
        let mut existing = part_path
            .metadata()
            .ok()
            .filter(|m| m.is_file() && m.len() < spec.size_bytes)
            .map(|m| m.len())
            .unwrap_or(0);

        let mut req = client.get(&url).header(USER_AGENT, DOWNLOAD_USER_AGENT);
        if existing > 0 {
            req = req.header(RANGE, format!("bytes={}-", existing));
        }

        let response = match req.send().await {
            Ok(resp) => resp,
            Err(err) => {
                last_error = Some(anyhow!("连接 {} 失败：{}", url, err));
                continue;
            }
        };

        let status = response.status();
        let append = status == reqwest::StatusCode::PARTIAL_CONTENT && existing > 0;
        if !(status.is_success() || append) {
            last_error = Some(anyhow!("下载源返回 HTTP {}（{}）", status.as_u16(), url));
            continue;
        }
        if !append {
            existing = 0;
        }

        let mut file = if append {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(&part_path)
                .await?
        } else {
            OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&part_path)
                .await?
        };

        let mut stream = response.bytes_stream();
        let mut downloaded = existing;
        let started = Instant::now();
        let mut last_emit = Instant::now() - Duration::from_secs(1);

        let transfer: Result<()> = async {
            while let Some(chunk) = tokio::select! {
                biased;
                _ = token.cancelled() => return Err(anyhow!("CANCELLED: 已取消下载，断点已保留")),
                item = stream.next() => item,
            } {
                let bytes = chunk.context("读取下载数据失败")?;
                file.write_all(&bytes).await.context("写入模型文件失败")?;
                downloaded += bytes.len() as u64;
                if last_emit.elapsed() >= Duration::from_millis(250) {
                    last_emit = Instant::now();
                    let elapsed = started.elapsed().as_secs_f64().max(0.05);
                    let speed_mbps =
                        (downloaded.saturating_sub(existing) as f64 / 1_048_576.0) / elapsed;
                    let progress = ((downloaded * 100) / spec.size_bytes.max(1)).min(99) as u8;
                    let _ = app.emit(
                        "speaker-model-download-progress",
                        SpeakerDownloadProgressEvent {
                            model_id: spec.id.to_string(),
                            progress,
                            downloaded_mb: downloaded as f64 / 1_048_576.0,
                            total_mb: spec.size_bytes as f64 / 1_048_576.0,
                            speed_mbps,
                            status: "downloading".into(),
                            error: None,
                        },
                    );
                }
            }
            file.flush().await?;
            Ok(())
        }
        .await;

        drop(file);
        match transfer {
            Ok(()) => {
                let actual = part_path.metadata().map(|m| m.len()).unwrap_or(0);
                if actual == spec.size_bytes {
                    if final_path.exists() {
                        let _ = fs::remove_file(&final_path).await;
                    }
                    fs::rename(&part_path, &final_path).await?;
                    return Ok(());
                }
                let _ = fs::remove_file(&part_path).await;
                last_error = Some(anyhow!(
                    "下载文件长度不匹配（预期 {} 字节，实际 {} 字节），已尝试切换备用源",
                    spec.size_bytes,
                    actual
                ));
            }
            Err(err) if err.to_string().starts_with("CANCELLED:") => return Err(err),
            Err(err) => {
                last_error = Some(err);
            }
        }
    }

    Err(last_error.unwrap_or_else(|| anyhow!("所有下载源均失败，请检查网络连接")))
}

#[tauri::command]
pub async fn speaker_cancel_download(model_id: String) -> Result<bool, String> {
    let active = ACTIVE_DOWNLOADS.lock().await;
    if let Some(token) = active.get(&model_id) {
        token.cancel();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn speaker_delete_model<R: Runtime>(
    app: AppHandle<R>,
    model_id: String,
) -> Result<(), String> {
    let spec = find_spec(&model_id).ok_or_else(|| format!("不支持的说话人模型：{}", model_id))?;
    if spec.bundled {
        return Err("内置默认声纹模型不可删除".into());
    }
    if ACTIVE_DOWNLOADS.lock().await.contains_key(spec.id) {
        return Err("模型正在下载，请先取消下载".into());
    }
    let root = models_root(&app)?;
    for path in [downloaded_model_path(&root, spec), partial_model_path(&root, spec)] {
        if path.exists() {
            fs::remove_file(&path)
                .await
                .map_err(|error| format!("删除说话人模型失败：{}", error))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speaker_catalog_has_bundled_default_and_domestic_first_sources() {
        let default = find_spec(DEFAULT_SPEAKER_MODEL_ID).unwrap();
        assert!(default.bundled);
        for spec in SPEAKER_MODELS {
            assert!(spec.size_bytes > 10_000_000);
            assert!(spec.size_mb > 0);
            if !spec.bundled {
                let urls = model_sources(spec);
                assert!(urls[0].starts_with("https://hf-mirror.com/"));
                assert!(urls[1].starts_with("https://huggingface.co/"));
                assert!(urls[2].starts_with("https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/"));
            }
        }
    }

    #[test]
    fn downloaded_model_validation_requires_exact_length() {
        let dir = tempfile::tempdir().unwrap();
        let spec = find_spec("campplus-zh-en-advanced").unwrap();
        assert!(!is_downloaded_valid(dir.path(), spec));
        let file = downloaded_model_path(dir.path(), spec);
        std::fs::File::create(&file)
            .unwrap()
            .set_len(spec.size_bytes)
            .unwrap();
        assert!(is_downloaded_valid(dir.path(), spec));
        std::fs::write(&file, b"truncated").unwrap();
        assert!(!is_downloaded_valid(dir.path(), spec));
    }
}
