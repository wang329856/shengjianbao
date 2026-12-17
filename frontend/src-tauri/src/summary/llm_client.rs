use reqwest::{header, Client};
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::path::PathBuf;
use std::time::Duration;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

const REQUEST_TIMEOUT_DURATION: Duration = Duration::from_secs(300);

async fn await_or_cancel<T>(
    operation: impl Future<Output = T>,
    cancellation_token: Option<&CancellationToken>,
) -> Result<T, String> {
    let Some(token) = cancellation_token else {
        return Ok(operation.await);
    };

    tokio::select! {
        biased;
        _ = token.cancelled() => Err("已取消生成纪要".to_string()),
        result = operation => Ok(result),
    }
}

// Generic structure for OpenAI-compatible API chat messages
#[derive(Debug, Serialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

// Generic structure for OpenAI-compatible API chat requests
#[derive(Debug, Serialize)]
pub struct ChatRequest {
    pub model: String,
    pub messages: Vec<ChatMessage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub top_p: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<&'static str>,
}

/// Build OpenAI-compat JSON body.
pub fn build_openai_compat_chat_body(
    provider: &LLMProvider,
    model_name: &str,
    system_prompt: &str,
    user_prompt: &str,
    max_tokens: Option<u32>,
    temperature: Option<f32>,
    top_p: Option<f32>,
) -> serde_json::Value {
    let (max_tokens_val, temperature_val, top_p_val) = if *provider == LLMProvider::CustomOpenAI {
        (max_tokens, temperature, top_p)
    } else {
        (None, None, None)
    };

    serde_json::json!(ChatRequest {
        model: model_name.to_string(),
        messages: vec![
            ChatMessage {
                role: "system".to_string(),
                content: system_prompt.to_string(),
            },
            ChatMessage {
                role: "user".to_string(),
                content: user_prompt.to_string(),
            }
        ],
        max_tokens: max_tokens_val,
        temperature: temperature_val,
        top_p: top_p_val,
        reasoning_effort: (*provider == LLMProvider::Ollama).then_some("none"),
    })
}

/// Validate explicit reasoning choices and resolve automatic DeepSeek detection.
/// URL parsing prevents credentials, paths and lookalike domains matching the official host.
pub fn validate_reasoning_config(
    endpoint: &str,
    model: &str,
    protocol: Option<&str>,
    effort: Option<&str>,
) -> Result<Option<&'static str>, String> {
    let protocol = protocol.unwrap_or("auto");
    let effort = effort.unwrap_or("default");
    if !matches!(protocol, "auto" | "deepseek" | "openai") {
        return Err("推理协议必须为 auto、deepseek 或 openai".into());
    }
    if !matches!(
        effort,
        "default" | "none" | "low" | "medium" | "high" | "max"
    ) {
        return Err("无效的推理强度".into());
    }
    let official_deepseek = reqwest::Url::parse(endpoint).ok().is_some_and(|url| {
        url.host_str()
            .is_some_and(|host| host.eq_ignore_ascii_case("api.deepseek.com"))
    }) && model.to_ascii_lowercase().starts_with("deepseek-");
    let resolved = match protocol {
        "deepseek" => Some("deepseek"),
        "openai" => Some("openai"),
        _ if official_deepseek => Some("deepseek"),
        _ => None,
    };
    if effort == "default" {
        return Ok(resolved);
    }
    match resolved {
        Some("deepseek") if effort == "medium" => {
            Err("DeepSeek 不支持 medium；请选择 none、low、high 或 max".into())
        }
        Some("openai") if effort == "max" => {
            Err("OpenAI 推理协议不支持 max；请选择 none、low、medium 或 high".into())
        }
        None => {
            Err("无法自动识别推理协议；请明确选择 DeepSeek 或 OpenAI 协议后设置推理强度".into())
        }
        _ => Ok(resolved),
    }
}

pub fn build_configured_openai_compat_chat_body(
    provider: &LLMProvider,
    model_name: &str,
    system_prompt: &str,
    user_prompt: &str,
    max_tokens: Option<u32>,
    temperature: Option<f32>,
    top_p: Option<f32>,
    endpoint: Option<&str>,
    reasoning_protocol: Option<&str>,
    reasoning_effort: Option<&str>,
) -> Result<serde_json::Value, String> {
    let mut body = build_openai_compat_chat_body(
        provider,
        model_name,
        system_prompt,
        user_prompt,
        max_tokens,
        temperature,
        top_p,
    );
    if *provider != LLMProvider::CustomOpenAI {
        return Ok(body);
    }
    let resolved = validate_reasoning_config(
        endpoint.unwrap_or_default(),
        model_name,
        reasoning_protocol,
        reasoning_effort,
    )?;
    let effort = reasoning_effort.unwrap_or("default");
    if effort == "default" {
        return Ok(body);
    }
    if resolved == Some("deepseek") {
        body["thinking"] =
            serde_json::json!({"type": if effort == "none" { "disabled" } else { "enabled" }});
        if effort != "none" {
            body["reasoning_effort"] = effort.into();
            // DeepSeek ignores temperature while thinking is enabled.
            body.as_object_mut().unwrap().remove("temperature");
        }
    } else {
        body["reasoning_effort"] = effort.into();
    }
    Ok(body)
}

