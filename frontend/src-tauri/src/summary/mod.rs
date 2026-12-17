/// Summary module - handles all meeting summary generation functionality
///
/// This module contains:
/// - LLM client for communicating with various AI providers (OpenAI, Claude, Groq, Ollama, OpenRouter, CustomOpenAI)
/// - Processor for chunking transcripts and generating summaries
/// - Service layer for orchestrating summary generation
/// - Templates for structured meeting summary generation
/// - Tauri commands for frontend integration
use serde::{Deserialize, Serialize};

/// Custom OpenAI-compatible endpoint configuration
/// Stored as JSON in the database and used for connecting to any OpenAI-compatible API server
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomOpenAIConfig {
    /// Base URL of the OpenAI-compatible API endpoint (e.g., "http://localhost:8000/v1")
    pub endpoint: String,
    /// API key for authentication (optional if server doesn't require it)
    #[serde(rename = "apiKey")]
    pub api_key: Option<String>,
    /// Model identifier to use (e.g., "gpt-4", "llama-3-70b", "mistral-7b")
    pub model: String,
    /// Maximum tokens for completion (optional)
    #[serde(rename = "maxTokens")]
    pub max_tokens: Option<i32>,
    /// Temperature parameter (0.0-2.0, optional)
    pub temperature: Option<f32>,
    /// Top-P sampling parameter (0.0-1.0, optional)
    #[serde(rename = "topP")]
    pub top_p: Option<f32>,
    #[serde(
        rename = "reasoningProtocol",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub reasoning_protocol: Option<String>,
    #[serde(
        rename = "reasoningEffort",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub reasoning_effort: Option<String>,
}

pub mod commands;
pub mod note_images;
pub mod local_agent;
pub(crate) mod model_settings;
pub(crate) mod language_detection;
pub mod llm_client;
pub(crate) mod metadata;
pub mod processor;
pub mod service;
pub mod summary_engine;
pub mod template_commands;
pub mod templates;

#[tauri::command]
pub async fn can_restore_summary(state: tauri::State<'_, crate::state::AppState>, meeting_id: String) -> Result<bool, String> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM summary_processes WHERE meeting_id=? AND lower(status)<>'pending' AND result_backup IS NOT NULL AND result_backup IS NOT result)")
        .bind(meeting_id).fetch_one(state.db_manager.pool()).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn restore_summary(state: tauri::State<'_, crate::state::AppState>, meeting_id: String) -> Result<String, String> {
    let mut tx = state.db_manager.pool().begin().await.map_err(|e| e.to_string())?;
    let restored: String = sqlx::query_scalar("UPDATE summary_processes SET result=result_backup, result_backup=NULL, result_backup_timestamp=NULL, status='completed', error=NULL, updated_at=? WHERE meeting_id=? AND lower(status)<>'pending' AND result_backup IS NOT NULL AND result_backup IS NOT result RETURNING result")
        .bind(chrono::Utc::now()).bind(&meeting_id).fetch_optional(&mut *tx).await.map_err(|e| e.to_string())?
        .ok_or("没有可恢复的上一版纪要，或生成任务正在运行")?;
    let value = commands::redact_flagged_reasoning(serde_json::from_str(&restored).map_err(|_| "上一版纪要数据损坏")?);
    if !commands::summary_is_renderable(&value) { return Err("上一版纪要没有可显示的内容".into()); }
    sqlx::query("UPDATE meetings SET updated_at=? WHERE id=?").bind(chrono::Utc::now()).bind(meeting_id)
        .execute(&mut *tx).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(value.to_string())
}

// Re-export Tauri commands (with their generated __cmd__ variants)
pub use commands::{
    __cmd__api_cancel_summary, __cmd__api_detect_transcript_summary_language,
    __cmd__api_get_meeting_detected_summary_language, __cmd__api_get_meeting_summary_language,
    __cmd__api_get_summary, __cmd__api_process_transcript,
    __cmd__api_save_meeting_detected_summary_language, __cmd__api_save_meeting_summary,
    __cmd__api_save_meeting_summary_language, __tauri_command_name_api_cancel_summary,
    __tauri_command_name_api_detect_transcript_summary_language,
    __tauri_command_name_api_get_meeting_detected_summary_language,
    __tauri_command_name_api_get_meeting_summary_language, __tauri_command_name_api_get_summary,
    __tauri_command_name_api_process_transcript,
    __tauri_command_name_api_save_meeting_detected_summary_language,
    __tauri_command_name_api_save_meeting_summary,
    __tauri_command_name_api_save_meeting_summary_language, api_cancel_summary,
    api_detect_transcript_summary_language, api_get_meeting_detected_summary_language,
    api_get_meeting_summary_language, api_get_summary, api_process_transcript,
    api_save_meeting_detected_summary_language, api_save_meeting_summary,
    api_save_meeting_summary_language,
};

// Re-export template commands
pub use template_commands::{
    __cmd__api_get_template_details, __cmd__api_list_templates, __cmd__api_validate_template,
    __tauri_command_name_api_get_template_details, __tauri_command_name_api_list_templates,
    __tauri_command_name_api_validate_template, api_get_template_details, api_list_templates,
    api_validate_template,
};

// Re-export commonly used items
pub use llm_client::LLMProvider;
pub use processor::{chunk_text, extract_meeting_name_from_markdown, rough_token_count};
pub use service::SummaryService;

#[cfg(test)]
mod config_tests {
    use super::CustomOpenAIConfig;

    #[test]
    fn legacy_custom_config_and_reasoning_roundtrip() {
        let old = r#"{"endpoint":"https://api.deepseek.com/v1","apiKey":null,"model":"deepseek-flash","maxTokens":2048,"temperature":0.7,"topP":0.9}"#;
        let mut config: CustomOpenAIConfig = serde_json::from_str(old).unwrap();
        assert!(config.reasoning_protocol.is_none());
        assert!(config.reasoning_effort.is_none());
        let legacy = serde_json::to_value(&config).unwrap();
        assert!(legacy.get("reasoningProtocol").is_none());
        assert!(legacy.get("reasoningEffort").is_none());
        config.reasoning_protocol = Some("deepseek".into());
        config.reasoning_effort = Some("max".into());
        let json = serde_json::to_value(&config).unwrap();
        assert_eq!(json["reasoningProtocol"], "deepseek");
        assert_eq!(json["reasoningEffort"], "max");
        let restored: CustomOpenAIConfig = serde_json::from_value(json).unwrap();
        assert_eq!(restored.reasoning_protocol, config.reasoning_protocol);
        assert_eq!(restored.reasoning_effort, config.reasoning_effort);
        assert_eq!(restored.max_tokens, Some(2048));
        assert_eq!(restored.model, "deepseek-flash");
    }
}
