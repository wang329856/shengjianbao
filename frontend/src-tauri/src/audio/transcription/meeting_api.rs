//! User-selected local or remote ASR. Credentials and audio never enter frontend logs.
use super::provider::{TranscriptResult, TranscriptionError, TranscriptionProvider};
use async_trait::async_trait;
use reqwest::{multipart, Client, Url};
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};
use tauri::{AppHandle, Manager, Runtime};
use crate::credentials;
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MeetingApiConfig {
    pub mode: String,
    pub protocol: String,
    pub endpoint: String,
    pub model: String,
    pub api_key: String,
    pub cloud_consent: bool,
    pub diarization_endpoint: String,
    pub auto_diarize: bool,
    pub live_diarize: bool,
    pub speaker_model: String,
    pub num_speakers: Option<u32>,
    pub output_mode: String,
    pub qwen_output_mode: String,
    pub filetrans: Option<super::bailian_filetrans::FiletransConfig>,
}

impl Default for MeetingApiConfig {
    fn default() -> Self {
        Self {
            mode: "local".into(),
            protocol: "openai-audio".into(),
            endpoint: "http://127.0.0.1:8765/v1".into(),
            model: "Qwen/Qwen3-ASR-1.7B".into(),
            api_key: String::new(),
            cloud_consent: false,
            diarization_endpoint: "http://127.0.0.1:8765/v1".into(),
            auto_diarize: false,
            live_diarize: true,
            speaker_model: super::speaker_models::DEFAULT_SPEAKER_MODEL_ID.into(),
            num_speakers: None,
            output_mode: "segmented".into(),
            qwen_output_mode: "segmented".into(),
            filetrans: None,
        }
    }
}

pub fn validate_endpoint(endpoint: &str, local: bool) -> Result<Url, String> {
    let url = Url::parse(endpoint.trim()).map_err(|_| "请输入有效的 API 地址")?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("API 地址不能包含用户名、密码、查询参数或片段".into());
    }
    let loopback = matches!(
        url.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    );
    if local && !loopback {
        return Err("本地模式仅允许 localhost、127.0.0.1 或 ::1".into());
    }
    if url.scheme() != "https" && !(url.scheme() == "http" && loopback) {
        return Err("远程 API 必须使用 HTTPS；本机服务可以使用 HTTP".into());
    }
    Ok(url)
}

impl MeetingApiConfig {
    pub fn validate(&self) -> Result<(), String> {
        if !matches!(self.mode.as_str(), "local" | "online") {
            return Err("无效的处理模式".into());
        }
        if self.protocol == "bailian-streaming" {
            super::bailian_streaming::validate_config(self)?;
        } else {
            validate_endpoint(&self.endpoint, self.mode == "local")?;
        }
        if self.mode == "online" && !self.cloud_consent {
            return Err("请先确认允许向所选服务发送音频".into());
        }
        if !matches!(self.protocol.as_str(), "openai-audio" | "qwen-chat" | "bailian-streaming") {
            return Err("不支持的转写协议".into());
        }
        if self.model.trim().is_empty() {
            return Err("请填写模型名称".into());
        }
        if !matches!(self.output_mode.as_str(), "segmented" | "streaming")
            || !matches!(self.qwen_output_mode.as_str(), "segmented" | "streaming")
        {
            return Err("请选择有效的转写输出模式".into());
        }
        if self.output_mode == "streaming"
            && self.protocol != "bailian-streaming"
            && (self.mode != "local"
                || self.protocol != "openai-audio"
                || !super::local_service::is_managed_endpoint(&self.endpoint)
                || !matches!(
                    self.model.as_str(),
                    "Qwen/Qwen3-ASR-0.6B" | "Qwen/Qwen3-ASR-1.7B"
                ))
        {
            return Err(
                "增量流式目前适用于内置本机 Qwen 服务；其他接口请选择按停顿分段输出".into(),
            );
        }
        if !self.diarization_endpoint.trim().is_empty() {
            validate_endpoint(&self.diarization_endpoint, true)?;
        }
        if !self.speaker_model.trim().is_empty()
            && super::speaker_models::find_spec(&self.speaker_model).is_none()
        {
            return Err("不支持的说话人识别模型".into());
        }
        if self.num_speakers.is_some_and(|n| !(1..=50).contains(&n)) {
            return Err("说话人数须为 1 至 50，或留空自动识别".into());
        }
        Ok(())
    }
}

