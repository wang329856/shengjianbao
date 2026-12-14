use super::CustomOpenAIConfig;
use reqwest::Url;

pub(crate) fn base_url(endpoint: &str) -> Result<String, String> {
    let endpoint = endpoint.trim().trim_end_matches('/');
    let url = Url::parse(endpoint).map_err(|_| "请输入有效的 API 基础地址")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("API 地址必须以 http:// 或 https:// 开头".into());
    }
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return Err("基础地址不能包含用户名、密码或查询参数".into());
    }
    if url.path().ends_with("/chat/completions") || url.path().ends_with("/models") {
        return Err("请填写基础地址，例如 /v1，不包含 /chat/completions 或 /models".into());
    }
    Ok(endpoint.to_string())
}

pub(crate) fn validate(config: &CustomOpenAIConfig) -> Result<(), String> {
    base_url(&config.endpoint)?;
    if config.model.trim().is_empty() { return Err("请选择或填写模型".into()); }
    if config.max_tokens.is_some_and(|value| value < 1)
        || config.temperature.is_some_and(|value| !value.is_finite() || !(0.0..=2.0).contains(&value))
        || config.top_p.is_some_and(|value| !value.is_finite() || !(0.0..=1.0).contains(&value)) {
        return Err("请检查高级选项中的数值范围".into());
    }
    super::llm_client::validate_reasoning_config(&config.endpoint, &config.model,
        config.reasoning_protocol.as_deref(), config.reasoning_effort.as_deref()).map(|_| ())
}

#[tauri::command]
pub async fn list_summary_api_models(endpoint: String, api_key: Option<String>) -> Result<Vec<String>, String> {
    let base = base_url(&endpoint)?;
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build()
        .map_err(|_| "无法创建连接")?;
    let mut request = client.get(format!("{base}/models"));
    if let Some(key) = api_key.filter(|key| !key.trim().is_empty()) { request = request.bearer_auth(key.trim()); }
    let response = request.send().await.map_err(|error| if error.is_timeout() { "获取模型超时" } else { "无法连接服务，请检查地址" })?;
    if !response.status().is_success() { return Err(format!("获取模型失败（HTTP {}），请检查地址和密钥", response.status().as_u16())); }
    let value: serde_json::Value = response.json().await.map_err(|_| "服务未返回有效的模型列表")?;
    let rows = value.get("data").and_then(|rows| rows.as_array()).ok_or("服务不支持模型列表")?;
    let mut models: Vec<String> = rows.iter().filter_map(|row| row.get("id").and_then(|id| id.as_str()))
        .map(str::trim).filter(|id| !id.is_empty()).map(str::to_owned).collect();
    models.sort(); models.dedup();
    Ok(models)
}
