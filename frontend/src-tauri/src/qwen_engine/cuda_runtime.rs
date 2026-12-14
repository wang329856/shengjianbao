//! Unified on-demand NVIDIA CUDA 12 runtime manager (shared by Qwen3-ASR GPU and llama-helper CUDA).
//! Downloads verified official PyPI CUDA 12.9 + ONNX Runtime GPU 1.23.2 + cuDNN 9 wheels from
//! domestic mirrors (Tsinghua / Aliyun) with PyPI fallback, verifies SHA-256, and extracts DLLs
//! into `<app_data_dir>/runtime/cuda12/`.

use anyhow::{anyhow, bail, Context, Result};
use futures_util::StreamExt;
use once_cell::sync::{Lazy, OnceCell};
use reqwest::header::{RANGE, USER_AGENT};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::fs::{self, OpenOptions};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

use crate::model_sources::DOWNLOAD_USER_AGENT;

pub const RUNTIME_SUBDIR: &str = "runtime/cuda12";
pub const REQUIRED_DLLS: &[&str] = &[
    "cudart64_12.dll",
    "cublas64_12.dll",
    "cublasLt64_12.dll",
    "onnxruntime.dll",
    "onnxruntime_providers_cuda.dll",
    "cudnn64_9.dll",
];

#[derive(Clone, Copy)]
pub struct WheelSpec {
    pub id: &'static str,
    pub display_name: &'static str,
    pub filename: &'static str,
    pub package_path: &'static str,
    pub sha256: &'static str,
    pub approx_mb: u64,
}

pub const CUDA12_WHEELS: &[WheelSpec] = &[
    WheelSpec {
        id: "cuda-runtime",
        display_name: "CUDA 12.9 核心运行库",
        filename: "nvidia_cuda_runtime_cu12-12.9.79-py3-none-win_amd64.whl",
        package_path: "packages/59/df/e7c3a360be4f7b93cee39271b792669baeb3846c58a4df6dfcf187a7ffab/nvidia_cuda_runtime_cu12-12.9.79-py3-none-win_amd64.whl",
        sha256: "8e018af8fa02363876860388bd10ccb89eb9ab8fb0aa749aaf58430a9f7c4891",
        approx_mb: 4,
    },
    WheelSpec {
        id: "cublas",
        display_name: "NVIDIA cuBLAS 12 矩阵加速库",
        filename: "nvidia_cublas_cu12-12.9.2.10-py3-none-win_amd64.whl",
        package_path: "packages/20/e2/fc9a0e985249d873150276d5afb02e39a66817fedbf1a385724393e505ed/nvidia_cublas_cu12-12.9.2.10-py3-none-win_amd64.whl",
        sha256: "623f43027d40d44ceadf0043f002bd25cf353e8f13ce90b9a87057019f560661",
        approx_mb: 528,
    },
    WheelSpec {
        id: "onnxruntime-gpu",
        display_name: "ONNX Runtime GPU 1.23 (CUDA 12)",
        filename: "onnxruntime_gpu-1.23.2-cp312-cp312-win_amd64.whl",
        package_path: "packages/87/da/2685c79e5ea587beddebe083601fead0bdf3620bc2f92d18756e7de8a636/onnxruntime_gpu-1.23.2-cp312-cp312-win_amd64.whl",
        sha256: "fe925a84b00e291e0ad3fac29bfd8f8e06112abc760cdc82cb711b4f3935bd95",
        approx_mb: 233,
    },
    WheelSpec {
        id: "cudnn",
        display_name: "NVIDIA cuDNN 9 (CUDA 12)",
        filename: "nvidia_cudnn_cu12-9.10.2.21-py3-none-win_amd64.whl",
        package_path: "packages/3d/90/0bd6e586701b3a890fd38aa71c387dab4883d619d6e5ad912ccbd05bfd67/nvidia_cudnn_cu12-9.10.2.21-py3-none-win_amd64.whl",
        sha256: "c6288de7d63e6cf62988f0923f96dc339cea362decb1bf5b3141883392a7d65e",
        approx_mb: 661,
    },
];

pub const TOTAL_DOWNLOAD_MB: u64 = 1426;

