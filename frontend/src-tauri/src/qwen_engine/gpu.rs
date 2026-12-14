//! Desktop-owned native GPU process. No Python or HTTP service is involved.
use anyhow::{anyhow, bail, Result};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
};
use tokio_util::sync::CancellationToken;

pub fn executable() -> Result<PathBuf> {
    let executable = std::env::current_exe()?;
    Ok(executable
        .parent()
        .ok_or_else(|| anyhow!("无法定位程序目录"))?
        .join("qwen-gpu")
        .join(if cfg!(windows) {
            "qwen-helper.exe"
        } else {
            "qwen-helper"
        }))
}

fn sync_file_if_changed(src: &Path, dst: &Path) -> Result<()> {
    let src_meta = std::fs::metadata(src)
        .map_err(|e| anyhow!("无法读取源文件 {}：{}", src.display(), e))?;
    if let Ok(dst_meta) = std::fs::metadata(dst) {
        if dst_meta.len() == src_meta.len() {
            if let (Ok(sm), Ok(dm)) = (src_meta.modified(), dst_meta.modified()) {
                let diff = sm
                    .duration_since(dm)
                    .or_else(|_| dm.duration_since(sm))
                    .unwrap_or(Duration::ZERO);
                if diff <= Duration::from_secs(2) {
                    return Ok(());
                }
            }
        }
    }

    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let file_name = dst
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "staged.bin".to_string());
    let tmp = dst.with_file_name(format!(".{}.tmp.{}", file_name, std::process::id()));
    std::fs::copy(src, &tmp)?;

    match std::fs::rename(&tmp, dst) {
        Ok(()) => Ok(()),
        Err(rename_err) => {
            let _ = std::fs::remove_file(&tmp);
            match std::fs::copy(src, dst) {
                Ok(_) => Ok(()),
                Err(copy_err) => {
                    // Tolerate Windows sharing violation if an active process is using a matching-length binary.
                    if let Ok(dst_meta) = std::fs::metadata(dst) {
                        if dst_meta.len() == src_meta.len()
                            && copy_err.kind() == std::io::ErrorKind::PermissionDenied
                        {
                            return Ok(());
                        }
                    }
                    Err(anyhow!(
                        "同步 GPU 组件 {} 到 {} 失败（{} / {}）",
                        src.display(),
                        dst.display(),
                        rename_err,
                        copy_err
                    ))
                }
            }
        }
    }
}

/// On Windows, Win32 resolves DLL dependencies from the executable's own directory before `PATH`.
/// Staging `qwen-helper.exe` and `sherpa-onnx-c-api.dll` inside `<runtime_dir>` prevents
/// `C:\Windows\System32\onnxruntime.dll` (built-in OS ORT 1.17) from hijacking CUDA 12 ORT 1.23.2.
fn prepare_staged_executable(bundled_helper: &Path, runtime_dir: &Path) -> Result<PathBuf> {
    #[cfg(windows)]
    {
        if bundled_helper.parent() != Some(runtime_dir) {
            let helper_name = bundled_helper
                .file_name()
                .ok_or_else(|| anyhow!("无效的 GPU helper 路径"))?;
            let staged_helper = runtime_dir.join(helper_name);
            sync_file_if_changed(bundled_helper, &staged_helper)?;

            if let Some(helper_dir) = bundled_helper.parent() {
                let bundled_sherpa = helper_dir.join("sherpa-onnx-c-api.dll");
                if bundled_sherpa.is_file() {
                    sync_file_if_changed(&bundled_sherpa, &runtime_dir.join("sherpa-onnx-c-api.dll"))?;
                }
            }
            return Ok(staged_helper);
        }
    }
    #[cfg(not(windows))]
    let _ = runtime_dir;
    Ok(bundled_helper.to_path_buf())
}

#[cfg(test)]
mod runtime_staging_tests {
    use super::*;

