//! Self-test and sanitized diagnostic report commands for every model category
//! (local transcription, online transcription, speaker embedding, and summary LLMs).

use super::meeting_api::{self, MeetingApiConfig};
use super::speaker_models;
use crate::audio::hardware_detector::HardwareProfile;
use crate::whisper_engine::acceleration::WhisperCompiledBackend;
use serde::Serialize;
use sherpa_onnx::{SpeakerEmbeddingExtractor, SpeakerEmbeddingExtractorConfig};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime};
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticEnvironment {
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub cpu_cores: u8,
    pub whisper_backend: String,
    pub cuda_probe_available: bool,
    pub cuda_probe_detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelTestReport {
    pub ok: bool,
    pub category: String,
    pub provider: String,
    pub model: String,
    pub backend: String,
    pub elapsed_ms: u64,
    pub summary: String,
    pub detail: String,
    pub suggestion: String,
    pub environment: DiagnosticEnvironment,
}

async fn collect_environment<R: Runtime>(app: &AppHandle<R>) -> DiagnosticEnvironment {
    let hw = HardwareProfile::detect();
    let gpu_hw = tokio::task::spawn_blocking(crate::qwen_engine::cuda_runtime::detect_nvidia_gpu)
        .await
        .unwrap_or_default();
    let (cuda_probe_available, cuda_probe_detail) = match crate::qwen_engine::gpu::probe().await {
        Ok(()) => {
            let gpu_label = gpu_hw
                .name
                .as_deref()
                .map(|n| format!("统一 CUDA 12 就绪（{}）", n))
                .unwrap_or_else(|| "统一 NVIDIA CUDA 12 推理组件就绪".into());
            (true, gpu_label)
        }
        Err(err) => {
            if gpu_hw.detected && crate::qwen_engine::cuda_runtime::resolve_runtime_dir().is_none() {
                (
                    false,
                    format!(
                        "检测到 {}（驱动 {}），尚未安装按需 CUDA 12 加速包",
                        gpu_hw.name.as_deref().unwrap_or("NVIDIA GPU"),
                        gpu_hw.driver_version.as_deref().unwrap_or("未知")
                    ),
                )
            } else {
                (false, sanitize_text(&err.to_string()))
            }
        }
    };
    DiagnosticEnvironment {
        app_version: app.package_info().version.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_cores: hw.cpu_cores,
        whisper_backend: WhisperCompiledBackend::current().as_str().to_string(),
        cuda_probe_available,
        cuda_probe_detail,
    }
}

/// Remove potential local Windows/Unix user profile names or Bearer tokens from diagnostic strings.
pub(crate) fn sanitize_text(input: &str) -> String {
    static PRIVATE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(concat!(
            r#"(?i)\b(?:https?|wss?)://[^\s"']+|\bbearer\s+[^\s"']+|"#,
            r#"\b(?:api[_-]?key|access[_-]?token|token|secret|password)["']?\s*[:=]\s*["']?[^\s"',;]+|"#,
            r#"\bsk-[\w-]{8,}|[\w.+-]+@[\w.-]+\.\w+|(?:[a-z]:[\\/]|\\\\|/(?:users|home)/)[^\r\n"']*"#
        )).expect("valid diagnostic redaction pattern")
    });
    let mut out = PRIVATE.replace_all(input.trim(), "[REDACTED]").into_owned();
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.is_empty() {
            out = out.replace(&profile, "<USER>");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.is_empty() {
            out = out.replace(&home, "<USER>");
        }
    }
    out
}

fn synthetic_test_audio_16k(seconds: f32) -> Vec<f32> {
    let len = (16_000.0 * seconds) as usize;
    let mut samples = Vec::with_capacity(len);
    for i in 0..len {
        let t = i as f32 / 16_000.0;
        // Soft multi-harmonic speech-band tone (220Hz + 440Hz + 880Hz)
        let env = (t * std::f32::consts::PI / seconds).sin().max(0.0);
        let sig = 0.12 * (2.0 * std::f32::consts::PI * 220.0 * t).sin()
            + 0.08 * (2.0 * std::f32::consts::PI * 440.0 * t).sin()
            + 0.04 * (2.0 * std::f32::consts::PI * 880.0 * t).sin();
        samples.push(sig * env);
    }
    samples
}

