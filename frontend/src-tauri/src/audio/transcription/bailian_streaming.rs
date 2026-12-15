//! Persistent duplex ASR. Each mixed window is uploaded once; partials are ephemeral.
use super::meeting_api::{self, MeetingApiConfig};
use super::live_speakers::{LiveSpeakers, SentAudio};
use crate::{audio::AudioChunk, state::AppState};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    sync::mpsc::UnboundedReceiver,
    time::{timeout, Instant},
};
use tokio_tungstenite::{
    tungstenite::{client::IntoClientRequest, Message},
    WebSocketStream,
};

pub(crate) const MODEL: &str = "qwen-audio-3.1-asr-flash-streaming";
static SEQUENCE: AtomicU64 = AtomicU64::new(1_000_000_000);
const NETWORK_TIMEOUT: Duration = Duration::from_secs(10);

pub(crate) fn validate_config(config: &MeetingApiConfig) -> Result<(), String> {
    let url =
        reqwest::Url::parse(config.endpoint.trim()).map_err(|_| "请输入有效的实时转写地址")?;
    if config.mode != "online"
        || url.scheme() != "wss"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/api-ws/v1/inference"
    {
        return Err("百炼实时转写须使用 wss://服务域名/api-ws/v1/inference，并选择联网模式".into());
    }
    if config.model != MODEL {
        return Err(format!("百炼实时模型须为 {}", MODEL));
    }
    if config.api_key.trim().is_empty() || config.api_key.contains(['\r', '\n']) {
        return Err("请填写有效的百炼 API 密钥".into());
    }
    if !config.cloud_consent {
        return Err("请先确认允许向百炼发送会议音频".into());
    }
    Ok(())
}

pub(crate) async fn selected_config<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Option<MeetingApiConfig>, String> {
    let state = app.state::<AppState>();
    let provider: Option<String> =
        sqlx::query_scalar("SELECT provider FROM transcript_settings LIMIT 1")
            .fetch_optional(state.db_manager.pool())
            .await
            .map_err(|_| "读取转写配置失败")?;
    if provider.as_deref() != Some("meeting-api") {
        return Ok(None);
    }
    let config = meeting_api::load_config(app)?;
    if config.protocol != "bailian-streaming" {
        return Ok(None);
    }
    config.validate()?;
    Ok(Some(config))
}

#[derive(Debug, Clone, PartialEq)]
enum Output {
    Partial { text: String, start: f64, end: f64, fixed: String },
    Final { text: String, start: f64, end: f64, speaker: Option<String>, words: Vec<Value>, stash:String },
    Clear,
}

#[derive(Default)]
struct Results {
    finals: HashSet<u64>,
}
impl Results {
    fn parse(&mut self, value: &Value, offset: f64, sent: f64) -> Result<Option<Output>, String> {
        let Some(sentence) = value.pointer("/payload/output/sentence") else {
            return Ok(None);
        };
        if sentence.get("heartbeat").and_then(Value::as_bool) == Some(true) {
            return Ok(None);
        }
        let text = sentence
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if text.is_empty() {
            return Ok(None);
        }
        let start = sentence
            .get("begin_time")
            .and_then(Value::as_f64)
            .ok_or("实时结果缺少开始时间")?
            / 1000.0;
        let final_result = sentence.get("sentence_end").and_then(Value::as_bool) == Some(true);
        let end = sentence
            .get("end_time")
            .and_then(Value::as_f64)
            .map(|n| n / 1000.0)
            .unwrap_or(sent);
        if !start.is_finite() || !end.is_finite() || start < 0.0 || end < start || end > sent + 1.0
        {
            return Err("实时识别返回了无效时间戳".into());
        }
        let tokens = sentence["words"].as_array().map(Vec::as_slice).unwrap_or_default();
        if final_result {
            let id = sentence
                .get("sentence_id")
                .and_then(Value::as_u64)
                .ok_or("实时结果缺少句子编号")?;
            if !self.finals.insert(id) {
                return Ok(None);
            }
            if self.finals.len() > 2048 {
                self.finals.retain(|old| *old >= id.saturating_sub(1024));
            }
            Ok(Some(Output::Final {
                stash: sentence["stash"]["text"].as_str().or_else(||sentence["stash"].as_str()).unwrap_or_default().to_owned(),
                words: tokens.iter().filter_map(|word| {
                    let begin = word["begin_time"].as_f64()? / 1000.0;
                    let finish = word["end_time"].as_f64()? / 1000.0;
                    if begin < start || finish < begin || finish > end {return None;}
                    Some(json!({"text":format!("{}{}",word["text"].as_str()?,word["punctuation"].as_str().unwrap_or_default()),"start":offset+begin,"end":offset+finish}))
                }).collect(),
                speaker: None,
                text: text.into(),
                start: offset + start,
                end: offset + end,
            }))
        } else {
            Ok(Some(Output::Partial {
                fixed: tokens.iter().take_while(|word|word["fixed"]==true).map(|word|format!("{}{}",word["text"].as_str().unwrap_or_default(),word["punctuation"].as_str().unwrap_or_default())).collect(),
                text: text.into(),
                start: offset + start,
                end: offset + end,
            }))
        }
    }
}

