//! Own only the built-in Qwen service. Other endpoints remain user-managed.
use once_cell::sync::Lazy;
use serde::Deserialize;
use std::{
    fs::{File, OpenOptions},
    io::Write,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{atomic::{AtomicBool, Ordering}, RwLock},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Runtime};
use tokio::sync::Mutex;

const SERVICE_ID: &str = "meetily-chinese-meeting";

#[derive(Clone)]
struct LaunchSpec {
    directory: PathBuf,
    python: PathBuf,
    log: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Binding {
    service_directory: PathBuf,
}

static SPEC: Lazy<RwLock<Result<LaunchSpec, String>>> = Lazy::new(|| {
    RwLock::new(Err("本机 Qwen 环境未绑定，请按中文使用指南准备模型环境".into()))
});
static OWNED: Lazy<Mutex<Option<OwnedService>>> = Lazy::new(|| Mutex::new(None));
static STOPPING: AtomicBool = AtomicBool::new(false);

struct OwnedService {
    child: Child,
}

impl Drop for OwnedService {
    fn drop(&mut self) {
        // The Python venv launcher may have a worker child. EOF/stop reaches the
        // actual server; killing just the launcher would leave its GPU process.
        if let Some(mut control) = self.child.stdin.take() {
            let _ = control.write_all(b"stop\n");
        }
        for _ in 0..40 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        // A parent-process handle in Python also covers crashes/forced exits.
    }
}

pub fn is_managed_endpoint(endpoint: &str) -> bool {
    reqwest::Url::parse(endpoint.trim()).is_ok_and(|url| {
        url.scheme() == "http"
            && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
            && url.port_or_known_default() == Some(8765)
            && url.path().trim_end_matches('/') == "/v1"
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
    })
}

pub fn configure<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let result = (|| {
        let directory = match std::env::var_os("MEETILY_CHINESE_SERVICE_DIR") {
            Some(directory) => PathBuf::from(directory),
            None => {
                let binding = app.path().resolve("chinese-service.json", tauri::path::BaseDirectory::Resource)
                    .map_err(|_| "无法定位本机 Qwen 环境配置".to_string())?;
                let binding: Binding = serde_json::from_slice(&std::fs::read(binding)
                    .map_err(|_| "缺少本机 Qwen 环境配置，请重新安装中文 NVIDIA 版".to_string())?)
                    .map_err(|_| "本机 Qwen 环境配置格式有误".to_string())?;
                binding.service_directory
            }
        };
        if !directory.is_absolute() {
            return Err("本机 Qwen 环境目录必须为绝对路径".into());
        }
        let python = directory.join(if cfg!(windows) { ".venv/Scripts/python.exe" } else { ".venv/bin/python" });
        if !python.is_file() || !directory.join("desktop_service.py").is_file() {
            return Err(format!("本机 Qwen 环境缺失或已移动：{}。请按中文使用指南恢复环境或设置 MEETILY_CHINESE_SERVICE_DIR", directory.display()));
        }
        let log = app.path().app_data_dir().map_err(|e| e.to_string())?.join("local-chinese-service.log");
        Ok(LaunchSpec { directory, python, log })
    })();
    let status = result.as_ref().map(|_| ()).map_err(Clone::clone);
    *SPEC.write().map_err(|_| "本机 Qwen 环境状态不可用")? = result;
    status
}

#[derive(Debug, PartialEq)]
enum Probe { Ready, Missing, Other }

fn valid_health(value: &serde_json::Value) -> bool {
    value.get("serviceId").and_then(|v| v.as_str()) == Some(SERVICE_ID)
        && value.get("status").and_then(|v| v.as_str()) == Some("ok")
}

async fn probe(http: &reqwest::Client) -> Probe {
    probe_on_port(http, 8765).await
}

async fn probe_on_port(http: &reqwest::Client, port: u16) -> Probe {
    // Windows may take ~2 seconds to report ECONNREFUSED on a closed loopback
    // port. A short HTTP timeout otherwise looks like an occupied/broken service.
    match tokio::time::timeout(Duration::from_secs(4), tokio::net::TcpStream::connect(("127.0.0.1", port))).await {
        Ok(Ok(connection)) => drop(connection),
        Ok(Err(error)) if error.kind() == std::io::ErrorKind::ConnectionRefused => return Probe::Missing,
        _ => return Probe::Other,
    }
    match http.get(format!("http://127.0.0.1:{port}/health")).send().await {
        Ok(response) if response.status().is_success() => match response.json().await {
            Ok(value) if valid_health(&value) => Probe::Ready,
            _ => Probe::Other,
        },
        Err(error) if error.is_connect() => Probe::Missing,
        _ => Probe::Other,
    }
}

fn start(spec: &LaunchSpec) -> Result<OwnedService, String> {
    let log_error = || format!("本机 Qwen 服务启动失败，请查看 {}", spec.log.display());
    if let Some(parent) = spec.log.parent() {
        std::fs::create_dir_all(parent).map_err(|_| log_error())?;
    }
    // Keep diagnostic logs bounded across repeated launches.
    if std::fs::metadata(&spec.log).is_ok_and(|m| m.len() > 2_000_000) {
        File::create(&spec.log).map_err(|_| log_error())?;
    }
    let output = OpenOptions::new().create(true).append(true).open(&spec.log).map_err(|_| log_error())?;
    let errors = output.try_clone().map_err(|_| log_error())?;
    let mut command = Command::new(&spec.python);
    command.args(["-I", "-X", "utf8"]).arg(spec.directory.join("desktop_service.py"))
        .arg("--parent-pid").arg(std::process::id().to_string())
        .current_dir(&spec.directory).stdin(Stdio::piped())
        .stdout(Stdio::from(output)).stderr(Stdio::from(errors));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command.spawn().map(|child| OwnedService { child }).map_err(|_| log_error())
}