#[tauri::command]
pub async fn get_diagnostic_environment<R: Runtime>(
    app: AppHandle<R>,
) -> Result<DiagnosticEnvironment, String> {
    Ok(collect_environment(&app).await)
}

#[tauri::command]
pub async fn test_local_transcription_model<R: Runtime>(
    app: AppHandle<R>,
    provider: String,
    model: String,
) -> Result<ModelTestReport, String> {
    let env = collect_environment(&app).await;
    if crate::audio::recording_commands::is_recording().await {
        return Ok(ModelTestReport {
            ok: false,
            category: "本地转写模型".into(),
            provider,
            model,
            backend: "N/A".into(),
            elapsed_ms: 0,
            summary: "录音进行中，无法执行模型测试".into(),
            detail: "为避免影响当前录音任务，请先停止录音再进行模型自检。".into(),
            suggestion: "停止录音后重新点击「测试模型」。".into(),
            environment: env,
        });
    }

    let started = Instant::now();
    match provider.as_str() {
        "qwen" => {
            let is_gpu = model.ends_with("-gpu");
            let backend_label = if is_gpu {
                "Qwen3-ASR 原生 CUDA GPU"
            } else {
                "Qwen3-ASR ONNX CPU"
            }
            .to_string();

            let result: Result<String, String> = async {
                let engine = crate::qwen_engine::commands::ensure_engine(&app)?;
                engine
                    .load_model(&model)
                    .await
                    .map_err(|e| format!("模型加载失败：{}", e))?;
                let text = engine
                    .transcribe(synthetic_test_audio_16k(1.2))
                    .await
                    .map_err(|e| format!("推理测试失败：{}", e))?;
                Ok(text)
            }
            .await;

            let elapsed_ms = started.elapsed().as_millis() as u64;
            match result {
                Ok(_) => Ok(ModelTestReport {
                    ok: true,
                    category: "本地转写模型".into(),
                    provider,
                    model,
                    backend: backend_label,
                    elapsed_ms,
                    summary: "模型加载与推理测试通过，可正常用于会议转写".into(),
                    detail: format!("完成模型权重校验、引擎初始化及 1.2s 音频推理闭环（耗时 {} ms）。", elapsed_ms),
                    suggestion: String::new(),
                    environment: env,
                }),
                Err(err) => {
                    let clean = sanitize_text(&err);
                    let suggestion = if is_gpu {
                        "请确认已安装最新 NVIDIA 显卡驱动且显存余量充足；如无 NVIDIA 独显，请改选 CPU 轻量版或切换联网模式。"
                    } else {
                        "请检查模型文件是否下载完整，可尝试删除后重新下载，并将下方诊断信息反馈给开发者。"
                    };
                    Ok(ModelTestReport {
                        ok: false,
                        category: "本地转写模型".into(),
                        provider,
                        model,
                        backend: backend_label,
                        elapsed_ms,
                        summary: "本地 Qwen 模型测试未通过".into(),
                        detail: clean,
                        suggestion: suggestion.into(),
                        environment: env,
                    })
                }
            }
        }
        "localWhisper" => {
            let backend_label = format!("Whisper ({})", env.whisper_backend);
            let result: Result<(), String> = async {
                crate::whisper_engine::commands::whisper_init().await?;
                let engine = {
                    let guard = crate::whisper_engine::commands::WHISPER_ENGINE
                        .lock()
                        .map_err(|_| "Whisper 引擎锁不可用".to_string())?;
                    guard
                        .as_ref()
                        .cloned()
                        .ok_or_else(|| "Whisper 引擎未初始化".to_string())?
                };
                engine
                    .load_model(&model)
                    .await
                    .map_err(|e| format!("加载 Whisper 模型失败：{}", e))?;
                let _ = engine
                    .transcribe_audio(synthetic_test_audio_16k(1.2), Some("zh".into()))
                    .await
                    .map_err(|e| format!("Whisper 推理测试失败：{}", e))?;
                Ok(())
            }
            .await;

            let elapsed_ms = started.elapsed().as_millis() as u64;
            match result {
                Ok(()) => Ok(ModelTestReport {
                    ok: true,
                    category: "本地转写模型".into(),
                    provider,
                    model,
                    backend: backend_label,
                    elapsed_ms,
                    summary: "Whisper 模型加载与推理测试通过".into(),
                    detail: format!("完成 Whisper 引擎初始化与 1.2s 推理验证（耗时 {} ms）。", elapsed_ms),
                    suggestion: String::new(),
                    environment: env,
                }),
                Err(err) => Ok(ModelTestReport {
                    ok: false,
                    category: "本地转写模型".into(),
                    provider,
                    model,
                    backend: backend_label,
                    elapsed_ms,
                    summary: "Whisper 模型测试未通过".into(),
                    detail: sanitize_text(&err),
                    suggestion: "请检查模型文件是否完整，或尝试改选较小模型（如 Medium 轻量版）；如持续报错请复制诊断信息反馈。".into(),
                    environment: env,
                }),
            }
        }
        other => Ok(ModelTestReport {
            ok: false,
            category: "本地转写模型".into(),
            provider: other.to_string(),
            model,
            backend: "未知".into(),
            elapsed_ms: 0,
            summary: format!("暂不支持测试该本地引擎：{}", other),
            detail: "请优先使用内置 Qwen3-ASR 或 Whisper 模型。".into(),
            suggestion: "切换至 Qwen3-ASR 或 Whisper 后重试。".into(),
            environment: env,
        }),
    }
}