fn event(value: &Value) -> &str {
    value
        .pointer("/header/event")
        .and_then(Value::as_str)
        .unwrap_or("")
}

fn warning_payload(message: &str) -> Value {
    // 'active' errors trigger the existing recording-stop UI. A recoverable
    // transport problem must leave capture and local saving active.
    json!({"error":message,"userMessage":message,"actionable":false,"phase":"streaming"})
}
fn pcm(samples: &[f32]) -> Vec<u8> {
    samples
        .iter()
        .flat_map(|sample| {
            let sample = if sample.is_finite() {
                sample.clamp(-1.0, 1.0)
            } else {
                0.0
            };
            ((sample * 32767.0) as i16).to_le_bytes()
        })
        .collect()
}

async fn send<S: AsyncRead + AsyncWrite + Unpin>(
    ws: &mut WebSocketStream<S>,
    message: Message,
) -> Result<(), String> {
    timeout(NETWORK_TIMEOUT, ws.send(message))
        .await
        .map_err(|_| "实时转写发送超时")?
        .map_err(|_| "实时转写连接中断".into())
}

/// Returns true only after the input has closed AND the server acknowledged all finals.
fn vocabulary(endpoint:&str, hints:Option<&str>) -> Value {
    let Ok(url)=reqwest::Url::parse(endpoint) else {return json!({})};
    if url.scheme()!="wss" || !matches!(url.host_str(),Some("dashscope.aliyuncs.com"|"dashscope-intl.aliyuncs.com")) {return json!({});}
    if let Some(payload) = hints.and_then(|raw| raw.strip_prefix("sj-v2:")) {
        let Ok((target, entries)) = serde_json::from_str::<(String, Vec<(String, u8)>)>(payload) else {
            return json!({});
        };
        if target != endpoint || entries.len() > 200 {
            return json!({});
        }
        let mut terms = serde_json::Map::new();
        for (word, weight) in entries {
            let word = word.trim();
            if !word.is_empty() && word.chars().count() <= 30 && (1..=5).contains(&weight) {
                terms.entry(word.to_owned()).or_insert(json!(weight));
            }
        }
        return Value::Object(terms);
    }
    let mut seen=HashSet::new();
    let entries:serde_json::Map<String,Value>=hints.unwrap_or_default().split(['\n',',','，','、']).map(str::trim)
        .filter(|word|!word.is_empty() && word.chars().count()<=30 && seen.insert(*word)).take(200)
        .map(|word|(word.to_owned(),json!(3))).collect();
    Value::Object(entries)
}

