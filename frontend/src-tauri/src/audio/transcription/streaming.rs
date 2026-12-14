//! Best-effort live previews; the ordinary transcription worker owns saved text.
use super::meeting_api::{self, MeetingApiConfig};
use crate::state::AppState;
use futures_util::StreamExt;
use serde::Serialize;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, LazyLock, Mutex,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::sync::{watch, OwnedMutexGuard};
use tokio_util::sync::CancellationToken;

static HUB: LazyLock<Mutex<Option<Publisher>>> = LazyLock::new(|| Mutex::new(None));
static INFERENCE_GATE: LazyLock<Arc<tokio::sync::Mutex<()>>> =
    LazyLock::new(|| Arc::new(tokio::sync::Mutex::new(())));
static FINALS_PENDING: AtomicUsize = AtomicUsize::new(0);

#[derive(Clone)]
struct Snapshot {
    audio: Vec<f32>,
    start: f64,
    end: f64,
    cancelled: CancellationToken,
}
struct Publisher {
    session: String,
    sender: watch::Sender<Option<Snapshot>>,
    utterance: Option<u64>,
    cancellation: CancellationToken,
}

pub(crate) fn enabled() -> bool {
    HUB.lock().map(|hub| hub.is_some()).unwrap_or(false)
}

/// A watch channel retains only the newest audio snapshot, never a growing queue.
pub(crate) fn offer(audio: Vec<f32>, start: f64, end: f64, utterance: u64) {
    if let Ok(mut hub) = HUB.lock() {
        if let Some(publisher) = hub.as_mut() {
            if publisher.utterance != Some(utterance) {
                publisher.cancellation.cancel();
                publisher.cancellation = CancellationToken::new();
                publisher.utterance = Some(utterance);
            }
            publisher.sender.send_replace(Some(Snapshot {
                audio,
                start,
                end,
                cancelled: publisher.cancellation.clone(),
            }));
        }
    }
}

pub(crate) fn clear() {
    if let Ok(mut hub) = HUB.lock() {
        if let Some(publisher) = hub.as_mut() {
            publisher.cancellation.cancel();
            publisher.utterance = None;
            publisher.sender.send_replace(None);
        }
    }
}

struct PendingFinal;
impl Drop for PendingFinal {
    fn drop(&mut self) {
        FINALS_PENDING.fetch_sub(1, Ordering::SeqCst);
    }
}
pub(crate) struct FinalPriority {
    _guard: OwnedMutexGuard<()>,
    _pending: PendingFinal,
}
pub(crate) async fn final_priority() -> FinalPriority {
    FINALS_PENDING.fetch_add(1, Ordering::SeqCst);
    let pending = PendingFinal;
    FinalPriority {
        _guard: INFERENCE_GATE.clone().lock_owned().await,
        _pending: pending,
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewEvent<'a> {
    session_id: &'a str,
    revision: u64,
    text: &'a str,
    kind: &'a str,
    audio_start_time: f64,
    audio_end_time: f64,
}

/// A fresh decode replays an utterance from its beginning. Keep the previous
/// hypothesis visible until the new decode catches up, or completes a revision.
#[derive(Default)]
struct VisiblePreview {
    start: Option<f64>,
    text: String,
}
impl VisiblePreview {
    fn begin(&mut self, start: f64) -> bool {
        if self.start == Some(start) {
            return false;
        }
        let had_text = !self.text.is_empty();
        self.start = Some(start);
        self.text.clear();
        had_text
    }
    fn reset(&mut self) {
        self.start = None;
        self.text.clear();
    }
    fn update(&mut self, text: &str, complete: bool) -> bool {
        if text == self.text
            || (!complete && (text.is_empty() || text.chars().count() < self.text.chars().count()))
        {
            return false;
        }
        self.text.clear();
        self.text.push_str(text);
        true
    }
}

fn emit<R: Runtime>(
    app: &AppHandle<R>,
    session: &str,
    revision: &mut u64,
    text: &str,
    kind: &str,
    start: f64,
    end: f64,
) {
    *revision += 1;
    let _ = app.emit(
        "transcription-preview",
        PreviewEvent {
            session_id: session,
            revision: *revision,
            text,
            kind,
            audio_start_time: start,
            audio_end_time: end,
        },
    );
}

/// Decode SSE using bytes so network splits cannot corrupt a Chinese character.
#[derive(Default)]
struct SseDecoder {
    pending: Vec<u8>,
}
impl SseDecoder {
    fn push(&mut self, bytes: &[u8]) -> Result<Vec<serde_json::Value>, String> {
        self.pending.extend_from_slice(bytes);
        if self.pending.len() > 256 * 1024 {
            return Err("流式响应超过大小限制".into());
        }
        let mut result = Vec::new();
        while let Some(end) = self.pending.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = self.pending.drain(..=end).collect();
            let line = std::str::from_utf8(&line)
                .map_err(|_| "流式响应编码无效")?
                .trim();
            if let Some(data) = line.strip_prefix("data:") {
                if data.trim() != "[DONE]" {
                    result.push(serde_json::from_str(data.trim()).map_err(|_| "流式响应格式无效")?);
                }
            }
        }
        Ok(result)
    }
}