#[tauri::command]
pub async fn test_online_transcription_connection<R: Runtime>(
    app: AppHandle<R>,
    config: MeetingApiConfig,
) -> Result<ModelTestReport, String> {
    let env = collect_environment(&app).await;
    let started = Instant::now();
    let backend_label = match config.protocol.as_str() {
        "bailian-streaming" => "百炼实时 WebSocket",
        "qwen-chat" => "Qwen 音频接口",
        _ => "OpenAI 音频兼容接口",
    }
    .to_string();

    if let Err(validation_err) = config.validate() {
        return Ok(ModelTestReport {
            ok: false,
            category: "联网转写服务".into(),
            provider: "meeting-api".into(),
            model: config.model.clone(),
            backend: backend_label,
            elapsed_ms: started.elapsed().as_millis() as u64,
            summary: "配置校验未通过".into(),
            detail: sanitize_text(&validation_err),
            suggestion: "请先补全 API 密钥、检查地址格式并勾选「允许发送会议音频」授权框。".into(),
            environment: env,
        });
    }

    if config.protocol == "bailian-streaming" {
        let probe: Result<(), String> = async {
            let mut request = config
                .endpoint
                .trim()
                .into_client_request()
                .map_err(|_| "WebSocket 地址格式无效".to_string())?;
            request.headers_mut().insert(
                "Authorization",
                format!("Bearer {}", config.api_key.trim())
                    .parse()
                    .map_err(|_| "API 密钥包含非法字符".to_string())?,
            );
            let (mut ws, _resp) = timeout(
                Duration::from_secs(12),
                tokio_tungstenite::connect_async(request),
            )
            .await
            .map_err(|_| "连接超时（12 秒），请检查网络或代理设置".to_string())?
            .map_err(|e| format!("WebSocket 握手失败：{}", e))?;
            let _ = ws.close(None).await;
            Ok(())
        }
        .await;

        let elapsed_ms = started.elapsed().as_millis() as u64;
        return match probe {
            Ok(()) => Ok(ModelTestReport {
                ok: true,
                category: "联网转写服务".into(),
                provider: "meeting-api".into(),
                model: config.model,
                backend: backend_label,
                elapsed_ms,
                summary: "百炼实时服务握手与鉴权通过".into(),
                detail: format!("已成功与百炼实时 WebSocket 服务端建立鉴权连接（耗时 {} ms），未消耗转写额度。", elapsed_ms),
                suggestion: String::new(),
                environment: env,
            }),
            Err(err) => Ok(ModelTestReport {
                ok: false,
                category: "联网转写服务".into(),
                provider: "meeting-api".into(),
                model: config.model,
                backend: backend_label,
                elapsed_ms,
                summary: "百炼实时服务连接失败".into(),
                detail: sanitize_text(&err),
                suggestion: "请核对 DashScope API Key 是否正确且已开通实时语音识别权限，并确认当前网络可直连 dashscope.aliyuncs.com。".into(),
                environment: env,
            }),
        };
    }

    // HTTP-based online transcription services (qwen-chat / openai-audio)
    let probe: Result<String, String> = async {
        let http = meeting_api::client()?;
        let url = meeting_api::route(&config.endpoint, "models");
        let mut req = http.get(&url).timeout(Duration::from_secs(12));
        if !config.api_key.trim().is_empty() {
            req = req.bearer_auth(config.api_key.trim());
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("网络请求失败：{}", e))?;
        let status = resp.status();
        if status.as_u16() == 401 || status.as_u16() == 403 {
            return Err(format!("服务端返回 HTTP {}（鉴权失败，请检查 API 密钥）", status.as_u16()));
        }
        if !status.is_success() {
            return Err(format!("服务端返回 HTTP {}，请检查 API 地址或服务状态", status.as_u16()));
        }
        Ok(format!("HTTP {} 接口连通且鉴权通过", status.as_u16()))
    }
    .await;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    match probe {
        Ok(msg) => Ok(ModelTestReport {
            ok: true,
            category: "联网转写服务".into(),
            provider: "meeting-api".into(),
            model: config.model,
            backend: backend_label,
            elapsed_ms,
            summary: "联网转写接口连接测试通过".into(),
            detail: format!("{}（耗时 {} ms）。", msg, elapsed_ms),
            suggestion: String::new(),
            environment: env,
        }),
        Err(err) => Ok(ModelTestReport {
            ok: false,
            category: "联网转写服务".into(),
            provider: "meeting-api".into(),
            model: config.model,
            backend: backend_label,
            elapsed_ms,
            summary: "联网转写接口测试未通过".into(),
            detail: sanitize_text(&err),
            suggestion: "请检查 API 基础地址（需为 HTTPS）、API 密钥权限以及当前网络连通性。".into(),
            environment: env,
        }),
    }
}