async fn connection<S: AsyncRead + AsyncWrite + Unpin>(
    mut ws: WebSocketStream<S>,
    first: AudioChunk,
    rx: &mut tokio::sync::mpsc::Receiver<AudioChunk>,
    language: Option<&str>,
    mut speakers: Option<&mut LiveSpeakers>,
    hotwords: &Value,
    mut output: impl FnMut(Output),
) -> Result<bool, String> {
    let task = uuid::Uuid::new_v4().to_string();
    let mut parameters = json!({"format":"pcm", "sample_rate":first.sample_rate, "heartbeat":true});
    if hotwords.as_object().is_some_and(|entries|!entries.is_empty()) {parameters["vocabulary"]=hotwords.clone();}
    if let Some(language) = language.filter(|s| !matches!(*s, "auto" | "auto-translate")) {
        parameters["language_hints"] = json!([language]);
    }
    send(
        &mut ws,
        Message::Text(
            json!({"header":{"action":"run-task","task_id":task,"streaming":"duplex"},
        "payload":{"task_group":"audio","task":"asr","function":"recognition","model":MODEL,
        "parameters":parameters,"input":{}}})
            .to_string(),
        ),
    )
    .await?;
    timeout(Duration::from_secs(15), async {
        loop {
            match ws.next().await {
                Some(Ok(Message::Text(text))) => {
                    let value: Value =
                        serde_json::from_str(&text).map_err(|_| "实时服务返回无效 JSON")?;
                    match event(&value) {
                        "task-started" => return Ok::<_, String>(()),
                        "task-failed" => {
                            return Err("百炼未能启动实时任务，请检查模型权限、密钥和额度".into())
                        }
                        _ => {}
                    }
                }
                Some(Ok(Message::Ping(data))) => {
                    send(&mut ws, Message::Pong(data)).await?;
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                    return Err("实时任务启动时连接中断".into())
                }
                _ => {}
            }
        }
    })
    .await
    .map_err(|_| "等待百炼启动实时任务超时")??;
    let offset = first.timestamp;
    let sample_rate = first.sample_rate;
    let mut audio = SentAudio::new(sample_rate);
    if speakers.is_some() { audio.push(&first.data); }
    send(&mut ws, Message::Binary(pcm(&first.data))).await?;
    let mut sent = first.data.len() as f64 / sample_rate as f64;
    let mut results = Results::default();
    let mut finish_deadline: Option<Instant> = None;
    let mut input_closed = false;
    let mut last_audio = Instant::now();
    let mut ping = tokio::time::interval(Duration::from_secs(15));
    ping.tick().await;
    let mut last_response = Instant::now();
    loop {
        let deadline =
            finish_deadline.unwrap_or_else(|| Instant::now() + Duration::from_secs(86400));
        tokio::select! {
            biased;
            message = ws.next() => {
                last_response = Instant::now();
                match message {
                    Some(Ok(Message::Text(text))) => {
                        let value: Value = serde_json::from_str(&text).map_err(|_| "实时服务返回无效 JSON")?;
                        if value.pointer("/header/task_id").and_then(Value::as_str) != Some(task.as_str()) { continue; }
                        match event(&value) {
                            "result-generated" => if let Some(mut result) = results.parse(&value, offset, sent)? {
                                if let (Some(speakers), Output::Final { start, end, speaker, .. }) = (speakers.as_deref_mut(), &mut result) {
                                    *speaker = audio.sentence(*start - offset, *end - offset)
                                        .and_then(|samples| speakers.identify(&samples, sample_rate));
                                }
                                output(result);
                            },
                            "task-finished" => {
                                if finish_deadline.is_none() { return Err("百炼提前结束了实时任务".into()); }
                                output(Output::Clear); return Ok(input_closed);
                            }
                            "task-failed" => return Err("百炼实时识别失败，请检查服务权限、额度和网络".into()),
                            _ => {}
                        }
                    }
                    Some(Ok(Message::Ping(data))) => send(&mut ws, Message::Pong(data)).await?,
                    Some(Ok(Message::Pong(_))) => {},
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return Err("百炼实时连接中断，尚未收到全部最终结果".into()),
                    _ => {}
                }
            }
            chunk = rx.recv(), if finish_deadline.is_none() => {
                if let Some(chunk) = chunk {
                    if chunk.sample_rate != sample_rate || (chunk.timestamp - (offset + sent)).abs() > 0.02 {
                        // Reconnect at the new timeline position rather than silently
                        // compressing a gap or attaching incorrect playback timestamps.
                        return Err("实时音频队列出现间断，部分文字可能缺失；可在会后重新转写".into());
                    }
                    sent += chunk.data.len() as f64 / sample_rate as f64;
                    if speakers.is_some() { audio.push(&chunk.data); }
                    send(&mut ws, Message::Binary(pcm(&chunk.data))).await?;
                    last_audio = Instant::now();
                } else {
                    send(&mut ws, Message::Text(json!({"header":{"action":"finish-task","task_id":task,"streaming":"duplex"},"payload":{"input":{}}}).to_string())).await?;
                    finish_deadline = Some(Instant::now() + Duration::from_secs(25));
                    input_closed = true;
                }
            }
            // Pause closes the ASR task without closing the recording input.
            _ = tokio::time::sleep_until(last_audio + Duration::from_secs(2)), if finish_deadline.is_none() => {
                send(&mut ws, Message::Text(json!({"header":{"action":"finish-task","task_id":task,"streaming":"duplex"},"payload":{"input":{}}}).to_string())).await?;
                finish_deadline = Some(Instant::now() + Duration::from_secs(25));
            }
            _ = ping.tick() => {
                if last_response.elapsed() > Duration::from_secs(60) { return Err("百炼实时连接长时间未响应".into()); }
                send(&mut ws, Message::Ping(Vec::new())).await?;
            }
            _ = tokio::time::sleep_until(deadline), if finish_deadline.is_some() => return Err("等待实时转写最后一句超时；可在会后重新转写".into()),
        }
    }
}

