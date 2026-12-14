//! Cancellable, disk-backed whole-recording transcription through DashScope.
use reqwest::{multipart, Client, Response};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    future::Future,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Runtime};
use tokio::io::{AsyncBufReadExt, BufReader};

pub const MODEL: &str = "qwen-audio-3.1-asr-flash-filetrans";
const MAX_SECONDS: f64 = 12.0 * 3600.0;
const MAX_SOURCE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_UPLOAD_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FiletransConfig {
    pub endpoint: String,
    pub api_key: String,
    pub cloud_consent: bool,
}
impl Default for FiletransConfig {
    fn default() -> Self {
        Self {
            endpoint: "https://dashscope.aliyuncs.com/api/v1".into(),
            api_key: String::new(),
            cloud_consent: false,
        }
    }
}
impl FiletransConfig {
    pub fn validate(&self) -> Result<(), String> {
        self.validate_connection()?;
        if !self.cloud_consent {
            return Err("请先同意将录音上传至百炼云端".into());
        }
        Ok(())
    }

    fn validate_connection(&self) -> Result<(), String> {
        let url = reqwest::Url::parse(self.endpoint.trim()).map_err(|_| "Filetrans 地址无效")?;
        if url.scheme() != "https"
            && !(url.scheme() == "http"
                && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "::1")))
        {
            return Err("Filetrans 地址须使用 HTTPS（本机测试地址除外）".into());
        }
        if url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("Filetrans 地址不得包含凭证、查询或片段".into());
        }
        if self.api_key.trim().is_empty() {
            return Err("请填写独立的 Filetrans API Key".into());
        }
        Ok(())
    }
}

#[tauri::command]
pub fn save_bailian_filetrans_config<R: Runtime>(
    app: AppHandle<R>,
    config: FiletransConfig,
) -> Result<(), String> {
    // Revoking cloud consent must itself remain saveable.
    config.validate_connection()?;
    let mut stored = super::meeting_api::load_config(&app)?;
    stored.filetrans = Some(config);
    super::meeting_api::persist_config(&app, &stored)
}

pub struct FiletransResult {
    /// Text and recording-relative begin/end milliseconds.
    pub sentences: Vec<(String, f64, f64)>,
    pub duration_seconds: f64,
}

async fn cancellable<T>(
    cancel: &AtomicBool,
    work: impl Future<Output = Result<T, String>>,
) -> Result<T, String> {
    tokio::pin!(work);
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("已取消重新转写；原转写已保留（已提交的云端任务可能继续计费）".into());
        }
        tokio::select! {
            result = &mut work => return result,
            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
        }
    }
}

async fn response_json(response: Response) -> Result<Value, String> {
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "百炼请求失败（HTTP {}）；原转写已保留",
            status.as_u16()
        ));
    }
    // Never include remote bodies/URLs or bearer credentials in diagnostics.
    response
        .json()
        .await
        .map_err(|_| "百炼返回的 JSON 无效；原转写已保留".into())
}
async fn request_json(
    cancel: &AtomicBool,
    request: reqwest::RequestBuilder,
) -> Result<Value, String> {
    cancellable(cancel, async {
        response_json(
            request
                .send()
                .await
                .map_err(|_| "百炼连接失败或超时；原转写已保留")?,
        )
        .await
    })
    .await
}
fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("百炼响应缺少 {}", key))
}

fn validate_transfer_url(raw: &str) -> Result<(), String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "百炼返回的传输地址无效")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    if (url.scheme() != "https" && !(url.scheme() == "http" && local))
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("百炼返回的传输地址必须使用安全 HTTPS".into());
    }
    Ok(())
}

