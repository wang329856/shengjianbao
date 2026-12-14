use crate::credentials;
use crate::database::models::{Setting, TranscriptSetting};
use crate::summary::CustomOpenAIConfig;
use sqlx::{Column, Row, SqlitePool};

#[derive(serde::Deserialize, Debug)]
pub struct SaveModelConfigRequest {
    pub provider: String,
    pub model: String,
    #[serde(rename = "whisperModel")]
    pub whisper_model: String,
    #[serde(rename = "apiKey")]
    pub api_key: Option<String>,
    #[serde(rename = "ollamaEndpoint")]
    pub ollama_endpoint: Option<String>,
}

#[derive(serde::Deserialize, Debug)]
pub struct SaveTranscriptConfigRequest {
    pub provider: String,
    pub model: String,
    #[serde(rename = "apiKey")]
    pub api_key: Option<String>,
}

pub struct SettingsRepository;

// Transcript providers: localWhisper, deepgram, elevenLabs, groq, openai
// Summary providers: openai, claude, ollama, groq, added openrouter
// NOTE: Handle data exclusion in the higher layer as this is database abstraction layer(using SELECT *)

impl SettingsRepository {
    pub(crate) fn protected_config(config: &CustomOpenAIConfig) -> Result<String, sqlx::Error> {
        let mut stored = config.clone();
        stored.api_key = config.api_key.as_deref().map(credentials::protect)
            .transpose().map_err(sqlx::Error::Protocol)?;
        serde_json::to_string(&stored).map_err(|_| sqlx::Error::Protocol("无法保存接口配置".into()))
    }

    #[cfg(windows)]
    pub(crate) async fn migrate_keys(pool: &SqlitePool) -> Result<(), sqlx::Error> {
        let mut transaction = pool.begin().await?;
        sqlx::query("PRAGMA secure_delete=ON").execute(&mut *transaction).await?;
        let mut changed = false;
        for table in ["settings", "transcript_settings"] {
            let rows = sqlx::query(&format!("SELECT * FROM {table}"))
                .fetch_all(&mut *transaction).await?;
            for row in rows {
                let id: String = row.try_get("id")?;
                for column in row.columns() {
                    let name = column.name();
                    if !name.ends_with("ApiKey") && name != "customOpenAIConfig" {
                        continue;
                    }
                    let Some(original) = row.try_get::<Option<String>, _>(name)? else { continue };
                    if original.is_empty() { continue; }
                    let protected = if name == "customOpenAIConfig" {
                        let mut value: serde_json::Value = serde_json::from_str(&original)
                            .map_err(|_| sqlx::Error::Protocol("自定义接口配置格式错误，迁移已取消".into()))?;
                        if !credentials::map_keys(&mut value, credentials::migrate)
                            .map_err(sqlx::Error::Protocol)? {
                            continue;
                        }
                        value.to_string()
                    } else {
                        credentials::migrate(&original).map_err(sqlx::Error::Protocol)?
                    };
                    if original != protected {
                        let quoted = name.replace('"', "\"\"");
                        sqlx::query(&format!("UPDATE {table} SET \"{quoted}\" = ? WHERE id = ?"))
                            .bind(protected).bind(&id).execute(&mut *transaction).await?;
                        changed = true;
                    }
                }
            }
        }
        transaction.commit().await?;
        if changed {
            let busy: i64 = sqlx::query_scalar("PRAGMA wal_checkpoint(TRUNCATE)").fetch_one(pool).await?;
            if busy != 0 {
                log::warn!("密钥已加密，数据库日志清理将在退出时重试");
            }
        }
        Ok(())
    }

    pub async fn get_model_config(
        pool: &SqlitePool,
    ) -> std::result::Result<Option<Setting>, sqlx::Error> {
        let setting = sqlx::query_as::<_, Setting>("SELECT * FROM settings LIMIT 1")
            .fetch_optional(pool)
            .await?;
        Ok(setting)
    }

    pub async fn save_model_config(
        pool: &SqlitePool,
        provider: &str,
        model: &str,
        whisper_model: &str,
        ollama_endpoint: Option<&str>,
    ) -> std::result::Result<(), sqlx::Error> {
        // Using id '1' for backward compatibility
        sqlx::query(
            r#"
            INSERT INTO settings (id, provider, model, whisperModel, ollamaEndpoint)
            VALUES ('1', $1, $2, $3, $4)
            ON CONFLICT(id) DO UPDATE SET
                provider = excluded.provider,
                model = excluded.model,
                whisperModel = excluded.whisperModel,
                ollamaEndpoint = excluded.ollamaEndpoint
            "#,
        )
        .bind(provider)
        .bind(model)
        .bind(whisper_model)
        .bind(ollama_endpoint)
        .execute(pool)
        .await?;

        Ok(())
    }