pub(crate) async fn run<R: Runtime>(
    app: &AppHandle<R>,
    config: MeetingApiConfig,
    mut input: UnboundedReceiver<AudioChunk>,
    hints: Option<String>,
) {
    let hotwords = vocabulary(&config.endpoint,hints.as_deref());
    // Never let a slow network grow the existing capture channel. When full,
    // drop a window; the explicit timeline discontinuity causes a warning and
    // a new server task rather than silently corrupting recording timestamps.
    let (sender, mut rx) = tokio::sync::mpsc::channel(400);
    let warning_app = app.clone();
    let bridge = tokio::spawn(async move {
        let mut warned = false;
        while let Some(chunk) = input.recv().await {
            match sender.try_send(chunk) {
                Ok(()) => {}
                Err(tokio::sync::mpsc::error::TrySendError::Full(_)) => {
                    if !warned {
                        warned = true;
                        let _ = warning_app.emit("transcription-error", warning_payload("实时网络队列已满，部分文字可能缺失；录音仍保存在本机，可在会后重新转写。"));
                    }
                }
                Err(tokio::sync::mpsc::error::TrySendError::Closed(_)) => break,
            }
        }
    });
    let session = uuid::Uuid::new_v4().to_string();
    let mut revision = 0u64;
    let mut preview = |text: &str, kind: &str, start: f64, end: f64, fixed:&str| {
        revision += 1;
        let _ = app.emit(
            "transcription-preview",
            json!({"sessionId":session,"revision":revision,"fixed":fixed,
            "text":text,"kind":kind,"audioStartTime":start,"audioEndTime":end}),
        );
    };
    preview("", "start", 0.0, 0.0, "");
    let mut failures = 0u32;
    let language = crate::get_language_preference_internal();
    let mut speakers = if config.live_diarize {
        let resolved = super::speaker_models::resolve_model_path(&app, &config.speaker_model);
        let loaded = tokio::task::spawn_blocking(move || {
            resolved.and_then(|(_id, path)| LiveSpeakers::load(&path))
        })
        .await
        .unwrap_or(None);
        if loaded.is_none() {
            let _ = app.emit("transcription-error", warning_payload("本机说话人模型加载失败，请检查设置中的说话人模型状态。百炼实时字幕仍会继续。"));
        }
        loaded
    } else {
        None
    };
    while let Some(first) = rx.recv().await {
        if failures >= 3 {
            // Keep draining bounded input while local recording continues. Never
            // fall back to another cloud endpoint or replay possibly billed audio.
            continue;
        }
        let mut had_result = false;
        let result = async {
            let mut request = config
                .endpoint
                .trim()
                .into_client_request()
                .map_err(|_| "实时地址无效")?;
            request.headers_mut().insert(
                "Authorization",
                format!("Bearer {}", config.api_key.trim())
                    .parse()
                    .map_err(|_| "API 密钥格式无效")?,
            );
            let mut limits = tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default();
            limits.max_message_size = Some(2 * 1024 * 1024);
            limits.max_frame_size = Some(2 * 1024 * 1024);
            let (ws, _) = timeout(
                Duration::from_secs(15),
                tokio_tungstenite::connect_async_with_config(request, Some(limits), false),
            )
            .await
            .map_err(|_| "百炼实时连接超时")?
            .map_err(|_| "无法连接百炼实时服务，请检查地址、密钥、权限和网络")?;
            connection(
                ws,
                first,
                &mut rx,
                language.as_deref(),
                speakers.as_mut(),
                &hotwords,
                |result| match result {
                    Output::Partial { text, start, end, fixed } => {
                        had_result = true;
                        preview(&text, "partial", start, end, &fixed);
                    }
                    Output::Clear => preview("", "clear", 0.0, 0.0, ""),
                    Output::Final { text, start, end, speaker, words, stash } => {
                        had_result = true;
                        let _ = app.emit("speech-detected", json!({"message":"已检测到发言"}));
                        let update = super::worker::TranscriptUpdate {
                            recognition: Some(json!({"raw":text,"words":words,"source":MODEL})),
                            speaker,
                            text,
                            timestamp: chrono::Local::now().format("%H:%M:%S").to_string(),
                            source: "Audio".into(),
                            sequence_id: SEQUENCE.fetch_add(1, Ordering::SeqCst),
                            chunk_start_time: start,
                            is_partial: false,
                            confidence: None,
                            audio_start_time: start,
                            audio_end_time: end,
                            duration: end - start,
                        };
                        let _ = app.emit("transcript-update", update);
                        preview(&stash, if stash.is_empty(){"clear"}else{"partial"}, end, end, "");
                    }
                },
            )
            .await
        }
        .await;
        match result {
            Ok(true) => break,
            Ok(false) => {
                failures = 0;
            }
            Err(detail) => {
                if had_result {
                    failures = 0;
                }
                failures += 1;
                preview("", "clear", 0.0, 0.0, "");
                let message = if failures < 3 {
                    format!(
                        "{}。正在重连；录音继续保存，缺失文字可在会后重新转写。",
                        detail
                    )
                } else {
                    format!(
                        "{}。实时转写已停止；录音继续保存，请会后使用 Filetrans 重新转写。",
                        detail
                    )
                };
                let _ = app.emit("transcription-error", warning_payload(&message));
            }
        }
    }
    preview("", "clear", 0.0, 0.0, "");
    bridge.abort();
    let _ = app.emit(
        "transcription-queue-complete",
        json!({"total_chunks":0,"message":"百炼实时转写已结束"}),
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::recording_state::DeviceType;

    fn chunk(start: f64) -> AudioChunk {
        AudioChunk {
            data: vec![0.1; 800],
            sample_rate: 16000,
            timestamp: start,
            chunk_id: 0,
            device_type: DeviceType::Microphone,
        }
    }
    fn sentence(id: u64, final_result: bool) -> Value {
        json!({"payload":{"output":{"sentence":{"sentence_id":id,"begin_time":0,"end_time":50,"sentence_end":final_result,"text":"测试。"}}}})
    }
    #[test]
    fn config_requires_online_consent_exact_model_and_secure_socket() {
        let mut c = MeetingApiConfig::default();
        c.protocol = "bailian-streaming".into();
        c.mode = "online".into();
        c.endpoint = "wss://dashscope.aliyuncs.com/api-ws/v1/inference".into();
        c.model = MODEL.into();
        c.api_key = "test".into();
        c.cloud_consent = true;
        c.output_mode = "streaming".into();
        assert!(c.validate().is_ok());
        c.cloud_consent = false;
        assert!(c.validate().is_err());
        c.cloud_consent = true;
        c.endpoint = "https://dashscope.aliyuncs.com/api/v1".into();
        assert!(c.validate().is_err());
        c.endpoint = "wss://example.com/api-ws/v1/inference".into();
        c.model = "qwen3-asr-flash".into();
        assert!(c.validate().is_err());
    }

    #[test]
    fn transport_warnings_do_not_trigger_false_recording_stop() {
        let payload = warning_payload("网络中断，录音继续");
        assert_eq!(payload["actionable"], false);
        assert_eq!(payload["phase"], "streaming");
        assert_ne!(payload["phase"], "active");
    }
    #[test]
    fn finals_are_deduplicated_and_timeline_is_preserved() {
        let mut r = Results::default();
        assert!(matches!(
            r.parse(&sentence(1, false), 7200.0, 0.05).unwrap(),
            Some(Output::Partial { .. })
        ));
        assert_eq!(
            r.parse(&sentence(1, true), 7200.0, 0.05).unwrap(),
            Some(Output::Final {
                words:vec![],stash:String::new(),
                speaker: None,
                text: "测试。".into(),
                start: 7200.0,
                end: 7200.05
            })
        );
        assert!(r.parse(&sentence(1, true), 7200.0, 0.05).unwrap().is_none());
        let mut bad = sentence(2, true);
        bad["payload"]["output"]["sentence"]["end_time"] = json!(999999);
        assert!(r.parse(&bad, 0.0, 0.05).is_err());
    }
    #[tokio::test]
    async fn duplex_waits_for_start_sends_pcm_and_drains_final_after_finish() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
            let run = ws.next().await.unwrap().unwrap().into_text().unwrap();
            let run: Value = serde_json::from_str(&run).unwrap();
            assert_eq!(run.pointer("/payload/model").unwrap(), MODEL);
            assert_eq!(run.pointer("/payload/parameters/heartbeat").unwrap(), true);
            assert_eq!(run["payload"]["parameters"]["vocabulary"],json!({"术语":3}));
            assert_eq!(run["payload"]["input"],json!({}));
            let task = run["header"]["task_id"].as_str().unwrap();
            ws.send(Message::Text(
                json!({"header":{"event":"task-started","task_id":task}}).to_string(),
            ))
            .await
            .unwrap();
            assert_eq!(ws.next().await.unwrap().unwrap().into_data().len(), 1600);
            let finish: Value =
                serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap())
                    .unwrap();
            assert_eq!(finish["header"]["action"], "finish-task");
            let mut final_event = sentence(1, true);
            final_event["header"] = json!({"event":"result-generated","task_id":task});
            ws.send(Message::Text(final_event.to_string()))
                .await
                .unwrap();
            ws.send(Message::Text(final_event.to_string()))
                .await
                .unwrap();
            ws.send(Message::Text(
                json!({"header":{"event":"task-finished","task_id":task}}).to_string(),
            ))
            .await
            .unwrap();
        });
        let (ws, _) = tokio_tungstenite::connect_async(format!("ws://{}", address))
            .await
            .unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(4);
        drop(tx);
        let mut outputs = Vec::new();
        assert!(
            connection(ws, chunk(7200.0), &mut rx, None, None, &json!({"术语":3}), |output| outputs.push(output))
                .await
                .unwrap()
        );
        server.await.unwrap();
        assert_eq!(
            outputs
                .iter()
                .filter(|o| matches!(o, Output::Final { .. }))
                .count(),
            1
        );
        assert_eq!(outputs.last(), Some(&Output::Clear));
    }

    #[tokio::test]
    async fn pause_finishes_task_without_closing_recording_input() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
            let run: Value =
                serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap())
                    .unwrap();
            let task = run["header"]["task_id"].as_str().unwrap();
            ws.send(Message::Text(
                json!({"header":{"event":"task-started","task_id":task}}).to_string(),
            ))
            .await
            .unwrap();
            assert!(matches!(
                ws.next().await.unwrap().unwrap(),
                Message::Binary(_)
            ));
            let finish: Value =
                serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap())
                    .unwrap();
            assert_eq!(finish["header"]["action"], "finish-task");
            let mut final_event = sentence(1, true);
            final_event["header"] = json!({"event":"result-generated","task_id":task});
            ws.send(Message::Text(final_event.to_string()))
                .await
                .unwrap();
            ws.send(Message::Text(
                json!({"header":{"event":"task-finished","task_id":task}}).to_string(),
            ))
            .await
            .unwrap();
        });
        let (ws, _) = tokio_tungstenite::connect_async(format!("ws://{}", address))
            .await
            .unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::channel(4);
        let mut outputs = Vec::new();
        let ended = timeout(
            Duration::from_secs(5),
            connection(ws, chunk(3600.0), &mut rx, None, None, &json!({}), |output| outputs.push(output)),
        )
        .await
        .unwrap()
        .unwrap();
        assert!(
            !ended,
            "pause is a normal task rotation, not the end of recording"
        );
        tx.send(chunk(3600.05)).await.unwrap();
        assert_eq!(rx.recv().await.unwrap().timestamp, 3600.05);
        assert_eq!(
            outputs[0],
            Output::Final {
                words:vec![],stash:String::new(),
                speaker: None,
                text: "测试。".into(),
                start: 3600.0,
                end: 3600.05
            }
        );
        server.await.unwrap();
    }

    #[test]
    fn explicit_hints_and_word_timing_are_session_scoped() {
        let endpoint="wss://dashscope.aliyuncs.com/api-ws/v1/inference";
        assert_eq!(vocabulary(endpoint,None),json!({}));
        let layered = format!("sj-v2:{}", json!([endpoint, [["王晓铭",5],["天枢",4],["王晓铭",3],["集团",3],["无效",50]]]));
        assert_eq!(vocabulary(endpoint,Some(&layered)), json!({"王晓铭":5,"天枢":4,"集团":3}));
        assert_eq!(vocabulary("wss://dashscope-intl.aliyuncs.com/other",Some(&layered)),json!({}));
        assert_eq!(vocabulary(endpoint, Some("sj-v2:bad")), json!({}));
        assert_eq!(vocabulary("wss://custom.invalid",Some("术语")),json!({}));
        assert_eq!(vocabulary(endpoint,Some("术语，术语、阿明,项目\r\nLM Studio")),json!({"术语":3,"阿明":3,"项目":3,"LM Studio":3}));
        let mut message=sentence(1,false);
        let mut results=Results::default();
        message["payload"]["output"]["sentence"]["words"]=json!([{"text":"测试","fixed":true,"begin_time":10,"end_time":40}]);
        assert!(matches!(results.parse(&message,2.,0.05).unwrap(),Some(Output::Partial{fixed,..}) if fixed=="测试"));
        message["payload"]["output"]["sentence"]["sentence_end"]=json!(true);
        message["payload"]["output"]["sentence"]["stash"]=json!({"text":"下句"});
        assert!(matches!(results.parse(&message,2.,0.05).unwrap(),Some(Output::Final{words,stash,text,..}) if words[0]["start"]==2.01 && stash=="下句" && text=="测试。"));
    }

    #[test]
    fn direct_saver_accepts_last_sentence_after_original_owner_moves() {
        let saver = crate::audio::recording_saver::RecordingSaver::new();
        let listener_sink = saver.clone();
        let moved_owner = Some(saver);
        listener_sink.add_transcript_segment(crate::audio::recording_saver::TranscriptSegment {
            speaker: Some("说话人 1".into()),
            id: "tail".into(),
            text: "最后一句".into(),
            audio_start_time: 7200.0,
            audio_end_time: 7201.0,
            duration: 1.0,
            display_time: "02:00:00".into(),
            confidence: None, recognition: None, manual:false,
            sequence_id: 100,
        });
        let rows = moved_owner.unwrap().get_transcript_segments();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].text, "最后一句");
        assert_eq!(rows[0].speaker.as_deref(), Some("说话人 1"));
    }
}