/// Encode without loading the recording into RAM. A temp directory removes partial output on all exits.
async fn compact_audio(path: &Path, cancel: &AtomicBool, output: &Path) -> Result<f64, String> {
    let ffmpeg = crate::audio::ffmpeg::find_ffmpeg_path().ok_or("未找到 FFmpeg，无法准备长录音")?;
    let mut command = tokio::process::Command::new(ffmpeg);
    command
        .args(["-nostdin", "-v", "error", "-y", "-i"])
        .arg(path)
        .args([
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "aac",
            "-b:a",
            "48k",
            "-progress",
            "pipe:1",
            "-nostats",
        ])
        .arg(output)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command.spawn().map_err(|_| "无法启动 FFmpeg")?;
    let stdout = child.stdout.take().ok_or("无法读取音频转换进度")?;
    let mut lines = BufReader::new(stdout).lines();
    let mut seconds = 0.0f64;
    let result = cancellable(cancel, async {
        while let Some(line) = lines
            .next_line()
            .await
            .map_err(|_| "读取音频转换进度失败")?
        {
            if let Some(raw) = line.strip_prefix("out_time_us=") {
                if let Ok(value) = raw.parse::<f64>() {
                    seconds = seconds.max(value / 1_000_000.0);
                }
                if seconds > MAX_SECONDS {
                    return Err("百炼 Filetrans 单次最长支持 12 小时，请先分段".into());
                }
            }
        }
        let status = child.wait().await.map_err(|_| "音频转换进程失败")?;
        if !status.success() || seconds <= 0.0 {
            return Err("音频转换失败或音频为空；原转写已保留".into());
        }
        Ok(seconds)
    })
    .await;
    if result.is_err() {
        let _ = child.kill().await;
    }
    result
}

fn upload_limit(data: &Value) -> u64 {
    let mut limit = data
        .get("max_file_size")
        .and_then(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok()))
        .unwrap_or(MAX_UPLOAD_BYTES)
        .min(MAX_UPLOAD_BYTES);
    if let Some(megabytes) = data
        .get("max_file_size_mb")
        .and_then(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok()))
    {
        limit = limit.min(megabytes.saturating_mul(1024 * 1024));
    }
    // The signed policy may impose a lower content-length-range than the documented cap.
    if let Some(encoded) = data.get("policy").and_then(Value::as_str) {
        let mut bits = 0u32;
        let mut count = 0;
        let mut decoded = Vec::new();
        for byte in encoded.bytes().take(65536) {
            let digit = match byte {
                b'A'..=b'Z' => byte - b'A',
                b'a'..=b'z' => byte - b'a' + 26,
                b'0'..=b'9' => byte - b'0' + 52,
                b'+' | b'-' => 62,
                b'/' | b'_' => 63,
                _ => continue,
            };
            bits = (bits << 6) | digit as u32;
            count += 6;
            if count >= 8 {
                count -= 8;
                decoded.push((bits >> count) as u8);
                bits &= (1 << count) - 1;
            }
        }
        if let Ok(policy) = serde_json::from_slice::<Value>(&decoded) {
            if let Some(conditions) = policy.get("conditions").and_then(Value::as_array) {
                for condition in conditions {
                    if condition.get(0).and_then(Value::as_str) == Some("content-length-range") {
                        if let Some(max) = condition.get(2).and_then(Value::as_u64) {
                            limit = limit.min(max);
                        }
                    }
                }
            }
        }
    }
    limit
}

pub async fn transcribe(
    config: &FiletransConfig,
    path: &Path,
    language: Option<&str>,
    cancel: &AtomicBool,
    progress: impl Fn(&str, u32, &str),
) -> Result<FiletransResult, String> {
    config.validate()?;
    submission_parameters(language)?;
    let size = tokio::fs::metadata(path)
        .await
        .map_err(|_| "无法读取录音文件")?
        .len();
    if size == 0 || size > MAX_SOURCE_BYTES {
        return Err("百炼 Filetrans 录音须非空且不超过 2GB；请先分段".into());
    }
    progress("preparing", 5, "正在本地压缩录音，准备云端转写…");
    let temp = tempfile::tempdir().map_err(|_| "无法创建音频临时目录")?;
    let compact = temp.path().join("meeting.m4a");
    let duration_seconds = compact_audio(path, cancel, &compact).await?;
    transcribe_prepared(
        config,
        &compact,
        duration_seconds,
        language,
        cancel,
        progress,
    )
    .await
}