    pub async fn save_api_key(
        pool: &SqlitePool,
        provider: &str,
        api_key: &str,
    ) -> std::result::Result<(), sqlx::Error> {
        // Custom OpenAI uses JSON config (customOpenAIConfig) instead of a separate API key column
        if provider == "custom-openai" {
            return Err(sqlx::Error::Protocol(
                "custom-openai provider should use save_custom_openai_config() instead of save_api_key()".into(),
            ));
        }

        let api_key_column = match provider {
            "openai" => "openaiApiKey",
            "claude" => "anthropicApiKey",
            "ollama" => "ollamaApiKey",
            "groq" => "groqApiKey",
            "openrouter" => "openRouterApiKey",
            "builtin-ai" | "local-agent" | "cli-agent" => return Ok(()), // No API key needed
            _ => {
                return Err(sqlx::Error::Protocol(
                    format!("Invalid provider: {}", provider).into(),
                ))
            }
        };

        let query = format!(
            r#"
            INSERT INTO settings (id, provider, model, whisperModel, "{}")
            VALUES ('1', 'openai', 'gpt-4o-2024-11-20', 'large-v3', $1)
            ON CONFLICT(id) DO UPDATE SET
                "{}" = $1
            "#,
            api_key_column, api_key_column
        );
        let stored = credentials::protect(api_key).map_err(sqlx::Error::Protocol)?;
        sqlx::query(&query).bind(stored).execute(pool).await?;

        Ok(())
    }

    pub async fn get_api_key(
        pool: &SqlitePool,
        provider: &str,
    ) -> std::result::Result<Option<String>, sqlx::Error> {
        // Custom OpenAI uses JSON config - extract API key from there
        if provider == "custom-openai" {
            let config = Self::get_custom_openai_config(pool).await?;
            return Ok(config.and_then(|c| c.api_key));
        }

        let api_key_column = match provider {
            "openai" => "openaiApiKey",
            "ollama" => "ollamaApiKey",
            "groq" => "groqApiKey",
            "claude" => "anthropicApiKey",
            "openrouter" => "openRouterApiKey",
            "builtin-ai" | "local-agent" | "cli-agent" => return Ok(None), // No API key needed
            _ => {
                return Err(sqlx::Error::Protocol(
                    format!("Invalid provider: {}", provider).into(),
                ))
            }
        };

        let query = format!(
            "SELECT {} FROM settings WHERE id = '1' LIMIT 1",
            api_key_column
        );
        let stored: Option<String> = sqlx::query_scalar(&query).fetch_optional(pool).await?.flatten();
        stored.as_deref().map(credentials::reveal).transpose().map_err(sqlx::Error::Protocol)
    }

    pub async fn get_transcript_config(
        pool: &SqlitePool,
    ) -> std::result::Result<Option<TranscriptSetting>, sqlx::Error> {
        let setting =
            sqlx::query_as::<_, TranscriptSetting>("SELECT * FROM transcript_settings LIMIT 1")
                .fetch_optional(pool)
                .await?;
        Ok(setting)

    }

    pub async fn save_transcript_config(
        pool: &SqlitePool,
        provider: &str,
        model: &str,
    ) -> std::result::Result<(), sqlx::Error> {
        sqlx::query(
            r#"
            INSERT INTO transcript_settings (id, provider, model)
            VALUES ('1', $1, $2)
            ON CONFLICT(id) DO UPDATE SET
                provider = excluded.provider,
                model = excluded.model
            "#,
        )
        .bind(provider)
        .bind(model)
        .execute(pool)
        .await?;

        Ok(())
    }

