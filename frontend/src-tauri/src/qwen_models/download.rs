//! Resumable, multi-source Qwen3-ASR model transfer.
//!
//! Each ONNX artifact is independent and verified by exact byte length. A
//! failed source keeps the bytes already written, and the next attempt resumes
//! with an HTTP `Range` request. Every artifact is downloaded in place, so an
//! interrupted download is never mistaken for a complete model.

use anyhow::{anyhow, bail, Context, Result};
use futures_util::StreamExt;
use reqwest::{header, Client, StatusCode};
use std::{
    collections::HashMap,
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::{
    fs,
    io::AsyncWriteExt,
    sync::{Mutex, RwLock},
};
use tokio_util::sync::CancellationToken;

use super::catalog::{self, Artifact, QwenModelSpec};

#[derive(Default, Clone, Copy)]
pub struct TransferProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_mbps: f64,
}

impl TransferProgress {
    pub fn percent(&self) -> u8 {
        if self.total_bytes == 0 {
            0
        } else {
            ((self.downloaded_bytes as f64 / self.total_bytes as f64) * 100.0).min(100.0) as u8
        }
    }
}

struct ActiveDownload;

static ACTIVE: tokio::sync::OnceCell<Mutex<HashMap<String, Arc<ActiveDownload>>>> =
    tokio::sync::OnceCell::const_new();
static CANCELLED: tokio::sync::OnceCell<RwLock<HashMap<String, CancellationToken>>> =
    tokio::sync::OnceCell::const_new();

async fn active() -> &'static Mutex<HashMap<String, Arc<ActiveDownload>>> {
    ACTIVE
        .get_or_init(|| async { Mutex::new(HashMap::new()) })
        .await
}

async fn cancelled() -> &'static RwLock<HashMap<String, CancellationToken>> {
    CANCELLED
        .get_or_init(|| async { RwLock::new(HashMap::new()) })
        .await
}

pub async fn active_downloads() -> HashMap<String, u8> {
    let active = active().await.lock().await;
    active.keys().map(|name| (name.clone(), 0)).collect()
}

pub async fn cancel(model_name: &str) -> bool {
    let token = cancelled().await.read().await.get(model_name).cloned();
    if let Some(token) = token {
        token.cancel();
        true
    } else {
        false
    }
}

async fn is_cancelled(model_name: &str) -> bool {
    cancelled()
        .await
        .read()
        .await
        .get(model_name)
        .is_some_and(CancellationToken::is_cancelled)
}

fn emit_progress<R: Runtime>(
    app: &AppHandle<R>,
    model: &str,
    progress: TransferProgress,
    status: &str,
    error: Option<String>,
) {
    let _ = app.emit(
        "qwen-asr-download-progress",
        serde_json::json!({
            "model": model,
            "progress": progress.percent(),
            "downloaded_bytes": progress.downloaded_bytes,
            "total_bytes": progress.total_bytes,
            "downloaded_mb": progress.downloaded_bytes as f64 / 1048576.0,
            "total_mb": progress.total_bytes as f64 / 1048576.0,
            "speed_mbps": progress.speed_mbps,
            "status": status,
            "error": error,
        }),
    );
}

async fn wait_for_cancel<R: Runtime>(
    app: &AppHandle<R>,
    model_name: &str,
    token: &CancellationToken,
    progress: TransferProgress,
) {
    token.cancelled().await;
    emit_progress(app, model_name, progress, "cancelled", None);
}

pub async fn download_model<R: Runtime>(
    app: AppHandle<R>,
    models_root: &Path,
    spec: &'static QwenModelSpec,
) -> Result<()> {
    {
        let mut active = active().await.lock().await;
        if active.contains_key(spec.id) {
            bail!("模型正在下载中");
        }
        let token = CancellationToken::new();
        cancelled()
            .await
            .write()
            .await
            .insert(spec.id.to_string(), token.clone());
        active.insert(spec.id.to_string(), Arc::new(ActiveDownload));
    }

    let result = download_all(&app, models_root, spec).await;
    let was_cancelled = is_cancelled(spec.id).await;
    active().await.lock().await.remove(spec.id);
    cancelled().await.write().await.remove(spec.id);
    let final_result = match &result {
        Ok(()) => {
            emit_progress(
                &app,
                spec.id,
                TransferProgress {
                    downloaded_bytes: catalog::total_bytes(spec),
                    total_bytes: catalog::total_bytes(spec),
                    speed_mbps: 0.0,
                },
                "completed",
                None,
            );
            Ok(())
        }
        Err(error) => {
            let progress = current_progress(models_root, spec);
            if was_cancelled {
                emit_progress(&app, spec.id, progress, "cancelled", None);
                Err(anyhow!("CANCELLED: 已取消下载，进度已保留"))
            } else {
                emit_progress(&app, spec.id, progress, "error", Some(error.to_string()));
                Err(anyhow!(error.to_string()))
            }
        }
    };

    final_result
}