pub async fn ensure(endpoint: &str) -> Result<(), String> {
    if !is_managed_endpoint(endpoint) { return Ok(()); }
    // Serialize startup across recording readiness, model checks and imports.
    let mut owned = OWNED.lock().await;
    if STOPPING.load(Ordering::SeqCst) { return Err("应用正在退出".into()); }
    let http = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3)).build().map_err(|e| e.to_string())?;
    let state = probe(&http).await;
    if state == Probe::Ready { return Ok(()); }
    if state == Probe::Other {
        return Err("本机 8765 端口上的服务不是可用的 Meetily 中文服务，请检查端口占用或更新后重启旧服务".into());
    }
    if let Some(service) = owned.as_mut() {
        if service.child.try_wait().map_err(|e| e.to_string())?.is_some() { *owned = None; }
    }
    let spec = SPEC.read().map_err(|_| "本机 Qwen 环境状态不可用")?.clone()?;
    if owned.is_none() { *owned = Some(start(&spec)?); }
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        if STOPPING.load(Ordering::SeqCst) { break; }
        if owned.as_mut().unwrap().child.try_wait().map_err(|e| e.to_string())?.is_some() {
            *owned = None;
            return Err(format!("本机 Qwen 服务启动后退出，请查看 {}", spec.log.display()));
        }
        match probe(&http).await {
            Probe::Ready => return Ok(()),
            Probe::Other => break,
            Probe::Missing => tokio::time::sleep(Duration::from_millis(150)).await,
        }
    }
    *owned = None;
    Err(format!("本机 Qwen 服务未能就绪，请检查 8765 端口与环境；日志：{}", spec.log.display()))
}

pub async fn start_if_selected<R: Runtime>(app: AppHandle<R>) {
    let Some(state) = app.try_state::<crate::state::AppState>() else { return; };
    let provider: Result<Option<String>, _> = sqlx::query_scalar("SELECT provider FROM transcript_settings LIMIT 1")
        .fetch_optional(state.db_manager.pool()).await;
    if matches!(provider, Ok(Some(ref p)) if p == "meeting-api") {
        if let Ok(config) = super::meeting_api::load_config(&app) {
            if config.mode == "local" {
                if let Err(error) = ensure(&config.endpoint).await { log::warn!("{}", error); }
            }
        }
    }
}

pub async fn shutdown() {
    STOPPING.store(true, Ordering::SeqCst);
    *OWNED.lock().await = None;
}

/// Check an existing service without starting one just to release an idle model.
pub(crate) async fn is_available() -> bool {
    let Ok(http) = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3)).build() else { return false; };
    probe(&http).await == Probe::Ready
}

/// Fail before decoding/sending a whole recording when the bundled speaker
/// model is missing. Custom local servers retain their own API contract.
pub(crate) async fn require_diarization_model(endpoint: &str) -> Result<(), String> {
    if !is_managed_endpoint(endpoint) { return Ok(()); }
    let http = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5)).build().map_err(|e| e.to_string())?;
    let response = http.get("http://127.0.0.1:8765/health").send().await
        .map_err(|_| "无法检查本机说话人模型状态，请重启应用后重试".to_string())?;
    let health: serde_json::Value = response.json().await
        .map_err(|_| "本机说话人服务状态无效，请重启应用后重试".to_string())?;
    if !valid_health(&health) { return Err("本机说话人服务尚未就绪，请重启应用后重试".into()); }
    if health.get("diarization").and_then(|v| v.as_bool()) != Some(true) {
        return Err("本地说话人模型尚未安装完整，请先完成 CAM++ 模型安装后重试；原转写已保留".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_service_manages_only_builtin_endpoint() {
        assert!(is_managed_endpoint("http://127.0.0.1:8765/v1"));
        assert!(is_managed_endpoint("http://localhost:8765/v1/"));
        for endpoint in ["https://example.com/v1", "http://127.0.0.1:9000/v1", "http://localhost:8765/other", "http://user:secret@localhost:8765/v1", "http://localhost:8765/v1?x=1", "http://[::1]:8765/v1"] {
            assert!(!is_managed_endpoint(endpoint), "{endpoint}");
        }
    }
    #[test]
    fn local_service_health_requires_identity_and_readiness() {
        assert!(valid_health(&serde_json::json!({"serviceId": SERVICE_ID, "status":"ok"})));
        for value in [serde_json::json!({"status":"ok"}), serde_json::json!({"serviceId":SERVICE_ID,"status":"starting"}), serde_json::json!({"serviceId":"other","status":"ok"})] {
            assert!(!valid_health(&value));
        }
    }
    #[tokio::test]
    async fn local_service_closed_port_is_missing_even_with_short_http_timeout() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let http = reqwest::Client::builder().no_proxy().timeout(Duration::from_millis(1)).build().unwrap();
        assert_eq!(probe_on_port(&http, port).await, Probe::Missing);
    }
}