async fn transcribe_prepared(
    config: &FiletransConfig,
    compact: &Path,
    duration_seconds: f64,
    language: Option<&str>,
    cancel: &AtomicBool,
    progress: impl Fn(&str, u32, &str),
) -> Result<FiletransResult, String> {
    let http = Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(1800))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法建立百炼连接")?;
    let endpoint = config.endpoint.trim().trim_end_matches('/');
    let policy = request_json(
        cancel,
        http.get(format!("{endpoint}/uploads"))
            .bearer_auth(config.api_key.trim())
            .query(&[("action", "getPolicy"), ("model", MODEL)]),
    )
    .await?;
    let data = policy.get("data").ok_or("百炼未返回上传凭证")?;
    let size = tokio::fs::metadata(&compact)
        .await
        .map_err(|_| "无法读取压缩音频")?
        .len();
    if size == 0 || size > upload_limit(data) {
        return Err("压缩后的录音仍超过百炼临时上传限制，请先分段；原转写已保留".into());
    }
    let key = format!(
        "{}/{}.m4a",
        field(data, "upload_dir")?.trim_end_matches('/'),
        uuid::Uuid::new_v4()
    );
    let mut form = multipart::Form::new()
        .text("key", key.clone())
        .text("success_action_status", "200");
    for (name, source) in [
        ("OSSAccessKeyId", "oss_access_key_id"),
        ("Signature", "signature"),
        ("policy", "policy"),
        ("x-oss-object-acl", "x_oss_object_acl"),
        ("x-oss-forbid-overwrite", "x_oss_forbid_overwrite"),
    ] {
        form = form.text(name, field(data, source)?.to_owned());
    }
    let file = tokio::fs::File::open(&compact)
        .await
        .map_err(|_| "无法打开压缩音频")?;
    let body = reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(file));
    form = form.part(
        "file",
        multipart::Part::stream_with_length(body, size)
            .file_name("meeting.m4a")
            .mime_str("audio/mp4")
            .map_err(|_| "无法构造上传文件")?,
    );
    progress("uploading", 20, "正在将录音上传至百炼云端…");
    cancellable(cancel, async {
        validate_transfer_url(field(data, "upload_host")?)?;
        let response = http
            .post(field(data, "upload_host")?)
            .multipart(form)
            .send()
            .await
            .map_err(|_| "录音上传失败或超时")?;
        if !response.status().is_success() {
            return Err(format!(
                "录音上传失败（HTTP {}）",
                response.status().as_u16()
            ));
        }
        Ok(())
    })
    .await?;
    progress("transcribing", 35, "已上传，正在等待百炼完整录音转写…");
    let submitted = request_json(cancel, http.post(format!("{endpoint}/services/audio/asr/transcription")).bearer_auth(config.api_key.trim())
        .header("X-DashScope-Async", "enable").header("X-DashScope-OssResourceResolve", "enable")
        .json(&json!({"model":MODEL,"input":{"file_urls":[format!("oss://{key}")]},"parameters":submission_parameters(language)?}))).await?;
    let task = field(
        submitted.get("output").ok_or("百炼未返回转写任务")?,
        "task_id",
    )?;
    if !task
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err("百炼任务 ID 无效".into());
    }
    let deadline = tokio::time::Instant::now() + Duration::from_secs(24 * 3600);
    let result_url = loop {
        if tokio::time::Instant::now() >= deadline {
            return Err("百炼转写等待超过 24 小时；原转写已保留".into());
        }
        let status = request_json(
            cancel,
            http.get(format!("{endpoint}/tasks/{task}"))
                .bearer_auth(config.api_key.trim())
                .timeout(Duration::from_secs(60)),
        )
        .await?;
        let output = status.get("output").ok_or("百炼未返回任务状态")?;
        match field(output, "task_status")? {
            "PENDING" | "RUNNING" => {
                cancellable(cancel, async {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    Ok(())
                })
                .await?
            }
            "SUCCEEDED" => {
                let results = output
                    .get("results")
                    .and_then(Value::as_array)
                    .filter(|a| a.len() == 1)
                    .ok_or("百炼子任务结果不完整")?;
                if field(&results[0], "subtask_status")? != "SUCCEEDED" {
                    return Err("百炼录音转写子任务失败；原转写已保留".into());
                }
                break field(&results[0], "transcription_url")?.to_owned();
            }
            _ => return Err("百炼录音转写任务失败或已取消；原转写已保留".into()),
        }
    };
    progress("downloading", 75, "正在下载并校验转写结果…");
    validate_transfer_url(&result_url)?;
    // Signed result URL is used without the API authorization header.
    let result = request_json(
        cancel,
        http.get(result_url).timeout(Duration::from_secs(120)),
    )
    .await?;
    let sentences = parse_sentences(&result, duration_seconds)?;
    Ok(FiletransResult {
        sentences,
        duration_seconds,
    })
}