fn current_progress(models_root: &Path, spec: &QwenModelSpec) -> TransferProgress {
    let downloaded_bytes = catalog::downloaded_bytes(models_root, spec);
    TransferProgress {
        downloaded_bytes,
        total_bytes: catalog::total_bytes(spec),
        speed_mbps: 0.0,
    }
}

async fn download_all<R: Runtime>(
    app: &AppHandle<R>,
    models_root: &Path,
    spec: &'static QwenModelSpec,
) -> Result<()> {
    if catalog::is_installed(models_root, spec) {
        return Ok(());
    }

    let model_dir = catalog::model_directory(models_root, spec);
    fs::create_dir_all(&model_dir).await?;
    // Reuse the original BF16 checkpoint and tokenizer already installed for
    // the previous local GPU service. Only read/link/copy the originals.
    if spec.gpu_size.is_some() {
        let legacy_root = app
            .path()
            .resource_dir()
            .ok()
            .and_then(|root| std::fs::read(root.join("chinese-service.json")).ok())
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
            .and_then(|value| {
                value["serviceDirectory"]
                    .as_str()
                    .map(std::path::PathBuf::from)
            })
            .map(|root| {
                root.join("models")
                    .join(spec.repo.rsplit('/').next().unwrap_or(""))
            });
        let cpu_spec = catalog::find_spec(if spec.gpu_size == Some("1.7b") {
            "qwen3-asr:1.7b"
        } else {
            "qwen3-asr:0.6b"
        });
        for artifact in spec.artifacts {
            let destination = model_dir.join(artifact.relative_path);
            if destination
                .metadata()
                .is_ok_and(|m| m.len() == artifact.bytes)
            {
                continue;
            }
            let original_name = artifact
                .relative_path
                .strip_prefix("tokenizer/")
                .unwrap_or(artifact.relative_path);
            let candidates = [
                legacy_root.as_ref().map(|root| root.join(original_name)),
                cpu_spec.map(|spec| {
                    catalog::model_directory(models_root, spec).join(artifact.relative_path)
                }),
            ];
            for source in candidates.into_iter().flatten() {
                if source
                    .metadata()
                    .is_ok_and(|m| m.is_file() && m.len() == artifact.bytes)
                {
                    if let Some(parent) = destination.parent() {
                        fs::create_dir_all(parent).await?;
                    }
                    if !destination.exists() && fs::hard_link(&source, &destination).await.is_ok() {
                        break;
                    }
                    fs::copy(&source, &destination).await?;
                    break;
                }
            }
        }
    }
    let client = Client::builder()
        .user_agent(crate::model_sources::DOWNLOAD_USER_AGENT)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(3600))
        .build()
        .context("无法创建下载客户端")?;

    let total_bytes = catalog::total_bytes(spec);
    let mut completed_bytes = 0u64;

    for artifact in spec.artifacts {
        if is_cancelled(spec.id).await {
            bail!("CANCELLED: 已取消下载，进度已保留");
        }

        let destination = model_dir.join(artifact.relative_path);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).await?;
        }
        if destination
            .metadata()
            .is_ok_and(|metadata| metadata.is_file() && metadata.len() == artifact.bytes)
        {
            completed_bytes += artifact.bytes;
            continue;
        }

        download_artifact(
            app,
            &client,
            spec,
            artifact,
            &destination,
            completed_bytes,
            total_bytes,
        )
        .await?;
        completed_bytes += artifact.bytes;
        let progress = TransferProgress {
            downloaded_bytes: completed_bytes,
            total_bytes,
            speed_mbps: 0.0,
        };
        emit_progress(app, spec.id, progress, "downloading", None);
    }

    if let Some(size) = spec.gpu_size {
        let token = cancelled()
            .await
            .read()
            .await
            .get(spec.id)
            .cloned()
            .ok_or_else(|| anyhow!("下载已结束"))?;
        crate::qwen_engine::gpu::prepare(size, &model_dir, token, |done, total| {
            emit_progress(
                app,
                spec.id,
                TransferProgress {
                    downloaded_bytes: done,
                    total_bytes: total,
                    speed_mbps: 0.0,
                },
                "preparing",
                None,
            );
        })
        .await?;
    }
    if catalog::is_installed(models_root, spec) {
        Ok(())
    } else {
        bail!("模型文件校验失败，请删除后重新下载")
    }
}