    #[test]
    fn sync_file_if_changed_copies_skips_unchanged_and_updates_modified() {
        let dir = std::env::temp_dir().join(format!("shengjian_gpu_sync_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("src.bin");
        let dst = dir.join("nested").join("dst.bin");

        std::fs::write(&src, b"hello-ort-1232").unwrap();
        sync_file_if_changed(&src, &dst).unwrap();
        assert_eq!(std::fs::read(&dst).unwrap(), b"hello-ort-1232");

        // Second sync with identical size & recent mtime succeeds cleanly
        sync_file_if_changed(&src, &dst).unwrap();
        assert_eq!(std::fs::read(&dst).unwrap(), b"hello-ort-1232");

        // Update source content & verify destination updates
        std::fs::write(&src, b"updated-ort-1232-payload").unwrap();
        sync_file_if_changed(&src, &dst).unwrap();
        assert_eq!(std::fs::read(&dst).unwrap(), b"updated-ort-1232-payload");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn system_time_comparison_does_not_panic_on_skewed_clock() {
        let later = SystemTime::now();
        let earlier = later.checked_sub(Duration::from_secs(10)).unwrap_or(later);
        let diff = later
            .duration_since(earlier)
            .or_else(|_| earlier.duration_since(later))
            .unwrap_or(Duration::ZERO);
        assert!(diff >= Duration::from_secs(10));
    }
}

#[cfg(all(test, target_os = "windows"))]
mod cancellation_tests {
    use super::*;

    #[tokio::test]
    async fn dropping_an_inflight_exchange_kills_child_before_session_reuse() {
        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-Command",
                "$null=[Console]::ReadLine(); Start-Sleep -Seconds 60",
            ])
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut session = GpuSession {
            input: child.stdin.take().unwrap(),
            output: BufReader::new(child.stdout.take().unwrap()),
            stderr_tail: Arc::new(Mutex::new(Vec::new())),
            child,
        };
        assert!(tokio::time::timeout(
            Duration::from_millis(25),
            session.transcribe(vec![0.0; 1600])
        )
        .await
        .is_err());
        // Keep the session alive: its ordinary kill_on_drop cannot satisfy this.
        let status = tokio::time::timeout(Duration::from_secs(3), session.child.wait())
            .await
            .expect("cancelled request left a process and unread FIFO response alive")
            .unwrap();
        assert!(!status.success());
    }
}
fn command() -> Result<Command> {
    let path = executable()?;
    if !path.is_file() {
        bail!("内置 GPU 引擎缺失，请重新安装应用")
    }
    let runtime_dir = super::cuda_runtime::resolve_runtime_dir().ok_or_else(|| {
        anyhow!("尚未安装统一 NVIDIA CUDA 12 加速包，请在设置中点击「一键安装 CUDA 12 加速包」后使用 GPU 模型")
    })?;
    let launch_path = prepare_staged_executable(&path, &runtime_dir)?;

    let mut command = Command::new(&launch_path);
    command.current_dir(
        path.parent()
            .and_then(Path::parent)
            .unwrap_or_else(|| Path::new(".")),
    );
    command.env("SHENGJIAN_CUDA_RUNTIME_DIR", &runtime_dir);
    #[cfg(windows)]
    {
        let existing_path = std::env::var_os("PATH").unwrap_or_default();
        let mut combined = std::ffi::OsString::from(&runtime_dir);
        if let Some(app_dir) = path.parent().and_then(Path::parent) {
            combined.push(";");
            combined.push(app_dir);
        }
        if let Some(helper_dir) = path.parent() {
            combined.push(";");
            combined.push(helper_dir);
        }
        if !existing_path.is_empty() {
            combined.push(";");
            combined.push(existing_path);
        }
        command.env("PATH", combined);
    }
    command
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    Ok(command)
}

fn collect_logs(child: &mut Child) -> Arc<Mutex<Vec<String>>> {
    let tail = Arc::new(Mutex::new(Vec::new()));
    if let Some(stderr) = child.stderr.take() {
        let tail_clone = Arc::clone(&tail);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                log::debug!("Qwen GPU: {}", line);
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    let snippet: String = trimmed.chars().take(200).collect();
                    if let Ok(mut buf) = tail_clone.lock() {
                        buf.push(snippet);
                        if buf.len() > 6 {
                            let excess = buf.len() - 6;
                            buf.drain(..excess);
                        }
                    }
                }
            }
        });
    }
    tail
}

fn format_stderr_tail(stderr_tail: &Arc<Mutex<Vec<String>>>) -> Option<String> {
    stderr_tail
        .lock()
        .ok()
        .filter(|lines| !lines.is_empty())
        .map(|lines| lines.join(" | "))
}

async fn response(
    output: &mut BufReader<ChildStdout>,
    stderr_tail: &Arc<Mutex<Vec<String>>>,
) -> Result<serde_json::Value> {
    let mut line = String::new();
    let bytes = tokio::time::timeout(Duration::from_secs(300), output.read_line(&mut line))
        .await
        .map_err(|_| anyhow!("GPU 引擎响应超时"))??;
    if bytes == 0 {
        tokio::time::sleep(Duration::from_millis(30)).await;
        if let Some(detail) = format_stderr_tail(stderr_tail) {
            bail!(
                "内置 GPU 引擎已退出（详情：{}），请检查显存余量及 GPU 运行库；未切换到 CPU",
                detail
            );
        }
        bail!("内置 GPU 引擎已退出，请检查显存余量及 GPU 运行库；未切换到 CPU")
    }
    let value: serde_json::Value = serde_json::from_str(&line)?;
    if value.get("ok") == Some(&serde_json::Value::Bool(false)) {
        bail!("{}", value["error"].as_str().unwrap_or("GPU 引擎返回错误"))
    }
    Ok(value)
}