#[tauri::command]
pub async fn speaker_test_model<R: Runtime>(
    app: AppHandle<R>,
    model_id: String,
) -> Result<ModelTestReport, String> {
    let env = collect_environment(&app).await;
    let started = Instant::now();
    let display_model = speaker_models::find_spec(&model_id)
        .map(|s| s.display_name.to_string())
        .unwrap_or_else(|| model_id.clone());

    let path_result = speaker_models::resolve_exact_model_path(&app, &model_id);
    let (_, model_path) = match path_result {
        Ok(pair) => pair,
        Err(err) => {
            return Ok(ModelTestReport {
                ok: false,
                category: "说话人识别模型".into(),
                provider: "sherpa-onnx".into(),
                model: display_model,
                backend: "sherpa-onnx CPU".into(),
                elapsed_ms: started.elapsed().as_millis() as u64,
                summary: "说话人模型文件未就绪".into(),
                detail: sanitize_text(&err),
                suggestion: "请先完成该模型的下载，或切回内置默认 3D-Speaker CAM++ 模型。".into(),
                environment: env,
            });
        }
    };

    let test_audio = synthetic_test_audio_16k(1.5);
    let probe = tokio::task::spawn_blocking(move || -> Result<usize, String> {
        let extractor = SpeakerEmbeddingExtractor::create(&SpeakerEmbeddingExtractorConfig {
            model: Some(
                model_path
                    .to_str()
                    .ok_or("模型路径无效")?
                    .to_owned(),
            ),
            num_threads: 2,
            ..Default::default()
        })
        .ok_or_else(|| "无法初始化 sherpa-onnx 声纹提取器，请检查 onnxruntime 运行库是否完整".to_string())?;
        let dim = extractor.dim();
        let stream = extractor
            .create_stream()
            .ok_or_else(|| "无法创建声纹推理流".to_string())?;
        stream.accept_waveform(16_000, &test_audio);
        stream.input_finished();
        if !extractor.is_ready(&stream) {
            return Err("测试音频不足以完成声纹特征提取".into());
        }
        let embedding = extractor
            .compute(&stream)
            .ok_or_else(|| "声纹模型未返回有效特征向量".to_string())?;
        if embedding.is_empty() || !embedding.iter().all(|v| v.is_finite()) {
            return Err("声纹特征向量包含无效数值（NaN/Inf）".into());
        }
        Ok(dim.max(0) as usize)
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    match probe {
        Ok(dim) => Ok(ModelTestReport {
            ok: true,
            category: "说话人识别模型".into(),
            provider: "sherpa-onnx".into(),
            model: display_model,
            backend: "sherpa-onnx CPU".into(),
            elapsed_ms,
            summary: "说话人模型加载与声纹提取测试通过".into(),
            detail: format!("成功加载模型并提取 {}-维声纹向量（耗时 {} ms），可与转写并行运行。", dim, elapsed_ms),
            suggestion: String::new(),
            environment: env,
        }),
        Err(err) => Ok(ModelTestReport {
            ok: false,
            category: "说话人识别模型".into(),
            provider: "sherpa-onnx".into(),
            model: display_model,
            backend: "sherpa-onnx CPU".into(),
            elapsed_ms,
            summary: "说话人模型测试未通过".into(),
            detail: sanitize_text(&err),
            suggestion: "可尝试删除后重新下载该模型，或复制诊断信息反馈给开发者排查运行库问题。".into(),
            environment: env,
        }),
    }
}

#[tauri::command]
pub async fn test_summary_model<R: Runtime>(
    app: AppHandle<R>,
    provider: String,
    model: String,
    api_key: Option<String>,
    endpoint: Option<String>,
) -> Result<ModelTestReport, String> {
    let env = collect_environment(&app).await;
    let started = Instant::now();

    if model.trim().is_empty() {
        return Ok(ModelTestReport {
            ok: false,
            category: "智能纪要模型".into(),
            provider,
            model,
            backend: "未选择".into(),
            elapsed_ms: 0,
            summary: "请先选择一个纪要模型".into(),
            detail: "模型名称为空。".into(),
            suggestion: "请选择已下载的本地模型或填写云端模型名称后再测试。".into(),
            environment: env,
        });
    }

    match provider.as_str() {
        "local-agent" => {
            let result: Result<String, String> = async {
                let app_data_dir = app
                    .path()
                    .app_data_dir()
                    .map_err(|e| format!("无法定位应用数据目录：{}", e))?;
                timeout(
                    Duration::from_secs(60),
                    crate::summary::local_agent::generate_with_local_agent(
                        &app_data_dir,
                        model.trim(),
                        "你是生煎包会议助手的连通测试探针。",
                        "请只回复四个字：测试通过",
                        None,
                    ),
                )
                .await
                .map_err(|_| "本地 Agent 响应超时（60 秒），请检查其登录态、本地服务或网络连接".to_string())?
            }
            .await;

            let elapsed_ms = started.elapsed().as_millis() as u64;
            match result {
                Ok(_) => {
                    Ok(ModelTestReport {
                        ok: true,
                        category: "智能纪要模型".into(),
                        provider,
                        model,
                        backend: "本地 Agent".into(),
                        elapsed_ms,
                        summary: "本地 Agent 调用测试通过".into(),
                        detail: format!("Agent 返回正常（耗时 {} ms）。", elapsed_ms),
                        suggestion: String::new(),
                        environment: env,
                    })
                }
                Err(err) => Ok(ModelTestReport {
                    ok: false,
                    category: "智能纪要模型".into(),
                    provider,
                    model,
                    backend: "本地 CLI Agent".into(),
                    elapsed_ms,
                    summary: "本地 CLI Agent 调用失败".into(),
                    detail: sanitize_text(&err),
                    suggestion: "请确认对应 CLI（claude / codex / agy / gemini）已在本机终端正常登录可用，或填写准确的可执行文件路径。".into(),
                    environment: env,
                }),
            }
        }
        "builtin-ai" => {
            let result: Result<String, String> = async {
                let app_data_dir = app
                    .path()
                    .app_data_dir()
                    .map_err(|e| format!("无法定位应用数据目录：{}", e))?;
                timeout(
                    Duration::from_secs(90),
                    crate::summary::summary_engine::client::generate_with_builtin(
                        &app_data_dir,
                        model.trim(),
                        "你是会议助手，请简短回复。",
                        "请只回复：测试通过",
                        None,
                    ),
                )
                .await
                .map_err(|_| "内置模型加载或推理超时（90 秒），请检查内存/显存占用".to_string())?
                .map_err(|e| e.to_string())
            }
            .await;

            let elapsed_ms = started.elapsed().as_millis() as u64;
            match result {
                Ok(_) => {
                    Ok(ModelTestReport {
                        ok: true,
                        category: "智能纪要模型".into(),
                        provider,
                        model,
                        backend: "内置 llama-helper".into(),
                        elapsed_ms,
                        summary: "内置纪要模型加载与生成测试通过".into(),
                        detail: format!("模型返回正常（耗时 {} ms）。", elapsed_ms),
                        suggestion: String::new(),
                        environment: env,
                    })
                }
                Err(err) => Ok(ModelTestReport {
                    ok: false,
                    category: "智能纪要模型".into(),
                    provider,
                    model,
                    backend: "内置 llama-helper".into(),
                    elapsed_ms,
                    summary: "内置纪要模型测试未通过".into(),
                    detail: sanitize_text(&err),
                    suggestion: "请确认该模型已下载完成且内存/显存充足；若报错与显卡相关，可复制诊断信息发给开发者。".into(),
                    environment: env,
                }),
            }
        }
        "ollama" => {
            let base = endpoint
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("http://127.0.0.1:11434")
                .trim_end_matches('/')
                .to_string();
            let probe: Result<(), String> = async {
                let http = reqwest::Client::builder()
                    .timeout(Duration::from_secs(30))
                    .build()
                    .map_err(|e| e.to_string())?;
                let resp = http
                    .post(format!("{}/api/generate", base))
                    .json(&serde_json::json!({
                        "model": model.trim(),
                        "prompt": "请只回复：测试通过",
                        "stream": false,
                        "options": { "num_predict": 16 }
                    }))
                    .send()
                    .await
                    .map_err(|e| format!("无法连接 Ollama 服务（{}）：{}", base, e))?;
                let status = resp.status();
                if !status.is_success() {
                    return Err(format!("Ollama 返回 HTTP {}，请确认已拉取模型「{}」", status.as_u16(), model.trim()));
                }
                resp.json::<serde_json::Value>().await.map_err(|_| "Ollama 返回非 JSON 数据".to_string())?;
                Ok(())
            }
            .await;

            let elapsed_ms = started.elapsed().as_millis() as u64;
            match probe {
                Ok(()) => Ok(ModelTestReport {
                    ok: true,
                    category: "智能纪要模型".into(),
                    provider,
                    model,
                    backend: "Ollama 服务".into(),
                    elapsed_ms,
                    summary: "Ollama 纪要模型连接与生成测试通过".into(),
                    detail: format!("服务正常响应（耗时 {} ms）。", elapsed_ms),
                    suggestion: String::new(),
                    environment: env,
                }),
                Err(err) => Ok(ModelTestReport {
                    ok: false,
                    category: "智能纪要模型".into(),
                    provider,
                    model,
                    backend: "Ollama 服务".into(),
                    elapsed_ms,
                    summary: "Ollama 纪要模型测试未通过".into(),
                    detail: sanitize_text(&err),
                    suggestion: "请确认 Ollama 已启动、地址正确且已通过 ollama pull 下载所选模型。".into(),
                    environment: env,
                }),
            }
        }
        "custom-openai" | "openai" | "groq" | "openrouter" | "claude" => {
            let resolved_endpoint = match provider.as_str() {
                "openai" => "https://api.openai.com/v1".to_string(),
                "groq" => "https://api.groq.com/openai/v1".to_string(),
                "openrouter" => "https://openrouter.ai/api/v1".to_string(),
                "claude" => "https://api.anthropic.com/v1".to_string(),
                _ => endpoint
                    .as_deref()
                    .map(str::trim)
                    .unwrap_or("")
                    .trim_end_matches('/')
                    .to_string(),
            };
            if resolved_endpoint.is_empty() {
                return Ok(ModelTestReport {
                    ok: false,
                    category: "智能纪要模型".into(),
                    provider,
                    model,
                    backend: "云端 API".into(),
                    elapsed_ms: 0,
                    summary: "请先填写 API 基础地址".into(),
                    detail: "API 地址为空。".into(),
                    suggestion: "填写兼容 OpenAI 的接口地址后再点击测试。".into(),
                    environment: env,
                });
            }

            let key = api_key.unwrap_or_default();
            let probe: Result<String, String> = async {
                let http = reqwest::Client::builder()
                    .timeout(Duration::from_secs(25))
                    .build()
                    .map_err(|e| e.to_string())?;
                if provider == "claude" {
                    if key.trim().is_empty() {
                        return Err("请先填写 Claude API 密钥".into());
                    }
                    let resp = http
                        .post(format!("{}/messages", resolved_endpoint))
                        .header("x-api-key", key.trim())
                        .header("anthropic-version", "2023-06-01")
                        .json(&serde_json::json!({
                            "model": model.trim(),
                            "max_tokens": 16,
                            "messages": [{"role": "user", "content": "请回复：测试通过"}]
                        }))
                        .send()
                        .await
                        .map_err(|e| format!("请求失败：{}", e))?;
                    let status = resp.status();
                    if !status.is_success() {
                        return Err(format!("Claude 接口返回 HTTP {}，请检查密钥与模型 ID", status.as_u16()));
                    }
                    Ok("Claude 接口返回成功".into())
                } else {
                    let mut req = http
                        .post(format!("{}/chat/completions", resolved_endpoint))
                        .json(&serde_json::json!({
                            "model": model.trim(),
                            "max_tokens": 16,
                            "messages": [{"role": "user", "content": "请回复：测试通过"}]
                        }));
                    if !key.trim().is_empty() {
                        req = req.bearer_auth(key.trim());
                    }
                    let resp = req.send().await.map_err(|e| format!("请求失败：{}", e))?;
                    let status = resp.status();
                    if status.as_u16() == 401 || status.as_u16() == 403 {
                        return Err(format!("服务端返回 HTTP {}（鉴权失败，请检查 API 密钥）", status.as_u16()));
                    }
                    if !status.is_success() {
                        return Err(format!("服务端返回 HTTP {}，请检查接口地址与模型名称", status.as_u16()));
                    }
                    Ok(format!("HTTP {} 接口对话测试成功", status.as_u16()))
                }
            }
            .await;

            let elapsed_ms = started.elapsed().as_millis() as u64;
            match probe {
                Ok(msg) => Ok(ModelTestReport {
                    ok: true,
                    category: "智能纪要模型".into(),
                    provider,
                    model,
                    backend: "API 接口".into(),
                    elapsed_ms,
                    summary: "纪要 API 连接与生成测试通过".into(),
                    detail: format!("{}（耗时 {} ms）。", msg, elapsed_ms),
                    suggestion: String::new(),
                    environment: env,
                }),
                Err(err) => Ok(ModelTestReport {
                    ok: false,
                    category: "智能纪要模型".into(),
                    provider,
                    model,
                    backend: "API 接口".into(),
                    elapsed_ms,
                    summary: "纪要 API 测试未通过".into(),
                    detail: sanitize_text(&err),
                    suggestion: "请检查 API 地址、密钥余额与模型名称是否准确，以及当前网络是否可访问目标服务。".into(),
                    environment: env,
                }),
            }
        }
        other => Ok(ModelTestReport {
            ok: false,
            category: "智能纪要模型".into(),
            provider: other.to_string(),
            model,
            backend: "未知".into(),
            elapsed_ms: 0,
            summary: format!("不支持的纪要模型来源：{}", other),
            detail: String::new(),
            suggestion: "请选择内置模型、Ollama 或兼容 API 后重试。".into(),
            environment: env,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_text_redacts_bearer_tokens() {
        let raw = "Authorization failed: Bearer sk-secret-12345 rejected";
        let cleaned = sanitize_text(raw);
        assert!(!cleaned.contains("sk-secret-12345"));
        assert!(cleaned.contains("[REDACTED]"));
    }

    #[test]
    fn sanitize_text_removes_multiple_credentials_and_paths() {
        let raw = r#"HTTP 401 Bearer first BEARER second api_key="third" https://example.test/?token=fourth user@example.test C:\Users\Sample Name\recording"#;
        let cleaned = sanitize_text(raw);
        assert!(cleaned.contains("HTTP 401"));
        for private in ["first", "second", "third", "fourth", "example", "Sample"] {
            assert!(!cleaned.contains(private));
        }
    }

    #[test]
    fn synthetic_audio_is_bounded_and_finite() {
        let audio = synthetic_test_audio_16k(1.0);
        assert_eq!(audio.len(), 16_000);
        assert!(audio.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
    }
}