const STORE_ERROR: &str = "无法读写会议设置，原文件已保留";

fn store_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|_| STORE_ERROR)?.join("meeting-ai.json"))
}

fn access_store(
    path: &Path,
    action: impl FnOnce(&mut Value) -> Result<bool, String>,
) -> Result<(), String> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| STORE_ERROR)?;
    let mut store = match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice::<Value>(&bytes).map_err(|_| STORE_ERROR)?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
        Err(_) => return Err(STORE_ERROR.into()),
    };
    if !store.is_object() {
        return Err(STORE_ERROR.into());
    }
    let migrated = credentials::map_keys(&mut store, credentials::migrate)?;
    if action(&mut store)? || migrated {
        let parent = path.parent().ok_or(STORE_ERROR)?;
        std::fs::create_dir_all(parent).map_err(|_| STORE_ERROR)?;
        let mut pending = tempfile::NamedTempFile::new_in(parent).map_err(|_| STORE_ERROR)?;
        serde_json::to_writer(&mut pending, &store).map_err(|_| STORE_ERROR)?;
        pending.as_file().sync_all().map_err(|_| STORE_ERROR)?;
        pending.persist(path).map_err(|_| STORE_ERROR)?;
    }
    Ok(())
}

pub(crate) fn migrate_store<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    access_store(&store_path(app)?, |_| Ok(false))
}

fn read_entry(path: &Path, name: &str) -> Result<Option<MeetingApiConfig>, String> {
    let mut entry = None;
    access_store(path, |store| {
        entry = store.get(name).cloned();
        Ok(false)
    })?;
    entry.map(|mut value| {
        credentials::map_keys(&mut value, credentials::reveal)?;
        serde_json::from_value(value).map_err(|_| "会议设置格式错误".into())
    }).transpose()
}

fn write_entry(path: &Path, name: &str, config: &MeetingApiConfig) -> Result<(), String> {
    let mut value = serde_json::to_value(config).map_err(|_| STORE_ERROR)?;
    credentials::map_keys(&mut value, credentials::protect)?;
    access_store(path, |store| {
        store[name] = value;
        Ok(true)
    })
}

pub fn load_config<R: Runtime>(app: &AppHandle<R>) -> Result<MeetingApiConfig, String> {
    Ok(read_entry(&store_path(app)?, "config")?.unwrap_or_default())
}

pub(super) fn persist_config<R: Runtime>(app: &AppHandle<R>, config: &MeetingApiConfig) -> Result<(), String> {
    write_entry(&store_path(app)?, "config", config)
}

fn draft_name(mode: &str) -> Result<&'static str, String> {
    match mode {
        "online" => Ok("onlineProfileDraft"),
        "local" => Ok("localServiceProfileDraft"),
        _ => Err("无效的转写草稿类型".into()),
    }
}

#[tauri::command]
pub fn load_transcription_draft<R: Runtime>(app: AppHandle<R>, mode: String) -> Result<Option<MeetingApiConfig>, String> {
    read_entry(&store_path(&app)?, draft_name(&mode)?)
}

#[tauri::command]
pub fn save_transcription_draft<R: Runtime>(app: AppHandle<R>, config: MeetingApiConfig) -> Result<(), String> {
    let name = draft_name(&config.mode)?;
    config.validate()?;
    write_entry(&store_path(&app)?, name, &config)
}

#[tauri::command]
pub fn get_meeting_api_config<R: Runtime>(app: AppHandle<R>) -> Result<MeetingApiConfig, String> {
    load_config(&app)
}

#[tauri::command]
pub async fn release_meeting_api_model(config: MeetingApiConfig) -> Result<(), String> {
    let _job = crate::audio::common::try_acquire_meeting_job()?;
    if crate::audio::recording_commands::is_recording().await {
        return Err("请先结束录音，再释放本地模型显存".into());
    }
    if config.mode != "local" {
        return Err("此操作仅适用于本地中文会议服务".into());
    }
    validate_endpoint(&config.endpoint, true)?;
    super::local_service::ensure(&config.endpoint).await?;
    let response = client()?
        .post(route(&config.endpoint, "unload"))
        .send()
        .await
        .map_err(|_| "无法连接本机模型服务，请先启动中文会议服务".to_string())?;
    let value = response_json(response).await?;
    if value.get("released").and_then(|v| v.as_bool()) != Some(true) {
        return Err("所选服务不支持释放模型".into());
    }
    Ok(())
}