static APP_DATA_DIR: OnceCell<PathBuf> = OnceCell::new();
static ACTIVE_DOWNLOAD: Lazy<Mutex<Option<CancellationToken>>> = Lazy::new(|| Mutex::new(None));

pub fn register_app_data_dir(dir: PathBuf) {
    let _ = APP_DATA_DIR.set(dir);
}

pub fn app_data_dir() -> Option<PathBuf> {
    if let Some(dir) = APP_DATA_DIR.get() {
        return Some(dir.clone());
    }
    dirs::data_dir().map(|d| d.join("com.meetily.ai"))
}

pub fn runtime_dir_for(app_data: &Path) -> PathBuf {
    app_data.join(RUNTIME_SUBDIR)
}

pub fn has_required_dlls(dir: &Path) -> bool {
    REQUIRED_DLLS.iter().all(|dll| dir.join(dll).is_file())
}

/// Locate the active CUDA 12 runtime directory:
/// 1. On-demand user runtime dir (`<app_data_dir>/runtime/cuda12/`)
/// 2. Legacy bundled dir next to executable (`<exe_dir>/qwen-gpu/` with CUDA 12 or bundled DLLs)
pub fn resolve_runtime_dir() -> Option<PathBuf> {
    if let Some(app_data) = app_data_dir() {
        let user_rt = runtime_dir_for(&app_data);
        if has_required_dlls(&user_rt) {
            return Some(user_rt);
        }
    }
    if let Some(local_data) = dirs::data_local_dir() {
        let local_rt = runtime_dir_for(&local_data.join("com.meetily.ai"));
        if has_required_dlls(&local_rt) {
            return Some(local_rt);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let bundled = exe_dir.join("qwen-gpu");
            if bundled.join("onnxruntime_providers_cuda.dll").is_file()
                && bundled.join("cudnn64_9.dll").is_file()
            {
                return Some(bundled);
            }
        }
    }
    None
}

pub fn is_installed_at(app_data: &Path) -> bool {
    has_required_dlls(&runtime_dir_for(app_data))
}

pub fn wheel_sources(spec: &WheelSpec) -> Vec<String> {
    vec![
        format!("https://pypi.tuna.tsinghua.edu.cn/{}", spec.package_path),
        format!("https://mirrors.aliyun.com/pypi/{}", spec.package_path),
        format!("https://mirrors.cloud.tencent.com/pypi/{}", spec.package_path),
        format!("https://files.pythonhosted.org/{}", spec.package_path),
    ]
}