    pub async fn save_transcript_api_key(
        pool: &SqlitePool,
        provider: &str,
        api_key: &str,
    ) -> std::result::Result<(), sqlx::Error> {
        let api_key_column = match provider {
            "localWhisper" => "whisperApiKey",
            "meeting-api" | "parakeet" | "qwen" => return Ok(()), // Local engines do not need an API key
            "deepgram" => "deepgramApiKey",
            "elevenLabs" => "elevenLabsApiKey",
            "groq" => "groqApiKey",
            "openai" => "openaiApiKey",
            _ => {
                return Err(sqlx::Error::Protocol(
                    format!("Invalid provider: {}", provider).into(),
                ))
            }
        };

        let query = format!(
            r#"
            INSERT INTO transcript_settings (id, provider, model, "{}")
            VALUES ('1', 'parakeet', '{}', $1)
            ON CONFLICT(id) DO UPDATE SET
                "{}" = $1
            "#,
            api_key_column, crate::config::DEFAULT_PARAKEET_MODEL, api_key_column
        );
        let stored = credentials::protect(api_key).map_err(sqlx::Error::Protocol)?;
        sqlx::query(&query).bind(stored).execute(pool).await?;

        Ok(())
    }

    pub async fn get_transcript_api_key(
        pool: &SqlitePool,
        provider: &str,
    ) -> std::result::Result<Option<String>, sqlx::Error> {
        let api_key_column = match provider {
            "localWhisper" => "whisperApiKey",
            "meeting-api" | "parakeet" | "qwen" => return Ok(None), // Local engines do not need an API key
            "deepgram" => "deepgramApiKey",
            "elevenLabs" => "elevenLabsApiKey",
            "groq" => "groqApiKey",
            "openai" => "openaiApiKey",
            _ => {
                return Err(sqlx::Error::Protocol(
                    format!("Invalid provider: {}", provider).into(),
                ))
            }
        };

        let query = format!(
            "SELECT {} FROM transcript_settings WHERE id = '1' LIMIT 1",
            api_key_column
        );
        let stored: Option<String> = sqlx::query_scalar(&query).fetch_optional(pool).await?.flatten();
        stored.as_deref().map(credentials::reveal).transpose().map_err(sqlx::Error::Protocol)
    }

    pub async fn delete_api_key(
        pool: &SqlitePool,
        provider: &str,
    ) -> std::result::Result<(), sqlx::Error> {
        // Custom OpenAI uses JSON config - clear the entire config
        if provider == "custom-openai" {
            sqlx::query("UPDATE settings SET customOpenAIConfig = NULL WHERE id = '1'")
                .execute(pool)
                .await?;
            return Ok(());
        }

        let api_key_column = match provider {
            "openai" => "openaiApiKey",
            "ollama" => "ollamaApiKey",
            "groq" => "groqApiKey",
            "claude" => "anthropicApiKey",
            "openrouter" => "openRouterApiKey",
            "builtin-ai" | "local-agent" | "cli-agent" => return Ok(()), // No API key needed
            _ => {
                return Err(sqlx::Error::Protocol(
                    format!("Invalid provider: {}", provider).into(),
                ))
            }
        };

        let query = format!(
            "UPDATE settings SET {} = NULL WHERE id = '1'",
            api_key_column
        );
        sqlx::query(&query).execute(pool).await?;

        Ok(())
    }

    // ===== CUSTOM OPENAI CONFIG METHODS =====

    /// Gets the custom OpenAI configuration from JSON
    ///
    /// # Returns
    /// * `Ok(Some(CustomOpenAIConfig))` - Config exists and is valid JSON
    /// * `Ok(None)` - No config stored
    /// * `Err(sqlx::Error)` - Database error
    pub async fn get_custom_openai_config(
        pool: &SqlitePool,
    ) -> std::result::Result<Option<CustomOpenAIConfig>, sqlx::Error> {
        let row = sqlx::query(
            r#"
            SELECT customOpenAIConfig
            FROM settings
            WHERE id = '1'
            LIMIT 1
            "#
        )
        .fetch_optional(pool)
        .await?;

        match row {
            Some(record) => {
                let config_json: Option<String> = record.get("customOpenAIConfig");

                if let Some(json) = config_json {
                    // Parse JSON into CustomOpenAIConfig
                    let mut config: CustomOpenAIConfig = serde_json::from_str(&json)
                        .map_err(|e| sqlx::Error::Protocol(
                            format!("Invalid JSON in customOpenAIConfig: {}", e).into()
                        ))?;

                    config.api_key = config.api_key.as_deref().map(credentials::reveal)
                        .transpose().map_err(sqlx::Error::Protocol)?;
                    Ok(Some(config))
                } else {
                    Ok(None)
                }
            }
            None => Ok(None),
        }
    }