/// Called only after the task's transcription workers have drained. Recheck the
/// shared reservation so a newly started job cannot have its model unloaded.
pub(crate) async fn auto_release_builtin_service() -> bool {
    let Ok(job) = crate::audio::common::try_acquire_meeting_job() else {
        return false;
    };
    auto_release_after_job(&job).await
}

pub(crate) async fn auto_release_after_job(_job: &tokio::sync::OwnedMutexGuard<()>) -> bool {
    if crate::audio::recording_commands::is_recording().await
        || !super::local_service::is_available().await
    {
        return false;
    }
    let result = async {
        let http = Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|e| e.to_string())?;
        let response = http
            .post("http://127.0.0.1:8765/v1/unload")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let value = response_json(response).await?;
        Ok::<bool, String>(value.get("released").and_then(|v| v.as_bool()) == Some(true))
    }
    .await;
    match result {
        Ok(true) => {
            log::info!("本地 Qwen 任务已结束，模型显存已自动释放");
            true
        }
        Ok(false) => false,
        Err(error) => {
            log::warn!("本地转写已完成，自动释放模型未成功：{}", error);
            false
        }
    }
}

#[tauri::command]
pub fn save_meeting_api_config<R: Runtime>(
    app: AppHandle<R>,
    mut config: MeetingApiConfig,
) -> Result<(), String> {
    config.validate()?;
    // The independent Filetrans save action owns this nested connection.
    config.filetrans = load_config(&app)?.filetrans;
    persist_config(&app, &config)
}

fn apply_builtin_qwen_preferences(
    stored: &mut MeetingApiConfig,
    draft: &MeetingApiConfig,
) -> Result<(), String> {
    if !matches!(draft.qwen_output_mode.as_str(), "segmented" | "streaming") {
        return Err("请选择有效的转写输出模式".into());
    }
    if !draft.diarization_endpoint.trim().is_empty() {
        validate_endpoint(&draft.diarization_endpoint, true)?;
    }
    if !draft.speaker_model.trim().is_empty()
        && super::speaker_models::find_spec(&draft.speaker_model).is_none()
    {
        return Err("不支持的说话人识别模型".into());
    }
    if draft.num_speakers.is_some_and(|n| !(1..=50).contains(&n)) {
        return Err("说话人数须为 1 至 50，或留空自动识别".into());
    }
    stored.qwen_output_mode = draft.qwen_output_mode.clone();
    stored.diarization_endpoint = draft.diarization_endpoint.clone();
    stored.auto_diarize = draft.auto_diarize;
    stored.live_diarize = draft.live_diarize;
    if !draft.speaker_model.trim().is_empty() {
        stored.speaker_model = draft.speaker_model.clone();
    }
    stored.num_speakers = draft.num_speakers;
    Ok(())
}

#[tauri::command]
pub fn save_builtin_qwen_preferences<R: Runtime>(
    app: AppHandle<R>,
    config: MeetingApiConfig,
) -> Result<(), String> {
    let mut stored = load_config(&app)?;
    // Only visible native/speaker preferences are saved. An unused API draft
    // must neither block this operation nor overwrite a saved API connection.
    apply_builtin_qwen_preferences(&mut stored, &config)?;
    persist_config(&app, &stored)
}

pub fn client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(300))
        .connect_timeout(Duration::from_secs(15))
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}

pub fn route(base: &str, suffix: &str) -> String {
    format!("{}/{}", base.trim().trim_end_matches('/'), suffix)
}

pub async fn response_json(response: reqwest::Response) -> Result<serde_json::Value, String> {
    let status = response.status();
    // Do not echo provider error bodies: they can contain credentials or meeting content.
    if !status.is_success() {
        return Err(format!(
            "模型服务返回 HTTP {}，请检查地址、密钥、模型名称及服务日志",
            status.as_u16()
        ));
    }
    response
        .json()
        .await
        .map_err(|_| "模型服务返回的内容不是有效 JSON".into())
}