async fn ranked_sources(client: &reqwest::Client, spec: &WheelSpec, token: &CancellationToken) -> Result<Vec<String>> {
    let mut sources = wheel_sources(spec);
    let fastest = {
        let mut probes = futures_util::stream::FuturesUnordered::new();
        for (index, url) in sources.iter().enumerate() {
            probes.push(async move {
                let response = client.get(url).header(USER_AGENT, DOWNLOAD_USER_AGENT)
                    .header(RANGE, "bytes=0-262143").timeout(Duration::from_secs(4)).send().await.ok()?;
                if !response.status().is_success() { return None; }
                let mut bytes = 0;
                let mut chunks = response.bytes_stream();
                while let Some(chunk) = chunks.next().await {
                    bytes += chunk.ok()?.len();
                    if bytes >= 262144 { return Some(index); }
                }
                None
            });
        }
        loop {
            tokio::select! {
                _ = token.cancelled() => bail!("CANCELLED: 用户已取消测速"),
                result = probes.next() => match result {
                    Some(Some(index)) => break Some(index),
                    Some(None) => continue,
                    None => break None,
                }
            }
        }
    };
    if let Some(index) = fastest { sources[..=index].rotate_right(1); }
    Ok(sources)
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NvidiaGpuHardware {
    pub detected: bool,
    pub name: Option<String>,
    pub driver_version: Option<String>,
    pub vram_mb: Option<u64>,
}

pub fn detect_nvidia_gpu() -> NvidiaGpuHardware {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let output = std::process::Command::new("nvidia-smi")
            .args([
                "--query-gpu=name,driver_version,memory.total",
                "--format=csv,noheader,nounits",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        if let Ok(out) = output {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                if let Some(first_line) = text.lines().find(|l| !l.trim().is_empty()) {
                    let parts: Vec<&str> = first_line.split(',').map(|s| s.trim()).collect();
                    return NvidiaGpuHardware {
                        detected: true,
                        name: parts.first().map(|s| s.to_string()).filter(|s| !s.is_empty()),
                        driver_version: parts.get(1).map(|s| s.to_string()).filter(|s| !s.is_empty()),
                        vram_mb: parts.get(2).and_then(|s| s.parse::<u64>().ok()),
                    };
                }
            }
        }
    }
    NvidiaGpuHardware::default()
}

fn dir_size_mb(dir: &Path) -> u64 {
    let mut total: u64 = 0;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    total += meta.len();
                }
            }
        }
    }
    total / (1024 * 1024)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CudaRuntimeStatus {
    pub installed: bool,
    pub downloading: bool,
    pub runtime_dir: String,
    pub total_download_mb: u64,
    pub disk_usage_mb: u64,
    pub has_nvidia_gpu: bool,
    pub gpu_name: Option<String>,
    pub driver_version: Option<String>,
    pub vram_mb: Option<u64>,
    pub probe_ok: bool,
    pub probe_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CudaRuntimeProgressEvent {
    pub progress: u8,
    pub stage: String,
    pub current_package: String,
    pub package_index: usize,
    pub package_count: usize,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub speed_mbps: f64,
    pub status: String,
    pub error: Option<String>,
}

fn emit_progress<R: Runtime>(app: &AppHandle<R>, event: CudaRuntimeProgressEvent) {
    let _ = app.emit("cuda-runtime-download-progress", event);
}

#[tauri::command]
pub async fn cuda_runtime_status<R: Runtime>(
    app: AppHandle<R>,
) -> Result<CudaRuntimeStatus, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录：{}", e))?;
    register_app_data_dir(app_data.clone());

    let user_rt = runtime_dir_for(&app_data);
    let resolved = resolve_runtime_dir();
    let installed = resolved.is_some();
    let downloading = ACTIVE_DOWNLOAD.lock().await.is_some();
    let disk_usage_mb = resolved.as_deref().map(dir_size_mb).unwrap_or(0);

    let hw = tokio::task::spawn_blocking(detect_nvidia_gpu)
        .await
        .unwrap_or_default();

    let (probe_ok, probe_error) = if installed {
        match super::gpu::probe().await {
            Ok(()) => (true, None),
            Err(e) => (false, Some(e.to_string())),
        }
    } else {
        (false, None)
    };

    Ok(CudaRuntimeStatus {
        installed,
        downloading,
        runtime_dir: user_rt.to_string_lossy().to_string(),
        total_download_mb: TOTAL_DOWNLOAD_MB,
        disk_usage_mb,
        has_nvidia_gpu: hw.detected,
        gpu_name: hw.name,
        driver_version: hw.driver_version,
        vram_mb: hw.vram_mb,
        probe_ok,
        probe_error,
    })
}

fn sha256_file(path: &Path) -> Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 256 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn extract_wheel_dlls(wheel_path: &Path, dest_dir: &Path, license_prefix: &str) -> Result<usize> {
    std::fs::create_dir_all(dest_dir)?;
    let file = std::fs::File::open(wheel_path)
        .with_context(|| format!("无法打开下载包：{}", wheel_path.display()))?;
    let mut archive = zip::ZipArchive::new(file)
        .with_context(|| format!("压缩包损坏或格式无效：{}", wheel_path.display()))?;

    let mut extracted = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        if entry.is_dir() {
            continue;
        }
        let Some(name) = Path::new(entry.name())
            .file_name()
            .and_then(|n| n.to_str())
            .map(str::to_string)
        else {
            continue;
        };
        let lower = name.to_ascii_lowercase();
        let target_name = if lower.ends_with(".dll")
            && !lower.contains("tensorrt")
            && !lower.contains("nvblas")
        {
            extracted += 1;
            name
        } else if lower.contains("license") || lower.contains("thirdpartynotices") {
            format!("{}-{}", license_prefix, name)
        } else {
            continue;
        };

        let out_path = dest_dir.join(target_name);
        let mut out_file = std::fs::File::create(&out_path)?;
        std::io::copy(&mut entry, &mut out_file)?;
    }
    Ok(extracted)
}