    /// Saves the custom OpenAI configuration as JSON
    ///
    /// # Arguments
    /// * `pool` - Database connection pool
    /// * `config` - CustomOpenAIConfig to save (includes endpoint, apiKey, model, maxTokens, temperature, topP)
    ///
    /// # Returns
    /// * `Ok(())` - Config saved successfully
    /// * `Err(sqlx::Error)` - Database or JSON serialization error
    pub async fn save_custom_openai_config(
        pool: &SqlitePool,
        config: &CustomOpenAIConfig,
    ) -> std::result::Result<(), sqlx::Error> {
        let config_json = Self::protected_config(config)?;

        // Upsert into settings table
        sqlx::query(
            r#"
            INSERT INTO settings (id, provider, model, whisperModel, customOpenAIConfig)
            VALUES ('1', 'custom-openai', $1, 'large-v3', $2)
            ON CONFLICT(id) DO UPDATE SET
                customOpenAIConfig = excluded.customOpenAIConfig
            "#,
        )
        .bind(&config.model)
        .bind(config_json)
        .execute(pool)
        .await?;

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[tokio::test]
    async fn keys_migrate_once_and_stay_protected_on_disk() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("fixture.sqlite");
        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(&path).create_if_missing(true)
            .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);
        let pool = SqlitePool::connect_with(options).await.unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        let secret = "fixture-only-plaintext";
        let json = serde_json::json!({"endpoint":"https://example.test", "model":"demo", "apiKey": secret});
        sqlx::query("INSERT INTO settings (id,provider,model,whisperModel,openaiApiKey,customOpenAIConfig,geminiApiKey) VALUES ('1','openai','demo','small',?,?,?)")
            .bind(secret).bind(json.to_string()).bind(secret).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO transcript_settings (id,provider,model,groqApiKey) VALUES ('1','groq','demo',?)")
            .bind(secret).execute(&pool).await.unwrap();
        SettingsRepository::migrate_keys(&pool).await.unwrap();
        let first = SettingsRepository::get_model_config(&pool).await.unwrap().unwrap();
        SettingsRepository::migrate_keys(&pool).await.unwrap();
        let second = SettingsRepository::get_model_config(&pool).await.unwrap().unwrap();
        assert_eq!(first.openai_api_key, second.openai_api_key);
        assert_eq!(first.custom_openai_config, second.custom_openai_config);
        assert_eq!(SettingsRepository::get_api_key(&pool, "openai").await.unwrap().as_deref(), Some(secret));
        assert_eq!(SettingsRepository::get_api_key(&pool, "custom-openai").await.unwrap().as_deref(), Some(secret));
        assert_eq!(SettingsRepository::get_transcript_api_key(&pool, "groq").await.unwrap().as_deref(), Some(secret));
        SettingsRepository::save_api_key(&pool, "claude", secret).await.unwrap();
        SettingsRepository::save_transcript_api_key(&pool, "deepgram", secret).await.unwrap();
        SettingsRepository::save_custom_openai_config(&pool, &serde_json::from_value(json).unwrap()).await.unwrap();
        assert_eq!(SettingsRepository::get_api_key(&pool, "claude").await.unwrap().as_deref(), Some(secret));
        assert_eq!(SettingsRepository::get_transcript_api_key(&pool, "deepgram").await.unwrap().as_deref(), Some(secret));
        assert_eq!(SettingsRepository::get_api_key(&pool, "custom-openai").await.unwrap().as_deref(), Some(secret));
        SettingsRepository::delete_api_key(&pool, "claude").await.unwrap();
        assert_eq!(SettingsRepository::get_api_key(&pool, "claude").await.unwrap(), None);
        for file in std::fs::read_dir(folder.path()).unwrap() {
            let data = std::fs::read(file.unwrap().path()).unwrap();
            assert!(!data.windows(secret.len()).any(|part| part == secret.as_bytes()));
        }
        pool.close().await;
    }

    #[tokio::test]
    async fn local_agent_provider_needs_no_api_key_row() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        assert_eq!(
            SettingsRepository::get_api_key(&pool, "local-agent")
                .await
                .unwrap(),
            None
        );
        SettingsRepository::save_api_key(&pool, "local-agent", "")
            .await
            .unwrap();
        SettingsRepository::delete_api_key(&pool, "local-agent")
            .await
            .unwrap();
    }
}