#[tauri::command]
pub async fn list_meeting_api_models(config: MeetingApiConfig) -> Result<Vec<String>, String> {
    if config.protocol == "bailian-streaming" {
        super::bailian_streaming::validate_config(&config)?;
        return Ok(vec![super::bailian_streaming::MODEL.into()]);
    }
    if !matches!(config.mode.as_str(), "local" | "online") {
        return Err("无效的处理模式".into());
    }
    // Discovery sends credentials only; it does not send audio or require a selected model.
    validate_endpoint(&config.endpoint, config.mode == "local")?;
    if config.mode == "local" {
        super::local_service::ensure(&config.endpoint).await?;
    }
    let mut request = client()?.get(route(&config.endpoint, "models"));
    if !config.api_key.is_empty() {
        request = request.bearer_auth(&config.api_key);
    }
    let value = response_json(
        request
            .send()
            .await
            .map_err(|_| "连接失败，请检查服务是否启动及网络设置")?,
    )
    .await?;
    let models: Vec<String> = value
        .get("data")
        .and_then(|v| v.as_array())
        .ok_or("服务未返回 data 模型列表")?
        .iter()
        .filter_map(|m| m.get("id").and_then(|v| v.as_str()).map(str::to_owned))
        .collect();
    if models.is_empty() {
        return Err("服务未返回可用模型；可以手动填写模型 ID".into());
    }
    Ok(models)
}

pub async fn validate_local_service(config: &MeetingApiConfig) -> Result<(), String> {
    config.validate()?;
    if config.mode == "local" {
        let models = list_meeting_api_models(config.clone()).await?;
        if !models.contains(&config.model) {
            return Err("本地服务未安装所选模型，请先下载模型或更换模型 ID".into());
        }
        if config.output_mode == "streaming" {
            let http = client()?;
            let health = response_json(
                http.get(super::streaming::health_url(&config.endpoint))
                    .send()
                    .await
                    .map_err(|_| "无法检测本机流式服务")?,
            )
            .await?;
            if health
                .pointer("/capabilities/streamingTranscription")
                .and_then(|v| v.as_bool())
                != Some(true)
            {
                return Err(
                    "当前本机服务尚未支持增量流式，请重启更新后的应用，或选择按停顿分段".into(),
                );
            }
            // Prepare cold weights before recording starts rather than leaving
            // the user's first spoken sentence waiting behind model loading.
            response_json(
                http.post(route(&config.endpoint, "warmup"))
                    .multipart(multipart::Form::new().text("model", config.model.clone()))
                    .send()
                    .await
                    .map_err(|_| "本机流式模型准备失败，请检查服务")?,
            )
            .await?;
        }
    }
    Ok(())
}