async fn download_wheel_resumable<R: Runtime>(
    app: &AppHandle<R>,
    client: &reqwest::Client,
    spec: &WheelSpec,
    part_path: &Path,
    pkg_index: usize,
    completed_mb_before: f64,
    token: &CancellationToken,
) -> Result<()> {
    // If file already exists and matches SHA-256, reuse it directly
    if part_path.is_file() {
        let p = part_path.to_path_buf();
        if let Ok(hash) = tokio::task::spawn_blocking(move || sha256_file(&p)).await? {
            if hash.eq_ignore_ascii_case(spec.sha256) {
                return Ok(());
            }
        }
    }

    let mut last_error: Option<anyhow::Error> = None;
    let sources = ranked_sources(client, spec, token).await?;
    for (index, url) in sources.iter().enumerate() {
        if token.is_cancelled() {
            bail!("CANCELLED: 用户已取消 CUDA 12 组件下载");
        }
        match try_download_wheel_url(
            app,
            client,
            spec,
            url,
            part_path,
            pkg_index,
            completed_mb_before,
            token,
            index + 1 < sources.len(),
        )
        .await
        {
            Ok(()) => {
                // Verify SHA-256
                let p = part_path.to_path_buf();
                let actual = tokio::task::spawn_blocking(move || sha256_file(&p)).await??;
                if actual.eq_ignore_ascii_case(spec.sha256) {
                    return Ok(());
                }
                let _ = fs::remove_file(part_path).await;
                last_error = Some(anyhow!(
                    "{} SHA-256 校验失败，已自动清理重试",
                    spec.display_name
                ));
            }
            Err(err) => {
                if err.to_string().starts_with("CANCELLED:") {
                    return Err(err);
                }
                last_error = Some(err);
            }
        }
    }
    Err(last_error.unwrap_or_else(|| anyhow!("所有镜像源均下载失败：{}", spec.display_name)))
}

#[allow(clippy::too_many_arguments)]
async fn try_download_wheel_url<R: Runtime>(
    app: &AppHandle<R>,
    client: &reqwest::Client,
    spec: &WheelSpec,
    url: &str,
    part_path: &Path,
    pkg_index: usize,
    completed_mb_before: f64,
    token: &CancellationToken,
    has_fallback: bool,
) -> Result<()> {
    let (mut existing_len, resp) = {
        let mut attempt_len = part_path.metadata().map(|m| m.len()).unwrap_or(0);
        let mut chosen_resp = None;
        for _ in 0..2 {
            let mut req = client.get(url).header(USER_AGENT, DOWNLOAD_USER_AGENT);
            if attempt_len > 0 {
                req = req.header(RANGE, format!("bytes={}-", attempt_len));
            }
            let r = tokio::select! {
                biased;
                _ = token.cancelled() => bail!("CANCELLED: 用户已取消下载"),
                res = req.send() => res.with_context(|| format!("连接镜像失败：{}", url))?,
            };
            if r.status() == reqwest::StatusCode::RANGE_NOT_SATISFIABLE && attempt_len > 0 {
                let _ = fs::remove_file(part_path).await;
                attempt_len = 0;
                continue;
            }
            chosen_resp = Some(r);
            break;
        }
        (
            attempt_len,
            chosen_resp.ok_or_else(|| anyhow!("镜像响应异常：{}", url))?,
        )
    };

    let status = resp.status();
    if !status.is_success() && status != reqwest::StatusCode::PARTIAL_CONTENT {
        bail!("镜像返回 HTTP {}", status.as_u16());
    }

    let append = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;
    if status == reqwest::StatusCode::PARTIAL_CONTENT {
        let start = resp.headers().get(reqwest::header::CONTENT_RANGE).and_then(|header| header.to_str().ok())
            .and_then(|range| range.strip_prefix("bytes ")).and_then(|range| range.split_once('-'))
            .and_then(|(offset, _)| offset.parse::<u64>().ok());
        if start != Some(existing_len) { bail!("镜像返回了错误的续传位置"); }
    }
    if !append {
        existing_len = 0;
    }

    let mut file = if append {
        OpenOptions::new().create(true).append(true).open(part_path).await?
    } else {
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(part_path)
            .await?
    };

    let mut downloaded_this = existing_len;
    let started = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut speed_window = (Instant::now(), existing_len);
    let mut stream = resp.bytes_stream();

    while let Some(chunk) = tokio::select! {
        biased;
        _ = token.cancelled() => bail!("CANCELLED: 用户已取消下载，断点已保留"),
        next = tokio::time::timeout(Duration::from_secs(20), stream.next()) => next.context("镜像连续 20 秒没有返回数据")?,
    } {
        let bytes = chunk.context("网络流读取中断")?;
        file.write_all(&bytes).await?;
        downloaded_this += bytes.len() as u64;
        if has_fallback && speed_window.0.elapsed() >= Duration::from_secs(20) {
            let rate = (downloaded_this - speed_window.1) as f64 / speed_window.0.elapsed().as_secs_f64();
            if rate < 128.0 * 1024.0 {
                file.flush().await?;
                bail!("镜像持续低速，切换来源并从断点继续");
            }
            speed_window = (Instant::now(), downloaded_this);
        }

        if last_emit.elapsed() >= Duration::from_millis(250) {
            let elapsed = started.elapsed().as_secs_f64().max(0.05);
            let speed_mbps = ((downloaded_this.saturating_sub(existing_len)) as f64 / 1_048_576.0)
                / elapsed;
            let total_downloaded_mb =
                completed_mb_before + (downloaded_this as f64 / 1_048_576.0);
            let overall_pct =
                ((total_downloaded_mb / TOTAL_DOWNLOAD_MB as f64) * 92.0).min(92.0) as u8;
            emit_progress(
                app,
                CudaRuntimeProgressEvent {
                    progress: overall_pct,
                    stage: "downloading".into(),
                    current_package: spec.display_name.into(),
                    package_index: pkg_index + 1,
                    package_count: CUDA12_WHEELS.len(),
                    downloaded_mb: total_downloaded_mb,
                    total_mb: TOTAL_DOWNLOAD_MB as f64,
                    speed_mbps,
                    status: "downloading".into(),
                    error: None,
                },
            );
            last_emit = Instant::now();
        }
    }
    file.flush().await?;
    Ok(())
}