async fn download_artifact<R: Runtime>(
    app: &AppHandle<R>,
    client: &Client,
    spec: &'static QwenModelSpec,
    artifact: &Artifact,
    destination: &Path,
    completed_bytes: u64,
    total_bytes: u64,
) -> Result<()> {
    let sources = catalog::artifact_sources(spec, artifact);
    let mut last_error = anyhow!("模型文件下载失败");

    for attempt in 0..6usize {
        if is_cancelled(spec.id).await {
            bail!("CANCELLED: 已取消下载，进度已保留");
        }
        let source = &sources[attempt % sources.len()];
        match transfer(
            app,
            client,
            spec,
            artifact,
            source,
            destination,
            completed_bytes,
            total_bytes,
        )
        .await
        {
            Ok(()) => return Ok(()),
            Err(error) => {
                if is_cancelled(spec.id).await {
                    let _ = error;
                    bail!("CANCELLED: 已取消下载，进度已保留");
                }
                log::warn!(
                    "Qwen model {} artifact {} attempt {}/6 failed from {}: {}",
                    spec.id,
                    artifact.relative_path,
                    attempt + 1,
                    source,
                    error
                );
                last_error = error;
            }
        }
        if attempt + 1 < 6 {
            tokio::time::sleep(Duration::from_millis(800 * (attempt as u64 + 1).min(3))).await;
        }
    }

    Err(last_error.context("多次尝试后仍未下载完成；已保留断点，重试可继续"))
}