pub fn wav_bytes(audio: &[f32]) -> Vec<u8> {
    let size = (audio.len() * 2) as u32;
    let mut out = Vec::with_capacity(size as usize + 44);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(size + 36).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    out.extend_from_slice(&16000u32.to_le_bytes());
    out.extend_from_slice(&32000u32.to_le_bytes());
    out.extend_from_slice(b"\x02\0\x10\0data");
    out.extend_from_slice(&size.to_le_bytes());
    for sample in audio {
        out.extend_from_slice(&((sample.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
    }
    out
}

// Small RFC 4648 encoder avoids an additional dependency in the native build.
fn base64(data: &[u8]) -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let n = ((chunk[0] as u32) << 16)
            | ((chunk.get(1).copied().unwrap_or(0) as u32) << 8)
            | chunk.get(2).copied().unwrap_or(0) as u32;
        result.push(ALPHABET[((n >> 18) & 63) as usize] as char);
        result.push(ALPHABET[((n >> 12) & 63) as usize] as char);
        result.push(if chunk.len() > 1 {
            ALPHABET[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        result.push(if chunk.len() > 2 {
            ALPHABET[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    result
}

pub struct MeetingApiProvider {
    config: MeetingApiConfig,
    http: Client,
}
impl MeetingApiProvider {
    pub fn new(config: MeetingApiConfig) -> Result<Self, String> {
        config.validate()?;
        Ok(Self {
            config,
            http: client()?,
        })
    }
    pub fn from_app<R: Runtime>(app: &AppHandle<R>) -> Result<Arc<Self>, String> {
        Ok(Arc::new(Self::new(load_config(app)?)?))
    }
}

#[async_trait]
impl TranscriptionProvider for MeetingApiProvider {
    async fn transcribe(
        &self,
        mut audio: Vec<f32>,
        language: Option<String>,
    ) -> Result<TranscriptResult, TranscriptionError> {
        let fail = TranscriptionError::EngineFailed;
        if self.config.protocol == "bailian-streaming" {
            return Err(fail("此模型仅用于会议实时转写；会后请选择百炼 Filetrans".into()));
        }
        if self.config.mode == "local" {
            super::local_service::ensure(&self.config.endpoint)
                .await
                .map_err(TranscriptionError::EngineFailed)?;
        }
        if language.as_deref() == Some("auto-translate") {
            return Err(fail(
                "此接口用于原文转写，请将语言改为中文或自动识别；翻译可通过纪要语言设置完成".into(),
            ));
        }
        // A streaming continuation may end less than 100ms after a bounded
        // commit. Preserve that tail; pad only the API input, not timestamps.
        if self.config.output_mode == "streaming" && !audio.is_empty() && audio.len() < 1600 {
            audio.resize(1600, 0.0);
        }
        let wav = wav_bytes(&audio);
        let language = language.filter(|l| l != "auto");
        let mut request = if self.config.protocol == "qwen-chat" {
            let mut body = serde_json::json!({"model": self.config.model, "stream": false,
                "messages": [{"role":"user","content":[{"type":"input_audio","input_audio":{
                    "data":format!("data:audio/wav;base64,{}",base64(&wav))}}]}]});
            if let Some(lang) = language {
                body["asr_options"] = serde_json::json!({"language":lang});
            }
            self.http
                .post(route(&self.config.endpoint, "chat/completions"))
                .json(&body)
        } else {
            let part = multipart::Part::bytes(wav)
                .file_name("meeting.wav")
                .mime_str("audio/wav")
                .map_err(|_| fail("无法编码音频".into()))?;
            let mut form = multipart::Form::new()
                .part("file", part)
                .text("model", self.config.model.clone())
                .text("response_format", "json");
            if let Some(lang) = language {
                form = form.text("language", lang);
            }
            self.http
                .post(route(&self.config.endpoint, "audio/transcriptions"))
                .multipart(form)
        };
        if !self.config.api_key.is_empty() {
            request = request.bearer_auth(&self.config.api_key);
        }
        let response = request
            .send()
            .await
            .map_err(|_| fail("转写请求失败或超时，请检查模型服务和网络".into()))?;
        let value = response_json(response).await.map_err(fail)?;
        let text = if self.config.protocol == "qwen-chat" {
            value.pointer("/choices/0/message/content")
        } else {
            value.get("text")
        }
        .and_then(|v| v.as_str())
        .ok_or_else(|| fail("模型服务没有返回转写文本，请检查协议选择".into()))?;
        // Qwen's vLLM server may include language metadata before the actual transcript.
        let text = text
            .split_once("<asr_text>")
            .map_or(text, |(_, text)| text)
            .trim()
            .to_owned();
        Ok(TranscriptResult {
            text,
            confidence: None,
            is_partial: false,
        })
    }
    async fn is_model_loaded(&self) -> bool {
        true
    }
    async fn get_current_model(&self) -> Option<String> {
        Some(self.config.model.clone())
    }
    fn provider_name(&self) -> &'static str {
        "中文会议 API"
    }
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn migrates_all_profiles_and_nested_keys_atomically() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("meeting-ai.json");
        let profile = serde_json::json!({"apiKey":"fixture-main", "filetrans":{"apiKey":"fixture-file"}});
        let names = ["config", draft_name("online").unwrap(), draft_name("local").unwrap()];
        let mut old = serde_json::json!({"unrelated":42});
        for name in names { old[name] = profile.clone(); }
        std::fs::write(&path, old.to_string()).unwrap();
        access_store(&path, |_| Ok(false)).unwrap();
        let first = std::fs::read_to_string(&path).unwrap();
        assert!(!first.contains("fixture-"));
        assert_eq!(first.matches("dpapi:v1:").count(), 6);
        assert_eq!(serde_json::from_str::<Value>(&first).unwrap()["unrelated"], 42);
        access_store(&path, |_| Ok(false)).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), first);
        for name in names {
            let mut config = read_entry(&path, name).unwrap().unwrap();
            assert_eq!(config.api_key, "fixture-main");
            assert_eq!(config.filetrans.as_ref().unwrap().api_key, "fixture-file");
            config.api_key = "fixture-new".into();
            write_entry(&path, name, &config).unwrap();
            assert_eq!(read_entry(&path, name).unwrap().unwrap().api_key, "fixture-new");
        }
        assert!(!std::fs::read_to_string(&path).unwrap().contains("fixture-"));
        std::fs::write(&path, "{broken").unwrap();
        assert!(write_entry(&path, "config", &MeetingApiConfig::default()).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "{broken");
    }

    #[tokio::test]
    async fn automatic_release_does_not_interrupt_a_reserved_audio_job() {
        let job = crate::audio::common::try_acquire_meeting_job().unwrap();
        assert!(!super::auto_release_builtin_service().await);
        drop(job);
    }
    use super::*;
    #[test]
    fn native_preferences_ignore_unused_api_drafts_without_overwriting_the_connection() {
        let mut stored = MeetingApiConfig::default();
        stored.api_key = "saved-test-key".into();
        stored.output_mode = "streaming".into();
        let mut draft = stored.clone();
        draft.mode = "online".into();
        draft.endpoint = "not a valid API".into();
        draft.api_key.clear();
        draft.cloud_consent = false;
        draft.qwen_output_mode = "streaming".into();
        draft.num_speakers = Some(2);
        assert!(draft.validate().is_err());
        apply_builtin_qwen_preferences(&mut stored, &draft).unwrap();
        assert_eq!(stored.qwen_output_mode, "streaming");
        assert_eq!(stored.num_speakers, Some(2));
        assert_eq!(stored.endpoint, "http://127.0.0.1:8765/v1");
        assert_eq!(stored.api_key, "saved-test-key");
        assert_eq!(stored.output_mode, "streaming");
        draft.qwen_output_mode = "unsupported".into();
        assert!(apply_builtin_qwen_preferences(&mut stored, &draft).is_err());
    }
    #[test]
    fn local_mode_rejects_remote_and_credentials() {
        assert!(validate_endpoint("http://127.0.0.1:8765/v1", true).is_ok());
        assert!(validate_endpoint("https://example.com/v1", true).is_err());
        assert!(validate_endpoint("http://example.com/v1", false).is_err());
        assert!(validate_endpoint("https://user:secret@example.com/v1", false).is_err());
    }
    #[test]
    fn online_requires_explicit_consent() {
        let mut config = MeetingApiConfig::default();
        config.mode = "online".into();
        assert!(config.validate().is_err());
        config.cloud_consent = true;
        assert!(config.validate().is_ok());
    }
    #[test]
    fn wav_and_base64() {
        let wav = wav_bytes(&[0.0, 1.0, -1.0]);
        assert_eq!(wav.len(), 50);
        assert_eq!(&wav[..4], b"RIFF");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"foo"), "Zm9v");
    }
    #[test]
    fn streaming_is_opt_in_and_restricted_to_supported_service() {
        let old = serde_json::json!({"model":"Qwen/Qwen3-ASR-1.7B"});
        let mut config: MeetingApiConfig = serde_json::from_value(old).unwrap();
        assert_eq!(config.output_mode, "segmented");
        assert_eq!(config.qwen_output_mode, "segmented");
        config.qwen_output_mode = "streaming".into();
        assert!(config.validate().is_ok());
        config.qwen_output_mode = "unsupported".into();
        assert!(config.validate().is_err());
        config.qwen_output_mode = "streaming".into();
        let saved = serde_json::to_value(&config).unwrap();
        assert_eq!(saved["qwenOutputMode"], "streaming");
        assert_eq!(saved["outputMode"], "segmented");
        config.output_mode = "streaming".into();
        assert!(config.validate().is_ok());
        config.endpoint = "http://127.0.0.1:9999/v1".into();
        assert!(config.validate().is_err());
        config.output_mode = "segmented".into();
        assert!(config.validate().is_ok());
    }
}