// Generic structure for OpenAI-compatible API chat responses
#[derive(Deserialize, Debug)]
pub struct ChatResponse {
    pub choices: Vec<Choice>,
}

#[derive(Deserialize, Debug)]
pub struct Choice {
    pub message: MessageContent,
}

#[derive(Deserialize, Debug)]
pub struct MessageContent {
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub reasoning: Option<String>,
    #[serde(default)]
    pub reasoning_content: Option<String>,
}

// Claude-specific request structure
#[derive(Debug, Serialize)]
pub struct ClaudeRequest {
    pub model: String,
    pub max_tokens: u32,
    pub system: String,
    pub messages: Vec<ChatMessage>,
}

// Claude-specific response structure
#[derive(Deserialize, Debug)]
pub struct ClaudeChatResponse {
    pub content: Vec<ClaudeChatContent>,
}

#[derive(Deserialize, Debug)]
pub struct ClaudeChatContent {
    #[serde(rename = "type")]
    pub block_type: String,
    pub text: Option<String>,
}

impl ClaudeChatResponse {
    fn completion(&self) -> Option<LlmCompletion> {
        let content = self
            .content
            .iter()
            .find(|block| block.block_type == "text")
            .and_then(|block| block.text.as_deref())?
            .trim()
            .to_string();
        Some(LlmCompletion {
            content,
            reasoning_stripped: self
                .content
                .iter()
                .any(|block| matches!(block.block_type.as_str(), "thinking" | "redacted_thinking")),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LlmCompletion {
    pub content: String,
    pub reasoning_stripped: bool,
}

impl ChatResponse {
    fn completion(&self) -> Result<LlmCompletion, String> {
        let message = &self
            .choices
            .first()
            .ok_or("No content in LLM response")?
            .message;
        Ok(LlmCompletion {
            content: message
                .content
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string(),
            reasoning_stripped: [
                message.reasoning.as_deref(),
                message.reasoning_content.as_deref(),
            ]
            .into_iter()
            .flatten()
            .any(|reasoning| !reasoning.trim().is_empty()),
        })
    }
}

pub(crate) fn ollama_rejects_reasoning_effort(status: reqwest::StatusCode, body: &str) -> bool {
    if !matches!(status.as_u16(), 400 | 422) {
        return false;
    }

    let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
        return false;
    };
    let matches_field = |value: Option<&serde_json::Value>| {
        value
            .and_then(serde_json::Value::as_str)
            .is_some_and(|field| field.eq_ignore_ascii_case("reasoning_effort"))
    };
    if matches_field(value.get("param"))
        || matches_field(value.get("field"))
        || matches_field(value.get("error").and_then(|error| error.get("param")))
        || matches_field(value.get("error").and_then(|error| error.get("field")))
    {
        return true;
    }

    let matches_message = [
        value.as_str(),
        value.get("error").and_then(serde_json::Value::as_str),
        value.get("message").and_then(serde_json::Value::as_str),
        value
            .get("error")
            .and_then(|error| error.get("message"))
            .and_then(serde_json::Value::as_str),
    ]
    .into_iter()
    .flatten()
    .any(|message| {
        let message = message.to_ascii_lowercase();
        message.contains("reasoning_effort")
            || (message.contains("think value")
                && message.contains("none")
                && (message.contains("not supported") || message.contains("invalid")))
    });
    matches_message
}
/// LLM Provider enumeration for multi-provider support
#[derive(Debug, Clone, PartialEq)]
pub enum LLMProvider {
    OpenAI,
    Claude,
    Groq,
    Ollama,
    OpenRouter,
    BuiltInAI,
    CustomOpenAI,
    LocalAgent,
}

impl LLMProvider {
    /// Parse provider from string (case-insensitive)
    pub fn from_str(s: &str) -> Result<Self, String> {
        match s.to_lowercase().as_str() {
            "openai" => Ok(Self::OpenAI),
            "claude" => Ok(Self::Claude),
            "groq" => Ok(Self::Groq),
            "ollama" => Ok(Self::Ollama),
            "openrouter" => Ok(Self::OpenRouter),
            "builtin-ai" | "local-llama" | "localllama" => Ok(Self::BuiltInAI),
            "custom-openai" => Ok(Self::CustomOpenAI),
            "local-agent" | "cli-agent" => Ok(Self::LocalAgent),
            _ => Err(format!("Unsupported LLM provider: {}", s)),
        }
    }
}

/// Generates a summary using the specified LLM provider
///
/// # Arguments
/// * `client` - Reqwest HTTP client (reused for performance)
/// * `provider` - The LLM provider to use
/// * `model_name` - The specific model to use (e.g., "gpt-4", "claude-3-opus")
/// * `api_key` - API key for the provider (not needed for Ollama)
/// * `system_prompt` - System instructions for the LLM
/// * `user_prompt` - User query/content to process
/// * `ollama_endpoint` - Optional custom Ollama endpoint (defaults to localhost:11434)
/// * `custom_openai_endpoint` - Optional custom OpenAI-compatible endpoint
/// * `max_tokens` - Optional max tokens (for CustomOpenAI provider)
/// * `temperature` - Optional temperature (for CustomOpenAI provider)
/// * `top_p` - Optional top_p (for CustomOpenAI provider)
/// * `reasoning_protocol` - Optional custom provider protocol (auto, deepseek, openai)
/// * `reasoning_effort` - Optional custom provider reasoning setting; default sends no controls
/// * `app_data_dir` - Optional app data directory (for BuiltInAI provider)
/// * `cancellation_token` - Optional token to cancel the request
///
/// The generated visible content and whether private reasoning was removed.
pub(crate) async fn generate_summary(
    client: &Client,
    provider: &LLMProvider,
    model_name: &str,
    api_key: &str,
    system_prompt: &str,
    user_prompt: &str,
    ollama_endpoint: Option<&str>,
    custom_openai_endpoint: Option<&str>,
    max_tokens: Option<u32>,
    temperature: Option<f32>,
    top_p: Option<f32>,
    reasoning_protocol: Option<&str>,
    reasoning_effort: Option<&str>,
    app_data_dir: Option<&PathBuf>,
    cancellation_token: Option<&CancellationToken>,
) -> Result<LlmCompletion, String> {
    generate_with_pdf(None, client, provider, model_name, api_key, system_prompt, user_prompt,
        ollama_endpoint, custom_openai_endpoint, max_tokens, temperature, top_p, reasoning_protocol,
        reasoning_effort, app_data_dir, cancellation_token).await
}

#[test]
fn pdf_is_attached_to_the_user_message_only() {
    for (provider,kind) in [(LLMProvider::OpenAI,"file"),(LLMProvider::Claude,"document")] {
        let mut body=serde_json::json!({"messages":[{"content":"system"},{"content":"原文"}]});
        attach_reference(&mut body,&provider,"JVBERi0=","原文").unwrap();
        assert_eq!(body["messages"][0]["content"],"system");
        assert_eq!(body["messages"][1]["content"][0]["type"],kind);
        assert_eq!(body["messages"][1]["content"][1]["text"],"原文");
    }
}

fn attach_reference(body:&mut serde_json::Value,provider:&LLMProvider,pdf:&str,prompt:&str) -> Result<(), String> {
    let attachment=match provider {
        LLMProvider::Claude => serde_json::json!({"type":"document","source":{"type":"base64","media_type":"application/pdf","data":pdf}}),
        LLMProvider::OpenAI => serde_json::json!({"type":"file","file":{"filename":"reference.pdf","file_data":format!("data:application/pdf;base64,{pdf}")}}),
        _=>return Err("该模型接口不支持原件，请使用提取文本".into()),
    };
    let message=body["messages"].as_array_mut().and_then(|list|list.last_mut()).ok_or("模型消息为空")?;
    message["content"]=serde_json::json!([attachment,{"type":"text","text":prompt}]);
    Ok(())
}

pub(crate) async fn generate_with_pdf(
    pdf:Option<&str>, client:&Client, provider:&LLMProvider, model_name:&str, api_key:&str,
    system_prompt:&str, user_prompt:&str, ollama_endpoint:Option<&str>, custom_openai_endpoint:Option<&str>,
    max_tokens:Option<u32>, temperature:Option<f32>, top_p:Option<f32>, reasoning_protocol:Option<&str>,
    reasoning_effort:Option<&str>, app_data_dir:Option<&PathBuf>, cancellation_token:Option<&CancellationToken>,
) -> Result<LlmCompletion, String> {
    // Check if cancelled before starting
    if let Some(token) = cancellation_token {
        if token.is_cancelled() {
            return Err("已取消生成纪要".to_string());
        }
    }

    // Handle LocalAgent CLI provider (Claude Code, Codex CLI, Antigravity CLI, Gemini CLI, Custom)
    if provider == &LLMProvider::LocalAgent {
        let app_data_dir = app_data_dir
            .ok_or_else(|| "app_data_dir is required for LocalAgent provider".to_string())?;
        return crate::summary::local_agent::generate_with_local_agent(
            app_data_dir,
            model_name,
            system_prompt,
            user_prompt,
            cancellation_token,
        )
        .await
        .map(|content| LlmCompletion {
            content,
            reasoning_stripped: false,
        });
    }

    // Handle BuiltInAI provider separately (uses local sidecar, no HTTP API)
    if provider == &LLMProvider::BuiltInAI {
        let app_data_dir = app_data_dir
            .ok_or_else(|| "app_data_dir is required for BuiltInAI provider".to_string())?;

        return crate::summary::summary_engine::generate_with_builtin(
            app_data_dir,
            model_name,
            system_prompt,
            user_prompt,
            cancellation_token,
        )
        .await
        .map(|content| LlmCompletion {
            content,
            reasoning_stripped: false,
        })
        .map_err(|e| e.to_string());
    }

    let (api_url, mut headers) = match provider {
        LLMProvider::OpenAI => (
            "https://api.openai.com/v1/chat/completions".to_string(),
            header::HeaderMap::new(),
        ),
        LLMProvider::Groq => (
            "https://api.groq.com/openai/v1/chat/completions".to_string(),
            header::HeaderMap::new(),
        ),
        LLMProvider::OpenRouter => (
            "https://openrouter.ai/api/v1/chat/completions".to_string(),
            header::HeaderMap::new(),
        ),
        LLMProvider::Ollama => {
            let host = ollama_endpoint
                .map(|s| s.to_string())
                .unwrap_or_else(|| "http://localhost:11434".to_string());
            (
                format!("{}/v1/chat/completions", host),
                header::HeaderMap::new(),
            )
        }
        LLMProvider::CustomOpenAI => {
            let endpoint = custom_openai_endpoint
                .ok_or_else(|| "Custom OpenAI endpoint not configured".to_string())?;
            (
                format!("{}/chat/completions", endpoint.trim_end_matches('/')),
                header::HeaderMap::new(),
            )
        }
        LLMProvider::Claude => {
            let mut header_map = header::HeaderMap::new();
            header_map.insert(
                "x-api-key",
                api_key
                    .parse()
                    .map_err(|_| "Invalid API key format".to_string())?,
            );
            header_map.insert(
                "anthropic-version",
                "2023-06-01"
                    .parse()
                    .map_err(|_| "Invalid anthropic version".to_string())?,
            );
            (
                "https://api.anthropic.com/v1/messages".to_string(),
                header_map,
            )
        }
        LLMProvider::BuiltInAI | LLMProvider::LocalAgent => {
            // These cases are handled earlier with early returns
            unreachable!("BuiltInAI and LocalAgent are handled before this match statement")
        }
    };

    // Add authorization header for non-Claude providers
    if provider != &LLMProvider::Claude {
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", api_key)
                .parse()
                .map_err(|_| "Invalid authorization header".to_string())?,
        );
    }
    headers.insert(
        header::CONTENT_TYPE,
        "application/json"
            .parse()
            .map_err(|_| "Invalid content type".to_string())?,
    );

    // Build request body based on provider
    let mut request_body = if provider != &LLMProvider::Claude {
        build_configured_openai_compat_chat_body(
            provider,
            model_name,
            system_prompt,
            user_prompt,
            max_tokens,
            temperature,
            top_p,
            custom_openai_endpoint,
            reasoning_protocol,
            reasoning_effort,
        )?
    } else {
        serde_json::json!(ClaudeRequest {
            system: system_prompt.to_string(),
            model: model_name.to_string(),
            // Shared budget: on models with thinking enabled by default this
            // covers thinking tokens as well as the answer.
            max_tokens: 8192,
            messages: vec![ChatMessage {
                role: "user".to_string(),
                content: user_prompt.to_string(),
            }]
        })
    };

    if let Some(data)=pdf.filter(|_|matches!(provider, LLMProvider::OpenAI|LLMProvider::Claude)) {
        attach_reference(&mut request_body,provider,data,user_prompt)?;
    }
    info!(
        "🐞 LLM Request to {}: model={}",
        provider_name(provider),
        model_name
    );

    // Send request with timeout and cancellation support
    let request_future = client
        .post(api_url.clone())
        .headers(headers.clone())
        .json(&request_body)
        .timeout(REQUEST_TIMEOUT_DURATION)
        .send();

    // Use tokio::select to race between cancellation and request completion
    let response = if let Some(token) = cancellation_token {
        tokio::select! {
            result = request_future => {
                result.map_err(|e| {
                    if e.is_timeout() {
                        format!(
                            "LLM request timed out after {} seconds",
                            REQUEST_TIMEOUT_DURATION.as_secs()
                        )
                    } else {
                        format!("Failed to send request to LLM: {}", e)
                    }
                })?
            }
            _ = token.cancelled() => {
                return Err("已取消生成纪要".to_string());
            }
        }
    } else {
        request_future.await.map_err(|e| {
            if e.is_timeout() {
                format!(
                    "LLM request timed out after {} seconds",
                    REQUEST_TIMEOUT_DURATION.as_secs()
                )
            } else {
                format!("Failed to send request to LLM: {}", e)
            }
        })?
    };

    let response = if response.status().is_success() {
        response
    } else {
        let status = response.status();
        let error_body = await_or_cancel(response.text(), cancellation_token)
            .await?
            .unwrap_or_else(|error| format!("Failed to read LLM error response body: {error}"));
        if provider != &LLMProvider::Ollama || !ollama_rejects_reasoning_effort(status, &error_body)
        {
            return Err(format!(
                "LLM API request failed with status {}: {}",
                status, error_body
            ));
        }

        warn!("Ollama rejected reasoning_effort; retrying once without it");
        let mut retry_body = request_body;
        retry_body
            .as_object_mut()
            .ok_or_else(|| "Failed to prepare Ollama compatibility retry".to_string())?
            .remove("reasoning_effort");
        let retry_future = client
            .post(api_url)
            .headers(headers)
            .json(&retry_body)
            .timeout(REQUEST_TIMEOUT_DURATION)
            .send();
        await_or_cancel(retry_future, cancellation_token)
            .await?
            .map_err(|e| {
                if e.is_timeout() {
                    format!(
                        "LLM retry request timed out after {} seconds",
                        REQUEST_TIMEOUT_DURATION.as_secs()
                    )
                } else {
                    format!("Failed to send retry request to LLM: {}", e)
                }
            })?
    };

    if !response.status().is_success() {
        let status = response.status();
        let error_body = await_or_cancel(response.text(), cancellation_token)
            .await?
            .unwrap_or_else(|error| format!("Failed to read LLM error response body: {error}"));
        return Err(format!(
            "LLM API request failed with status {}: {}",
            status, error_body
        ));
    }

    // Parse response based on provider
    if provider == &LLMProvider::Claude {
        let chat_response =
            await_or_cancel(response.json::<ClaudeChatResponse>(), cancellation_token)
                .await?
                .map_err(|e| format!("Failed to parse LLM response: {}", e))?;

        info!("🐞 LLM Response received from Claude");

        let completion = chat_response
            .completion()
            .ok_or("No text content in LLM response")?;
        Ok(completion)
    } else {
        let chat_response = await_or_cancel(response.json::<ChatResponse>(), cancellation_token)
            .await?
            .map_err(|e| format!("Failed to parse LLM response: {}", e))?;

        info!("🐞 LLM Response received from {}", provider_name(provider));
        chat_response.completion()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{cell::Cell, task::Poll};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
        sync::oneshot,
        time::{timeout, Duration},
    };

    async fn read_http_request(stream: &mut tokio::net::TcpStream) -> Vec<u8> {
        let mut request = Vec::new();
        let mut buffer = [0_u8; 1024];

        loop {
            let bytes_read = stream.read(&mut buffer).await.unwrap();
            assert_ne!(bytes_read, 0, "connection closed before completing request");
            request.extend_from_slice(&buffer[..bytes_read]);

            let Some(headers_end) = request
                .windows(4)
                .position(|window| window == b"\r\n\r\n")
                .map(|position| position + 4)
            else {
                continue;
            };
            let content_length = std::str::from_utf8(&request[..headers_end])
                .unwrap()
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().unwrap())
                })
                .expect("request should have Content-Length");
            if request.len() >= headers_end + content_length {
                return request;
            }
        }
    }

    fn request_json(request: &[u8]) -> serde_json::Value {
        let headers_end = request
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .map(|position| position + 4)
            .expect("request should contain complete headers");
        serde_json::from_slice(&request[headers_end..]).expect("request body should be valid JSON")
    }

    fn reasoning_body(
        endpoint: &str,
        protocol: Option<&str>,
        effort: Option<&str>,
    ) -> Result<serde_json::Value, String> {
        build_configured_openai_compat_chat_body(
            &LLMProvider::CustomOpenAI,
            "deepseek-flash",
            "sys",
            "user",
            Some(2048),
            Some(0.4),
            Some(0.8),
            Some(endpoint),
            protocol,
            effort,
        )
    }

    #[test]
    fn reasoning_defaults_preserve_legacy_body_and_omit_private_controls() {
        let legacy = build_openai_compat_chat_body(
            &LLMProvider::CustomOpenAI,
            "deepseek-flash",
            "sys",
            "user",
            Some(2048),
            Some(0.4),
            Some(0.8),
        );
        assert_eq!(
            reasoning_body("https://api.deepseek.com/v1", None, None).unwrap(),
            legacy
        );
        assert_eq!(
            reasoning_body("https://proxy.test/v1", Some("deepseek"), Some("default")).unwrap(),
            legacy
        );
    }

    #[test]
    fn reasoning_protocol_controls_are_explicit_and_validated() {
        let endpoint = "https://api.deepseek.com/v1";
        let disabled = reasoning_body(endpoint, None, Some("none")).unwrap();
        assert_eq!(disabled["thinking"]["type"], "disabled");
        assert!(disabled.get("reasoning_effort").is_none());
        for effort in ["low", "high", "max"] {
            let body = reasoning_body(endpoint, None, Some(effort)).unwrap();
            assert_eq!(body["thinking"]["type"], "enabled");
            assert_eq!(body["reasoning_effort"], effort);
            assert!(body.get("temperature").is_none());
            assert_eq!(body["top_p"].as_f64(), Some(0.8_f32 as f64));
        }
        assert!(reasoning_body(endpoint, None, Some("medium")).is_err());
        for endpoint in [
            "https://api.deepseek.com.evil.test",
            "https://api.deepseek.com@evil.test",
            "https://evil.test/api.deepseek.com",
        ] {
            assert!(reasoning_body(endpoint, None, Some("high")).is_err());
            assert!(reasoning_body(endpoint, None, None)
                .unwrap()
                .get("thinking")
                .is_none());
        }
        assert_eq!(
            reasoning_body("https://proxy.test", Some("deepseek"), Some("max")).unwrap()
                ["reasoning_effort"],
            "max"
        );
        for effort in ["none", "low", "medium", "high"] {
            let body = reasoning_body("https://proxy.test", Some("openai"), Some(effort)).unwrap();
            assert_eq!(body["reasoning_effort"], effort);
            assert!(body.get("thinking").is_none());
        }
        assert!(reasoning_body(endpoint, Some("openai"), Some("max")).is_err());
        assert!(reasoning_body(endpoint, Some("invalid"), None).is_err());
        assert!(reasoning_body(endpoint, None, Some("invalid")).is_err());
    }

    #[tokio::test]
    async fn final_summary_uses_free_template_with_text_fallback() {
        use crate::summary::processor::{generate_meeting_summary, SummaryDetail};
        let listener=TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint=format!("http://{}",listener.local_addr().unwrap());
        let server=tokio::spawn(async move {
            let (mut stream,_)=listener.accept().await.unwrap();
            let body=request_json(&read_http_request(&mut stream).await);
            let messages=&body["messages"];
            assert!(messages[0]["content"].as_str().unwrap().contains("不得沿用"));
            let user=messages[1]["content"].as_str().unwrap();
            assert!(user.contains("|事项|日期|") && user.contains("周五试运行"));
            assert!(!user.contains("JVBER"));
            assert!(messages[0]["content"].as_str().unwrap().contains("SJ_NOTES"));
            let response=json!({"choices":[{"message":{"content":"## 决定\n周五试运行\n<!--SJ_NOTES\n{\"memories\":[{\"kind\":\"decision\",\"body\":\"周五试运行\",\"quote\":\"决定周五试运行\"}],\"hotwords\":[]}\n-->"}}]}).to_string();
            let reply=format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",response.len(),response);
            stream.write_all(reply.as_bytes()).await.unwrap();
        });
        let raw=json!({"name":"排期","description":"测试","free":{"reference":true,"markdown":"|事项|日期|","pdf":"JVBERi0="}});
        let template=crate::summary::templates::validate_and_parse_template(&raw.to_string()).unwrap();
        let summary=timeout(Duration::from_secs(5),generate_meeting_summary(
            &Client::new(),&LLMProvider::CustomOpenAI,"fixture","","本次决定周五试运行","","free_fixture",&template,
            40000,None,Some(&endpoint),None,None,None,None,None,None,None,Some("zh"),None,SummaryDetail::Normal,Default::default()
        )).await.unwrap().unwrap();
        server.await.unwrap();
        assert_eq!(summary.final_markdown,"## 决定\n周五试运行");
        assert_eq!(summary.suggestions.unwrap()["memories"][0]["kind"], "decision");
    }

    #[tokio::test]
    async fn explicit_deepseek_proxy_sends_controls_and_keeps_reasoning_private() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let request = read_http_request(&mut stream).await;
            let body = request_json(&request);
            assert_eq!(body["thinking"]["type"], "enabled");
            assert_eq!(body["reasoning_effort"], "max");
            assert_eq!(body["model"], "deepseek-flash");
            let response = br#"{"choices":[{"message":{"content":"Visible summary.","reasoning_content":"private thoughts"}}]}"#;
            let headers = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                response.len()
            );
            stream.write_all(headers.as_bytes()).await.unwrap();
            stream.write_all(response).await.unwrap();
        });
        let completion = timeout(
            Duration::from_secs(2),
            generate_summary(
                &Client::new(),
                &LLMProvider::CustomOpenAI,
                "deepseek-flash",
                "",
                "sys",
                "user",
                None,
                Some(&endpoint),
                Some(2048),
                None,
                None,
                Some("deepseek"),
                Some("max"),
                None,
                None,
            ),
        )
        .await
        .unwrap()
        .unwrap();
        server.await.unwrap();
        assert_eq!(completion.content, "Visible summary.");
        assert!(completion.reasoning_stripped);
    }

    #[test]
    fn only_ollama_disables_reasoning_and_custom_sampling_is_preserved() {
        for provider in [
            LLMProvider::OpenAI,
            LLMProvider::Groq,
            LLMProvider::OpenRouter,
            LLMProvider::CustomOpenAI,
        ] {
            assert!(build_openai_compat_chat_body(
                &provider, "model", "sys", "user", None, None, None
            )
            .get("reasoning_effort")
            .is_none());
        }
        let ollama = build_openai_compat_chat_body(
            &LLMProvider::Ollama,
            "model",
            "sys",
            "user",
            None,
            None,
            None,
        );
        assert_eq!(ollama["reasoning_effort"], "none");
        let custom = build_openai_compat_chat_body(
            &LLMProvider::CustomOpenAI,
            "model",
            "sys",
            "user",
            Some(12),
            Some(0.3),
            Some(0.8),
        );
        assert_eq!(custom["max_tokens"], 12);
        assert_eq!(custom["temperature"].as_f64(), Some(0.3_f32 as f64));
        assert_eq!(custom["top_p"].as_f64(), Some(0.8_f32 as f64));
    }

    #[test]
    fn compatible_reasoning_is_separate_from_visible_content() {
        for message in [
            json!({"reasoning_content": "private"}),
            json!({"content": null, "reasoning_content": "private"}),
        ] {
            let response: ChatResponse = serde_json::from_value(json!({
                "choices": [{"message": message}]
            }))
            .unwrap();
            assert_eq!(
                response.completion().unwrap(),
                LlmCompletion {
                    content: String::new(),
                    reasoning_stripped: true,
                }
            );
        }
    }

    #[test]
    fn legacy_ollama_rejection_requires_compatible_error() {
        assert!(ollama_rejects_reasoning_effort(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error":{"param":"reasoning_effort"}}"#,
        ));
        assert!(ollama_rejects_reasoning_effort(
            reqwest::StatusCode::UNPROCESSABLE_ENTITY,
            r#"{"message":"Unsupported parameter 'ReAsOnInG_EfFoRt'."}"#,
        ));
        assert!(ollama_rejects_reasoning_effort(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"error":"think value \"none\" is not supported for this model"}"#,
        ));
        assert!(!ollama_rejects_reasoning_effort(
            reqwest::StatusCode::BAD_REQUEST,
            r#"{"message":"invalid model"}"#,
        ));
        assert!(!ollama_rejects_reasoning_effort(
            reqwest::StatusCode::UNAUTHORIZED,
            r#"{"error":{"param":"reasoning_effort"}}"#,
        ));
        assert!(!ollama_rejects_reasoning_effort(
            reqwest::StatusCode::INTERNAL_SERVER_ERROR,
            r#"{"error":"think value \"none\" is not supported"}"#,
        ));
    }

    #[tokio::test]
    async fn cancellation_prevents_compatibility_io_from_being_polled() {
        let cancellation_token = CancellationToken::new();
        cancellation_token.cancel();
        let polled = Cell::new(false);

        let result = await_or_cancel(
            std::future::poll_fn(|_| {
                polled.set(true);
                Poll::<()>::Pending
            }),
            Some(&cancellation_token),
        )
        .await;

        assert_eq!(result, Err("已取消生成纪要".to_string()));
        assert!(!polled.get());
    }

    #[tokio::test]
    async fn cancellation_during_failed_legacy_ollama_retry_body_returns_promptly() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (retry_headers_sent, mut retry_headers_ready) = oneshot::channel();
        let (release_retry_body, retry_body_released) = oneshot::channel();

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let request = read_http_request(&mut stream).await;
            let body = request_json(&request);
            assert_eq!(body["reasoning_effort"], "none");

            let rejection_body = br#"{"error":{"param":"reasoning_effort"}}"#;
            let rejection_headers = format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                rejection_body.len()
            );
            stream
                .write_all(rejection_headers.as_bytes())
                .await
                .unwrap();
            stream.write_all(rejection_body).await.unwrap();
            stream.flush().await.unwrap();
            drop(stream);

            let (mut stream, _) = listener.accept().await.unwrap();
            let request = read_http_request(&mut stream).await;
            let body = request_json(&request);
            assert!(body.get("reasoning_effort").is_none());

            stream
                .write_all(
                    b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 4\r\nConnection: close\r\n\r\n",
                )
                .await
                .unwrap();
            stream.flush().await.unwrap();
            let _ = retry_headers_sent.send(());
            let _ = retry_body_released.await;
            let _ = stream.write_all(b"fail").await;
        });

        let client = Client::new();
        let cancellation_token = CancellationToken::new();
        let endpoint = format!("http://{address}");
        let generation = generate_summary(
            &client,
            &LLMProvider::Ollama,
            "model",
            "",
            "system",
            "user",
            Some(&endpoint),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(&cancellation_token),
        );
        tokio::pin!(generation);

        tokio::select! {
            biased;
            result = &mut generation => panic!("generation ended before retry headers: {result:?}"),
            _ = &mut retry_headers_ready => {}
        }

        cancellation_token.cancel();
        let completion = timeout(Duration::from_secs(1), &mut generation).await;
        let _ = release_retry_body.send(());
        let released_completion = if completion.is_err() {
            Some(timeout(Duration::from_secs(1), &mut generation).await)
        } else {
            None
        };
        server.await.unwrap();

        let result = completion.unwrap_or_else(|_| {
            released_completion
                .expect("generation should be awaited after releasing the retry body")
                .expect("generation should finish after releasing the retry body")
        });
        assert_eq!(result, Err("已取消生成纪要".to_string()));
    }

    #[tokio::test]
    async fn cancellation_during_successful_legacy_ollama_retry_body_returns_promptly() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (retry_headers_sent, mut retry_headers_ready) = oneshot::channel();
        let (release_retry_body, retry_body_released) = oneshot::channel();

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let request = read_http_request(&mut stream).await;
            let body = request_json(&request);
            assert_eq!(body["reasoning_effort"], "none");

            let rejection_body = br#"{"error":{"param":"reasoning_effort"}}"#;
            let rejection_headers = format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                rejection_body.len()
            );
            stream
                .write_all(rejection_headers.as_bytes())
                .await
                .unwrap();
            stream.write_all(rejection_body).await.unwrap();
            stream.flush().await.unwrap();
            drop(stream);

            let (mut stream, _) = listener.accept().await.unwrap();
            let request = read_http_request(&mut stream).await;
            let body = request_json(&request);
            assert!(body.get("reasoning_effort").is_none());

            let completion_body = br#"{"choices":[{"message":{"content":"Meeting summary."}}]}"#;
            let completion_headers = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                completion_body.len()
            );
            stream
                .write_all(completion_headers.as_bytes())
                .await
                .unwrap();
            stream.flush().await.unwrap();
            tokio::time::sleep(Duration::from_millis(100)).await;
            let _ = retry_headers_sent.send(());
            let _ = retry_body_released.await;
            let _ = stream.write_all(completion_body).await;
        });

        let client = Client::new();
        let cancellation_token = CancellationToken::new();
        let endpoint = format!("http://{address}");
        let generation = generate_summary(
            &client,
            &LLMProvider::Ollama,
            "model",
            "",
            "system",
            "user",
            Some(&endpoint),
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            Some(&cancellation_token),
        );
        tokio::pin!(generation);

        tokio::select! {
            biased;
            result = &mut generation => panic!("generation ended before retry headers: {result:?}"),
            _ = &mut retry_headers_ready => {}
        }

        cancellation_token.cancel();
        let completion = timeout(Duration::from_secs(1), &mut generation).await;
        let _ = release_retry_body.send(());
        if completion.is_err() {
            let _ = timeout(Duration::from_secs(1), &mut generation).await;
        }
        server.await.unwrap();

        let result =
            completion.expect("generation should observe cancellation before retry body release");
        assert_eq!(result, Err("已取消生成纪要".to_string()));
    }

    #[tokio::test]
    async fn legacy_ollama_retry_without_reasoning_effort_returns_completion() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let request = read_http_request(&mut stream).await;
            let body = request_json(&request);
            assert_eq!(body["reasoning_effort"], "none");

            let rejection_body = br#"{"error":{"param":"reasoning_effort"}}"#;
            let rejection_headers = format!(
                "HTTP/1.1 400 Bad Request\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                rejection_body.len()
            );
            stream
                .write_all(rejection_headers.as_bytes())
                .await
                .unwrap();
            stream.write_all(rejection_body).await.unwrap();
            stream.flush().await.unwrap();
            drop(stream);

            let (mut stream, _) = listener.accept().await.unwrap();
            let request = read_http_request(&mut stream).await;
            let body = request_json(&request);
            assert!(body.get("reasoning_effort").is_none());

            let completion_body = br#"{"choices":[{"message":{"content":"Meeting summary."}}]}"#;
            let completion_headers = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                completion_body.len()
            );
            stream
                .write_all(completion_headers.as_bytes())
                .await
                .unwrap();
            stream.write_all(completion_body).await.unwrap();
            stream.flush().await.unwrap();
        });

        let client = Client::new();
        let cancellation_token = CancellationToken::new();
        let endpoint = format!("http://{address}");
        let completion = timeout(
            Duration::from_secs(1),
            generate_summary(
                &client,
                &LLMProvider::Ollama,
                "model",
                "",
                "system",
                "user",
                Some(&endpoint),
                None,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(&cancellation_token),
            ),
        )
        .await;
        server.await.unwrap();

        assert_eq!(
            completion
                .expect("generation should finish after the compatibility retry")
                .unwrap(),
            LlmCompletion {
                content: "Meeting summary.".to_string(),
                reasoning_stripped: false,
            }
        );
    }

    #[test]
    fn claude_response_uses_exact_block_types() {
        let response: ClaudeChatResponse = serde_json::from_value(json!({
            "content": [
                {"type": "analysis", "text": "not visible"},
                {"type": "thinking", "thinking": "private"},
                {"type": "text", "text": "Meeting summary."}
            ]
        }))
        .unwrap();
        assert_eq!(
            response.completion(),
            Some(LlmCompletion {
                content: "Meeting summary.".to_string(),
                reasoning_stripped: true,
            })
        );
    }
}

/// Helper function to get provider name for logging
fn provider_name(provider: &LLMProvider) -> &str {
    match provider {
        LLMProvider::OpenAI => "OpenAI",
        LLMProvider::Claude => "Claude",
        LLMProvider::Groq => "Groq",
        LLMProvider::Ollama => "Ollama",
        LLMProvider::BuiltInAI => "Built-in AI",
        LLMProvider::OpenRouter => "OpenRouter",
        LLMProvider::CustomOpenAI => "Custom OpenAI",
        LLMProvider::LocalAgent => "Local CLI Agent",
    }
}