pub(crate) struct PreviewSession {
    session: String,
    stop: CancellationToken,
    task: Option<tokio::task::JoinHandle<()>>,
    endpoint: Option<String>,
}
impl Drop for PreviewSession {
    fn drop(&mut self) {
        self.stop.cancel();
        if let Ok(mut hub) = HUB.lock() {
            if hub
                .as_ref()
                .is_some_and(|publisher| publisher.session == self.session)
            {
                if let Some(publisher) = hub.take() {
                    publisher.cancellation.cancel();
                }
            }
        }
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}
impl PreviewSession {
    pub(crate) async fn finish(mut self) {
        if let Ok(mut hub) = HUB.lock() {
            if hub
                .as_ref()
                .is_some_and(|publisher| publisher.session == self.session)
            {
                if let Some(publisher) = hub.take() {
                    publisher.cancellation.cancel();
                }
            }
        }
        self.stop.cancel();
        if let Some(task) = self.task.take() {
            let _ = task.await;
        }
        let Some(endpoint) = self.endpoint.as_deref() else {
            return;
        };
        // A disconnected Python generator stops on its next token. Wait for its
        // acknowledgement before the existing automatic model-unload path runs.
        let Ok(client) = meeting_api::client() else {
            return;
        };
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(12);
        while tokio::time::Instant::now() < deadline {
            let response = client
                .get(health_url(endpoint))
                .timeout(std::time::Duration::from_secs(2))
                .send()
                .await;
            if let Ok(response) = response {
                if let Ok(value) = response.json::<serde_json::Value>().await {
                    if value
                        .get("activeStreamingRequests")
                        .and_then(|v| v.as_u64())
                        == Some(0)
                    {
                        return;
                    }
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        log::warn!("流式预览仍在结束，本地服务将继续保护正在使用的模型");
    }
}

pub(crate) fn health_url(endpoint: &str) -> String {
    let mut url = reqwest::Url::parse(endpoint).expect("validated meeting endpoint");
    url.set_path("/health");
    url.to_string()
}

pub(crate) async fn start<R: Runtime>(app: &AppHandle<R>) -> Option<PreviewSession> {
    let config = meeting_api::load_config(app).ok()?;
    let (provider, model): (String, String) =
        sqlx::query_as("SELECT provider, model FROM transcript_settings LIMIT 1")
            .fetch_optional(app.state::<AppState>().db_manager.pool())
            .await
            .ok()
            .flatten()?;
    let (backend, endpoint) = if builtin_preview_enabled(&config, &provider, &model) {
        let engine = crate::qwen_engine::commands::ensure_engine(app).ok()?;
        (PreviewBackend::Native(engine), None)
    } else if provider == "meeting-api"
        && config.output_mode == "streaming"
        && config.validate().is_ok()
    {
        (
            PreviewBackend::Service(config.clone()),
            Some(config.endpoint),
        )
    } else {
        return None;
    };
    let session = uuid::Uuid::new_v4().to_string();
    let (sender, receiver) = watch::channel(None);
    let stop = CancellationToken::new();
    if let Ok(mut hub) = HUB.lock() {
        if let Some(previous) = hub.take() {
            previous.cancellation.cancel();
        }
        *hub = Some(Publisher {
            session: session.clone(),
            sender,
            utterance: None,
            cancellation: CancellationToken::new(),
        });
    }
    let task = tokio::spawn(run(
        app.clone(),
        backend,
        session.clone(),
        receiver,
        stop.clone(),
    ));
    Some(PreviewSession {
        session,
        stop,
        task: Some(task),
        endpoint,
    })
}

fn builtin_preview_enabled(config: &MeetingApiConfig, provider: &str, model: &str) -> bool {
    provider == "qwen"
        && config.qwen_output_mode == "streaming"
        && crate::qwen_models::catalog::find_spec(model).is_some_and(|spec| spec.gpu_size.is_some())
}

enum PreviewBackend {
    Service(MeetingApiConfig),
    Native(Arc<crate::qwen_engine::engine::QwenEngine>),
}

async fn run<R: Runtime>(
    app: AppHandle<R>,
    backend: PreviewBackend,
    session: String,
    mut receiver: watch::Receiver<Option<Snapshot>>,
    stop: CancellationToken,
) {
    let mut revision = 0;
    emit(&app, &session, &mut revision, "", "start", 0.0, 0.0);
    let client = match &backend {
        PreviewBackend::Service(_) => match meeting_api::client() {
            Ok(client) => Some(client),
            Err(_) => return,
        },
        PreviewBackend::Native(_) => None,
    };
    let mut warned = false;
    let mut visible = VisiblePreview::default();
    loop {
        tokio::select! { _ = stop.cancelled() => break, changed = receiver.changed() => { if changed.is_err() { break; } } }
        let snapshot = receiver.borrow_and_update().clone();
        let Some(snapshot) = snapshot else {
            visible.reset();
            emit(&app, &session, &mut revision, "", "clear", 0.0, 0.0);
            continue;
        };
        if snapshot.cancelled.is_cancelled() {
            continue;
        }
        if FINALS_PENDING.load(Ordering::SeqCst) > 0 {
            continue;
        }
        let gate = tokio::select! { _ = stop.cancelled() => break, _ = snapshot.cancelled.cancelled() => continue, guard = INFERENCE_GATE.lock() => guard };
        if FINALS_PENDING.load(Ordering::SeqCst) > 0 {
            drop(gate);
            continue;
        }
        if visible.begin(snapshot.start) {
            emit(
                &app,
                &session,
                &mut revision,
                "",
                "clear",
                snapshot.start,
                snapshot.end,
            );
        }
        let mut update = |text: &str, complete: bool| {
            if !snapshot.cancelled.is_cancelled()
                && !stop.is_cancelled()
                && visible.update(text, complete)
            {
                emit(
                    &app,
                    &session,
                    &mut revision,
                    text,
                    if text.is_empty() { "clear" } else { "partial" },
                    snapshot.start,
                    snapshot.end,
                );
            }
        };
        let result = match &backend {
            PreviewBackend::Service(config) => {
                stream_snapshot(
                    client.as_ref().unwrap(),
                    config,
                    &snapshot,
                    &stop,
                    &mut update,
                )
                .await
            }
            PreviewBackend::Native(engine) => {
                // Drain the request even if this utterance ends while decoding.
                // A cancelled FIFO read must never become the next chunk's text.
                // The same model and gate serve previews and formal segments.
                match engine.transcribe(snapshot.audio.clone()).await {
                    Ok(text) => {
                        update(&text, true);
                        Ok(())
                    }
                    Err(error) => Err(error.to_string()),
                }
            }
        };
        drop(gate);
        if result.is_err() {
            visible.reset();
            emit(&app, &session, &mut revision, "", "clear", 0.0, 0.0);
        }
        if snapshot.cancelled.is_cancelled() {
            visible.reset();
            emit(&app, &session, &mut revision, "", "clear", 0.0, 0.0);
        }
        if result.is_err() && !stop.is_cancelled() && !snapshot.cancelled.is_cancelled() && !warned
        {
            warned = true;
            let _ = app.emit(
                "transcription-preview-warning",
                match &backend {
                    PreviewBackend::Service(_) => {
                        "增量预览暂不可用，正式转写仍会继续；请检查本机服务。"
                    }
                    PreviewBackend::Native(_) => {
                        "实时预览未完成，请检查 GPU 状态；正式文字以停顿转写结果为准。"
                    }
                },
            );
        }
        if result.is_err() && matches!(&backend, PreviewBackend::Native(_)) {
            // Do not keep retrying previews against a failed shared GPU session.
            // Formal transcription can reload it and continue on the next pause.
            break;
        }
    }
    if let Ok(mut hub) = HUB.lock() {
        if hub
            .as_ref()
            .is_some_and(|publisher| publisher.session == session)
        {
            if let Some(publisher) = hub.take() {
                publisher.cancellation.cancel();
            }
        }
    }
    emit(&app, &session, &mut revision, "", "clear", 0.0, 0.0);
}

#[cfg(test)]
#[path = "streaming_tests.rs"]
mod integration_tests;

async fn stream_snapshot(
    client: &reqwest::Client,
    config: &MeetingApiConfig,
    snapshot: &Snapshot,
    stop: &CancellationToken,
    mut on_text: impl FnMut(&str, bool),
) -> Result<(), String> {
    let form = reqwest::multipart::Form::new()
        .text("model", config.model.clone())
        .part(
            "file",
            reqwest::multipart::Part::bytes(meeting_api::wav_bytes(&snapshot.audio))
                .file_name("preview.wav")
                .mime_str("audio/wav")
                .map_err(|e| e.to_string())?,
        );
    let request = client
        .post(meeting_api::route(
            &config.endpoint,
            "audio/transcriptions/stream",
        ))
        .multipart(form);
    let response = tokio::select! { _ = stop.cancelled() => return Ok(()), _ = snapshot.cancelled.cancelled() => return Ok(()), response = request.send() => response.map_err(|_| "无法连接流式服务")? };
    if !response.status().is_success() {
        return Err("流式服务拒绝请求".into());
    }
    let mut bytes = response.bytes_stream();
    let mut decoder = SseDecoder::default();
    loop {
        let next = tokio::select! { _ = stop.cancelled() => return Ok(()), _ = snapshot.cancelled.cancelled() => return Ok(()), next = bytes.next() => next };
        let Some(next) = next else {
            return Err("流式响应意外结束".into());
        };
        for value in decoder.push(&next.map_err(|_| "流式响应连接中断")?)? {
            if value.get("error").is_some() {
                return Err("流式识别失败".into());
            }
            let complete = value.get("done").and_then(|v| v.as_bool()) == Some(true);
            if let Some(text) = value.get("text").and_then(|v| v.as_str()) {
                on_text(text, complete);
            }
            if complete {
                return Ok(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn repeated_decodes_do_not_erase_or_replay_the_visible_prefix() {
        let mut visible = VisiblePreview::default();
        assert!(!visible.begin(1.0));
        assert!(visible.update("今天讨论项目进度", false));
        assert!(!visible.begin(1.0));
        for text in ["", "今", "今天讨论", "今天讨论项目进度"] {
            assert!(!visible.update(text, false));
            assert_eq!(visible.text, "今天讨论项目进度");
        }
        assert!(visible.update("今天讨论项目进度和计划", false));
        assert_eq!(visible.text, "今天讨论项目进度和计划");
    }
    #[test]
    fn complete_decode_can_correct_or_shorten_the_hypothesis() {
        let mut visible = VisiblePreview::default();
        visible.begin(0.0);
        visible.update("今天讨论项目项目的进度", false);
        assert!(!visible.update("今天讨论项目进度", false));
        assert!(visible.update("今天讨论项目进度", true));
        assert_eq!(visible.text, "今天讨论项目进度");
        assert!(visible.update("今天讨论新项目进度", false));
        assert!(visible.update("", true));
        assert_eq!(visible.text, "");
    }
    #[test]
    fn new_audio_window_and_lifecycle_reset_allow_short_new_speech() {
        let mut visible = VisiblePreview::default();
        visible.begin(0.0);
        visible.update("上一段较长的语音", true);
        assert!(visible.begin(12.0));
        assert!(visible.update("新", false));
        visible.reset();
        assert!(!visible.begin(15.0));
        assert!(visible.update("嗯", false));
        // Compare characters, not UTF-8 byte counts.
        assert!(visible.update("OK", false));
    }
    #[test]
    fn sse_accepts_split_utf8_and_multiple_events_without_loss() {
        let input = "data: {\"text\":\"中文\",\"done\":false}\r\n\r\ndata: {\"text\":\"中文结果\",\"done\":true}\n\n".as_bytes();
        let mut decoder = SseDecoder::default();
        let mut events = vec![];
        for byte in input {
            events.extend(decoder.push(&[*byte]).unwrap());
        }
        assert_eq!(events.len(), 2);
        assert_eq!(events[1]["text"], "中文结果");
        assert_eq!(events[1]["done"], true);
    }
    #[test]
    fn sse_rejects_invalid_and_unbounded_frames() {
        assert!(SseDecoder::default().push(b"data: no-json\n").is_err());
        assert!(SseDecoder::default()
            .push(&vec![b'x'; 256 * 1024 + 1])
            .is_err());
    }
}