async fn transfer<R: Runtime>(
    app: &AppHandle<R>,
    client: &Client,
    spec: &'static QwenModelSpec,
    artifact: &Artifact,
    source: &str,
    destination: &Path,
    completed_bytes: u64,
    total_bytes: u64,
) -> Result<()> {
    let mut offset = match fs::metadata(destination).await {
        Ok(metadata) => metadata.len(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
        Err(error) => return Err(error.into()),
    };
    if offset > artifact.bytes {
        fs::remove_file(destination).await.ok();
        offset = 0;
    }

    let mut request = client
        .get(source)
        .header(header::ACCEPT_ENCODING, "identity");
    if offset > 0 {
        request = request.header(header::RANGE, format!("bytes={offset}-"));
    }

    let token = cancelled()
        .await
        .read()
        .await
        .get(spec.id)
        .cloned()
        .ok_or_else(|| anyhow!("下载已结束"))?;
    if token.is_cancelled() {
        bail!("CANCELLED: 已取消下载，进度已保留");
    }

    let response = tokio::select! {
        biased;
        _ = wait_for_cancel(app, spec.id, &token, TransferProgress {
            downloaded_bytes: completed_bytes + offset,
            total_bytes,
            speed_mbps: 0.0,
        }) => bail!("CANCELLED: 已取消下载，进度已保留"),
        response = request.send() => response.context("无法连接模型下载源")?,
    };

    let status = response.status();
    let total = if status == StatusCode::PARTIAL_CONTENT {
        let value = response
            .headers()
            .get(header::CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| anyhow!("下载源缺少 Content-Range"))?;
        let (start, total) = parse_content_range(value)?;
        if start != offset {
            bail!("下载源断点位置不符：请求 {}，实际 {}", offset, start);
        }
        total
    } else if status == StatusCode::OK {
        offset = 0;
        total_from_response(&response, artifact.bytes)?
    } else {
        bail!("下载源返回 HTTP {}", status);
    };

    if total != artifact.bytes {
        bail!(
            "下载源文件大小不符：{} 字节，应为 {} 字节",
            total,
            artifact.bytes
        );
    }

    let mut file = if offset > 0 {
        fs::OpenOptions::new()
            .append(true)
            .open(destination)
            .await?
    } else {
        fs::File::create(destination).await?
    };

    let mut downloaded = offset;
    let mut last_emit = Instant::now();
    let started = Instant::now();
    let mut emitted_bytes = offset;
    let mut stream = response.bytes_stream();
    let mut last_progress = TransferProgress {
        downloaded_bytes: completed_bytes + downloaded,
        total_bytes,
        speed_mbps: 0.0,
    };
    emit_progress(app, spec.id, last_progress, "downloading", None);

    loop {
        let next = tokio::select! {
            biased;
            _ = wait_for_cancel(app, spec.id, &token, last_progress) => {
                file.flush().await.ok();
                bail!("CANCELLED: 已取消下载，进度已保留")
            }
            next = tokio::time::timeout(Duration::from_secs(60), stream.next()) => next,
        };

        let next = match next {
            Err(_) => {
                file.flush().await.ok();
                bail!("下载连接停顿，已保留断点");
            }
            Ok(None) => break,
            Ok(Some(chunk)) => chunk.context("模型下载连接中断")?,
        };

        if downloaded + next.len() as u64 > artifact.bytes {
            file.flush().await.ok();
            bail!("下载源返回了超出预期的数据");
        }
        file.write_all(&next).await?;
        downloaded += next.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(500) {
            let speed = (downloaded - emitted_bytes) as f64
                / 1048576.0
                / last_emit.elapsed().as_secs_f64().max(0.001);
            last_progress = TransferProgress {
                downloaded_bytes: completed_bytes + downloaded,
                total_bytes,
                speed_mbps: speed,
            };
            emit_progress(app, spec.id, last_progress, "downloading", None);
            last_emit = Instant::now();
            emitted_bytes = downloaded;
        }
    }

    file.flush().await?;
    if downloaded != artifact.bytes {
        bail!(
            "文件提前结束：已保存 {} / {} 字节，重试会从断点继续",
            downloaded,
            artifact.bytes
        );
    }

    let speed = if started.elapsed().as_secs_f64() > 0.0 {
        downloaded as f64 / 1048576.0 / started.elapsed().as_secs_f64()
    } else {
        0.0
    };
    emit_progress(
        app,
        spec.id,
        TransferProgress {
            downloaded_bytes: completed_bytes + downloaded,
            total_bytes,
            speed_mbps: speed,
        },
        "downloading",
        None,
    );
    Ok(())
}

fn parse_content_range(value: &str) -> Result<(u64, u64)> {
    let value = value
        .strip_prefix("bytes ")
        .ok_or_else(|| anyhow!("Content-Range 必须使用 bytes 单位"))?;
    let (range, total) = value
        .split_once('/')
        .ok_or_else(|| anyhow!("Content-Range 格式无效"))?;
    let (start, end) = range
        .split_once('-')
        .ok_or_else(|| anyhow!("Content-Range 区间无效"))?;
    let start: u64 = start.parse()?;
    let end: u64 = end.parse()?;
    let total: u64 = total.parse()?;
    if start > end || end >= total {
        bail!("Content-Range 区间超出总长度");
    }
    Ok((start, total))
}

fn total_from_response(response: &reqwest::Response, expected: u64) -> Result<u64> {
    response
        .content_length()
        .or(Some(expected))
        .ok_or_else(|| anyhow!("下载源未提供文件长度"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_range_is_validated() {
        assert_eq!(parse_content_range("bytes 10-19/100").unwrap(), (10, 100));
        assert!(parse_content_range("bytes 20-10/100").is_err());
        assert!(parse_content_range("bytes 10-100/100").is_err());
        assert!(parse_content_range("10-19/100").is_err());
    }

    #[test]
    fn progress_percent_is_bounded() {
        assert_eq!(
            TransferProgress {
                downloaded_bytes: 0,
                total_bytes: 0,
                speed_mbps: 0.0
            }
            .percent(),
            0
        );
        assert_eq!(
            TransferProgress {
                downloaded_bytes: 50,
                total_bytes: 100,
                speed_mbps: 0.0
            }
            .percent(),
            50
        );
        assert_eq!(
            TransferProgress {
                downloaded_bytes: 200,
                total_bytes: 100,
                speed_mbps: 0.0
            }
            .percent(),
            100
        );
    }
}