pub async fn probe() -> Result<()> {
    let mut child = command()?.arg("--probe").spawn()?;
    let stderr_tail = collect_logs(&mut child);
    let mut output = BufReader::new(
        child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("GPU 输出不可用"))?,
    );
    let value = response(&mut output, &stderr_tail).await?;
    let status = child.wait().await?;
    if !status.success() || value["provider"] != "cuda" {
        bail!("CUDA 后端不可用")
    }
    Ok(())
}

pub async fn prepare(
    size: &str,
    directory: &Path,
    token: CancellationToken,
    progress: impl Fn(u64, u64),
) -> Result<()> {
    let mut child = command()?
        .arg("--prepare")
        .arg(size)
        .arg(directory)
        .spawn()?;
    let stderr_tail = collect_logs(&mut child);
    let mut output = BufReader::new(
        child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("GPU 输出不可用"))?,
    );
    loop {
        let value = tokio::select! {biased; _=token.cancelled()=>{let _=child.kill().await;bail!("CANCELLED: 已取消 GPU 模型准备，权重已保留")},value=response(&mut output, &stderr_tail)=>value?};
        if value["type"] == "progress" {
            progress(
                value["done"].as_u64().unwrap_or(0),
                value["total"].as_u64().unwrap_or(0),
            );
            continue;
        }
        if value["prepared"] == true {
            if !child.wait().await?.success() {
                bail!("GPU 模型准备未完成")
            };
            return Ok(());
        }
        bail!("GPU 模型准备返回未知结果");
    }
}

pub struct GpuSession {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    stderr_tail: Arc<Mutex<Vec<String>>>,
}
struct RequestGuard<'a> {
    child: &'a mut Child,
    complete: bool,
}
impl Drop for RequestGuard<'_> {
    fn drop(&mut self) {
        if !self.complete {
            let _ = self.child.start_kill();
        }
    }
}
impl GpuSession {
    pub async fn load(directory: &Path) -> Result<Self> {
        let mut child = command()?.arg("--model").arg(directory).spawn()?;
        let stderr_tail = collect_logs(&mut child);
        let input = child
            .stdin
            .take()
            .ok_or_else(|| anyhow!("GPU 输入不可用"))?;
        let mut output = BufReader::new(
            child
                .stdout
                .take()
                .ok_or_else(|| anyhow!("GPU 输出不可用"))?,
        );
        let value = response(&mut output, &stderr_tail).await?;
        if value["ready"] != true || value["provider"] != "cuda" {
            bail!("GPU 模型未就绪")
        }
        Ok(Self {
            child,
            input,
            output,
            stderr_tail,
        })
    }
    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
    pub async fn shutdown(&mut self) {
        // Await process exit so the next engine can allocate the released VRAM.
        let _ = self.child.kill().await;
    }
    pub async fn transcribe(&mut self, samples: Vec<f32>) -> Result<String> {
        let mut guard = RequestGuard {
            child: &mut self.child,
            complete: false,
        };
        let result = tokio::time::timeout(
            Duration::from_secs(300),
            Self::transcribe_request(
                &mut self.input,
                &mut self.output,
                &self.stderr_tail,
                samples,
            ),
        )
        .await
        .map_err(|_| anyhow!("GPU 引擎响应超时，需要重新加载模型"))
        .and_then(|result| result);
        if result.is_err() {
            // A timed-out response must never be read as the following chunk's
            // transcript. Terminate this FIFO session and require a reload.
            let _ = guard.child.kill().await;
        }
        guard.complete = true;
        result
    }
    async fn transcribe_request(
        input: &mut ChildStdin,
        output: &mut BufReader<ChildStdout>,
        stderr_tail: &Arc<Mutex<Vec<String>>>,
        samples: Vec<f32>,
    ) -> Result<String> {
        let mut request =
            serde_json::to_vec(&serde_json::json!({"type":"transcribe","samples":samples}))?;
        request.push(b'\n');
        input.write_all(&request).await?;
        input.flush().await?;
        let value = response(output, stderr_tail).await?;
        log::info!(
            "Qwen native CUDA transcription: {} seconds",
            value["seconds"]
        );
        Ok(value["text"]
            .as_str()
            .ok_or_else(|| anyhow!("GPU 未返回文字"))?
            .trim()
            .to_string())
    }
}