#[tauri::command]
pub async fn cuda_runtime_download<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录：{}", e))?;
    register_app_data_dir(app_data.clone());

    let token = {
        let mut active = ACTIVE_DOWNLOAD.lock().await;
        if active.is_some() {
            return Err("统一 CUDA 12 加速包已在下载中".into());
        }
        let t = CancellationToken::new();
        *active = Some(t.clone());
        t
    };

    let rt_dir = runtime_dir_for(&app_data);
    let cache_dir = rt_dir.join(".cache");
    let _ = fs::create_dir_all(&cache_dir).await;

    let result: Result<()> = async {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .build()?;

        let mut completed_mb = 0.0f64;
        for (idx, spec) in CUDA12_WHEELS.iter().enumerate() {
            let part_path = cache_dir.join(format!("{}.part", spec.filename));
            download_wheel_resumable(
                &app,
                &client,
                spec,
                &part_path,
                idx,
                completed_mb,
                &token,
            )
            .await?;

            completed_mb += spec.approx_mb as f64;
            emit_progress(
                &app,
                CudaRuntimeProgressEvent {
                    progress: (((idx + 1) * 95) / CUDA12_WHEELS.len()).min(95) as u8,
                    stage: "extracting".into(),
                    current_package: format!("正在解压 {}", spec.display_name),
                    package_index: idx + 1,
                    package_count: CUDA12_WHEELS.len(),
                    downloaded_mb: completed_mb.min(TOTAL_DOWNLOAD_MB as f64),
                    total_mb: TOTAL_DOWNLOAD_MB as f64,
                    speed_mbps: 0.0,
                    status: "extracting".into(),
                    error: None,
                },
            );

            let wheel_clone = part_path.clone();
            let dest_clone = rt_dir.clone();
            let prefix = spec.id.to_string();
            tokio::task::spawn_blocking(move || extract_wheel_dlls(&wheel_clone, &dest_clone, &prefix))
                .await??;

            // Remove temp wheel immediately to save disk space
            let _ = fs::remove_file(&part_path).await;
        }

        let _ = fs::remove_dir_all(&cache_dir).await;

        if !has_required_dlls(&rt_dir) {
            bail!("CUDA 12 运行库解压后缺少核心 DLL，请重试");
        }

        emit_progress(
            &app,
            CudaRuntimeProgressEvent {
                progress: 98,
                stage: "probing".into(),
                current_package: "正在验证本机 NVIDIA CUDA 12 推理环境…".into(),
                package_index: CUDA12_WHEELS.len(),
                package_count: CUDA12_WHEELS.len(),
                downloaded_mb: TOTAL_DOWNLOAD_MB as f64,
                total_mb: TOTAL_DOWNLOAD_MB as f64,
                speed_mbps: 0.0,
                status: "probing".into(),
                error: None,
            },
        );

        // Shut down any idle CPU llama-helper so next summary picks up CUDA 12 automatically
        let _ = crate::summary::summary_engine::client::shutdown_sidecar().await;

        // Verify with a real CUDA MatMul probe
        super::gpu::probe().await?;
        Ok(())
    }
    .await;

    {
        let mut active = ACTIVE_DOWNLOAD.lock().await;
        *active = None;
    }

    match result {
        Ok(()) => {
            emit_progress(
                &app,
                CudaRuntimeProgressEvent {
                    progress: 100,
                    stage: "completed".into(),
                    current_package: "CUDA 12 加速组件安装并验证完成".into(),
                    package_index: CUDA12_WHEELS.len(),
                    package_count: CUDA12_WHEELS.len(),
                    downloaded_mb: TOTAL_DOWNLOAD_MB as f64,
                    total_mb: TOTAL_DOWNLOAD_MB as f64,
                    speed_mbps: 0.0,
                    status: "completed".into(),
                    error: None,
                },
            );
            Ok(())
        }
        Err(err) => {
            let msg = err.to_string();
            let cancelled = msg.starts_with("CANCELLED:");
            emit_progress(
                &app,
                CudaRuntimeProgressEvent {
                    progress: 0,
                    stage: if cancelled { "cancelled" } else { "error" }.into(),
                    current_package: String::new(),
                    package_index: 0,
                    package_count: CUDA12_WHEELS.len(),
                    downloaded_mb: 0.0,
                    total_mb: TOTAL_DOWNLOAD_MB as f64,
                    speed_mbps: 0.0,
                    status: if cancelled { "cancelled" } else { "error" }.into(),
                    error: if cancelled { None } else { Some(msg.clone()) },
                },
            );
            Err(msg)
        }
    }
}