fn parse_sentences(value: &Value, duration: f64) -> Result<Vec<(String, f64, f64)>, String> {
    let invalid = || "百炼返回空结果或无效发言时间戳；原转写已保留".to_string();
    let tracks = value
        .get("transcripts")
        .and_then(Value::as_array)
        .ok_or_else(invalid)?;
    let mut sentences = Vec::new();
    for track in tracks {
        let entries = track
            .get("sentences")
            .and_then(Value::as_array)
            .ok_or_else(invalid)?;
        for entry in entries {
            let text = field(entry, "text")?.trim();
            let start = entry
                .get("begin_time")
                .and_then(Value::as_f64)
                .ok_or_else(invalid)?;
            let end = entry
                .get("end_time")
                .and_then(Value::as_f64)
                .ok_or_else(invalid)?;
            if text.is_empty()
                || !start.is_finite()
                || !end.is_finite()
                || start < 0.0
                || end <= start
                || end > (duration + 1.0) * 1000.0
            {
                return Err(invalid());
            }
            sentences.push((text.to_owned(), start, end));
        }
    }
    sentences.sort_by(|a, b| a.1.total_cmp(&b.1));
    if sentences.is_empty() {
        return Err(invalid());
    }
    Ok(sentences)
}

fn submission_parameters(language: Option<&str>) -> Result<Value, String> {
    match language
        .map(str::trim)
        .filter(|language| !language.is_empty() && *language != "auto")
    {
        Some("auto-translate") => {
            Err("百炼文件转写不支持自动翻译，请选择自动检测或指定录音语言".into())
        }
        Some(language) => Ok(json!({"language_hints":[language]})),
        None => Ok(json!({})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn old_configs_default_without_consent() {
        let config: FiletransConfig = serde_json::from_value(json!({})).unwrap();
        assert!(!config.cloud_consent);
        assert!(config.validate().is_err());
        assert_eq!(serde_json::to_value(config).unwrap()["apiKey"], "");
    }
    #[test]
    fn language_hint_is_explicit_and_translation_is_rejected() {
        assert_eq!(submission_parameters(None).unwrap(), json!({}));
        assert_eq!(submission_parameters(Some("auto")).unwrap(), json!({}));
        assert_eq!(
            submission_parameters(Some("zh")).unwrap(),
            json!({"language_hints":["zh"]})
        );
        assert!(submission_parameters(Some("auto-translate")).is_err());
    }
    #[test]
    fn consent_can_be_revoked_and_transfer_urls_cannot_downgrade() {
        let mut config = FiletransConfig {
            api_key: "secret".into(),
            ..Default::default()
        };
        assert!(config.validate_connection().is_ok());
        assert!(config.validate().is_err());
        config.cloud_consent = true;
        assert!(config.validate().is_ok());
        assert!(validate_transfer_url("http://example.com/file").is_err());
        assert!(validate_transfer_url("https://user:password@example.com/file").is_err());
        assert!(validate_transfer_url("https://example.com/result?signature=private").is_ok());
        assert!(validate_transfer_url("http://127.0.0.1:1234/result").is_ok());
    }
    #[test]
    fn result_keeps_millisecond_offsets_and_rejects_bad_results() {
        let value = json!({"transcripts":[{"sentences":[{"text":" 第二句 ","begin_time":7200000,"end_time":7201500},{"text":"第一句","begin_time":100,"end_time":900}]}]});
        let parsed = parse_sentences(&value, 7202.0).unwrap();
        assert_eq!(parsed[1], ("第二句".into(), 7200000.0, 7201500.0));
        assert!(parse_sentences(&value, 10.0).is_err());
        assert!(parse_sentences(&json!({"transcripts":[]}), 10.0).is_err());
        assert!(parse_sentences(
            &json!({"transcripts":[{"sentences":[{"text":"x","begin_time":900,"end_time":100}]}]}),
            10.0
        )
        .is_err());
    }
    #[test]
    fn upload_limit_obeys_server_limit() {
        assert_eq!(
            upload_limit(&json!({"max_file_size_mb":"10"})),
            10 * 1024 * 1024
        );
        assert_eq!(
            upload_limit(&json!({"max_file_size_mb":2})),
            2 * 1024 * 1024
        );
        assert_eq!(upload_limit(&json!({"max_file_size":12345})), 12345);
        // {"conditions":[["content-length-range",0,100]]}
        assert_eq!(
            upload_limit(
                &json!({"policy":"eyJjb25kaXRpb25zIjpbWyJjb250ZW50LWxlbmd0aC1yYW5nZSIsMCwxMDBdXX0="})
            ),
            100
        );
    }
    #[tokio::test]
    async fn cancellation_interrupts_pending_io() {
        let cancel = std::sync::Arc::new(AtomicBool::new(false));
        let signal = cancel.clone();
        let trigger = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            signal.store(true, Ordering::SeqCst);
        });
        let result: Result<(), String> = tokio::time::timeout(
            Duration::from_secs(1),
            cancellable(&cancel, std::future::pending()),
        )
        .await
        .unwrap();
        assert!(result.unwrap_err().contains("已取消"));
        trigger.await.unwrap();
    }

    #[tokio::test]
    async fn http_failure_redacts_remote_body_and_keeps_input() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let config = FiletransConfig {
            endpoint: format!("http://{}/api/v1", listener.local_addr().unwrap()),
            api_key: "mock-secret".into(),
            cloud_consent: true,
        };
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = [0u8; 4096];
            socket.read(&mut buffer).await.unwrap();
            socket.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 11\r\nConnection: close\r\n\r\nmock-secret").await.unwrap();
        });
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("audio.m4a");
        let previous = temp.path().join("transcripts.json");
        std::fs::write(&input, b"audio").unwrap();
        std::fs::write(&previous, b"existing transcript").unwrap();
        let error = match tokio::time::timeout(
            Duration::from_secs(5),
            transcribe_prepared(
                &config,
                &input,
                2.0,
                None,
                &AtomicBool::new(false),
                |_, _, _| {},
            ),
        )
        .await
        .unwrap()
        {
            Ok(_) => panic!("HTTP failure unexpectedly succeeded"),
            Err(error) => error,
        };
        assert!(error.contains("403"));
        assert!(!error.contains("mock-secret"));
        assert_eq!(std::fs::read(previous).unwrap(), b"existing transcript");
        assert_eq!(std::fs::read(input).unwrap(), b"audio");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn mock_http_upload_submit_poll_download() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server_base = base.clone();
        let server = tokio::spawn(async move {
            for step in 0..6 {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut bytes = Vec::new();
                let header_end = loop {
                    let mut buffer = [0u8; 4096];
                    let read = stream.read(&mut buffer).await.unwrap();
                    assert!(read > 0);
                    bytes.extend_from_slice(&buffer[..read]);
                    if let Some(offset) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        break offset + 4;
                    }
                };
                let header = String::from_utf8_lossy(&bytes[..header_end]).to_lowercase();
                let length: usize = header
                    .lines()
                    .find_map(|line| {
                        line.strip_prefix("content-length:")
                            .and_then(|s| s.trim().parse().ok())
                    })
                    .unwrap_or(0);
                while bytes.len() < header_end + length {
                    let mut buffer = [0u8; 4096];
                    let read = stream.read(&mut buffer).await.unwrap();
                    assert!(read > 0);
                    bytes.extend_from_slice(&buffer[..read]);
                }
                let response = match step {
                    0 => {
                        assert!(header.starts_with("get /api/v1/uploads?"));
                        assert!(header.contains(MODEL));
                        json!({"data":{"upload_host":format!("{server_base}/oss"),"upload_dir":"test","oss_access_key_id":"id","signature":"sig","policy":"e30=","x_oss_object_acl":"private","x_oss_forbid_overwrite":"true","max_file_size":1024}})
                    }
                    1 => {
                        assert!(header.starts_with("post /oss "));
                        assert!(!header.contains("authorization:"));
                        assert!(String::from_utf8_lossy(&bytes[header_end..]).contains("audio payload"));
                        json!({})
                    }
                    2 => {
                        assert!(header.starts_with("post /api/v1/services/audio/asr/transcription "));
                        assert!(header.contains("x-dashscope-async: enable"));
                        assert!(header.contains("x-dashscope-ossresourceresolve: enable"));
                        let body: Value = serde_json::from_slice(&bytes[header_end..]).unwrap();
                        assert_eq!(body["model"], MODEL);
                        assert_eq!(body["parameters"], json!({}));
                        assert!(body["input"]["file_urls"][0].as_str().unwrap().starts_with("oss://test/"));
                        json!({"output":{"task_id":"mock-task","task_status":"PENDING"}})
                    }
                    3 => {
                        assert!(header.starts_with("get /api/v1/tasks/mock-task "));
                        json!({"output":{"task_status":"RUNNING"}})
                    }
                    4 => {
                        assert!(header.starts_with("get /api/v1/tasks/mock-task "));
                        json!({"output":{"task_status":"SUCCEEDED","results":[{"subtask_status":"SUCCEEDED","transcription_url":format!("{server_base}/result")} ]}})
                    }
                    _ => {
                        assert!(header.starts_with("get /result "));
                        assert!(!header.contains("authorization:"));
                        json!({"transcripts":[{"sentences":[{"text":"完整转写","begin_time":500,"end_time":1500}]}]})
                    }
                }.to_string();
                let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", response.len(), response);
                stream.write_all(reply.as_bytes()).await.unwrap();
            }
        });
        let temp = tempfile::tempdir().unwrap();
        let audio = temp.path().join("audio.m4a");
        tokio::fs::write(&audio, b"audio payload").await.unwrap();
        let config = FiletransConfig {
            endpoint: format!("{base}/api/v1"),
            api_key: "mock-secret".into(),
            cloud_consent: true,
        };
        let result = tokio::time::timeout(
            Duration::from_secs(10),
            transcribe_prepared(
                &config,
                &audio,
                2.0,
                None,
                &AtomicBool::new(false),
                |_, _, _| {},
            ),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(result.sentences, vec![("完整转写".into(), 500.0, 1500.0)]);
        server.await.unwrap();
    }
}