#[tauri::command]
pub async fn cuda_runtime_cancel_download() -> Result<bool, String> {
    let active = ACTIVE_DOWNLOAD.lock().await;
    if let Some(token) = active.as_ref() {
        token.cancel();
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn cuda_runtime_delete<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if ACTIVE_DOWNLOAD.lock().await.is_some() {
        return Err("CUDA 12 加速包正在下载中，请先取消下载".into());
    }
    // Unload active GPU engines first so Windows releases DLL file handles
    super::commands::unload_if_loaded().await;
    let _ = crate::summary::summary_engine::client::shutdown_sidecar().await;

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录：{}", e))?;
    let rt_dir = runtime_dir_for(&app_data);
    if rt_dir.exists() {
        fs::remove_dir_all(&rt_dir)
            .await
            .map_err(|e| format!("删除 CUDA 12 运行库失败：{}", e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wheel_catalog_uses_domestic_mirrors_first_and_valid_sha256() {
        assert_eq!(CUDA12_WHEELS.len(), 4);
        for spec in CUDA12_WHEELS {
            assert_eq!(spec.sha256.len(), 64, "invalid sha256 for {}", spec.id);
            let sources = wheel_sources(spec);
            assert!(sources[0].starts_with("https://pypi.tuna.tsinghua.edu.cn/"));
            assert!(sources[1].starts_with("https://mirrors.aliyun.com/pypi/"));
            assert!(sources[2].starts_with("https://mirrors.cloud.tencent.com/pypi/"));
            assert!(sources[3].starts_with("https://files.pythonhosted.org/"));
        }
    }
}
