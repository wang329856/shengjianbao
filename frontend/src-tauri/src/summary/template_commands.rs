use crate::summary::templates;
use crate::summary::templates::types::{Template, TemplateSection};
use serde::{Deserialize, Serialize};
use tauri::Runtime;
use tracing::{info, warn};

/// Template metadata for UI display
#[derive(Debug, Serialize, Deserialize)]
pub struct TemplateInfo {
    pub reference: bool,
    pub attachment: bool,
    /// Template identifier (e.g., "daily_standup", "standard_meeting")
    pub id: String,

    /// Display name for the template
    pub name: String,

    /// Brief description of the template's purpose
    pub description: String,
}

/// Detailed template structure for preview/debugging
#[derive(Debug, Serialize, Deserialize)]
pub struct TemplateDetails {
    /// Template identifier
    pub id: String,

    /// Display name
    pub name: String,

    /// Description
    pub description: String,

    /// List of section titles in order
    pub sections: Vec<String>,
}

/// Lists all available templates
///
/// Returns templates from both built-in (embedded) and custom (user data directory) sources.
/// Templates are automatically discovered - no code changes needed to add new templates.
///
/// # Returns
/// Vector of TemplateInfo with id, name, and description for each template
#[tauri::command]
pub async fn api_list_templates<R: Runtime>(
    _app: tauri::AppHandle<R>,
) -> Result<Vec<TemplateInfo>, String> {
    info!("api_list_templates called");

    let template_infos: Vec<TemplateInfo> = templates::loader::list_template_ids().into_iter()
        .filter_map(|id| {
            let template=templates::get_template(&id).ok()?;
            Some(TemplateInfo {
                reference:template.free.as_ref().is_some_and(|free|free.reference),
                attachment:template.free.as_ref().is_some_and(|free|free.pdf.is_some()),
                id,name:template.name,description:template.description,
            })
        })
        .collect();

    info!("Found {} available templates", template_infos.len());

    Ok(template_infos)
}

/// Gets detailed information about a specific template
///
/// # Arguments
/// * `template_id` - Template identifier (e.g., "daily_standup")
///
/// # Returns
/// TemplateDetails with full template structure
#[tauri::command]
pub async fn api_get_template_details<R: Runtime>(
    _app: tauri::AppHandle<R>,
    template_id: String,
) -> Result<TemplateDetails, String> {
    info!("api_get_template_details called for template_id: {}", template_id);

    let template = templates::get_template(&template_id)?;

    let section_titles: Vec<String> = template
        .sections
        .iter()
        .map(|section| section.title.clone())
        .collect();

    let details = TemplateDetails {
        id: template_id,
        name: template.name,
        description: template.description,
        sections: section_titles,
    };

    info!("Retrieved template details for '{}'", details.name);

    Ok(details)
}

/// Validates a custom template JSON string
///
/// Useful for template editor UI or validation before saving custom templates
///
/// # Arguments
/// * `template_json` - Raw JSON string of the template
///
/// # Returns
/// Ok(template_name) if valid, Err(error_message) if invalid
#[tauri::command]
pub async fn api_validate_template<R: Runtime>(
    _app: tauri::AppHandle<R>,
    template_json: String,
) -> Result<String, String> {
    info!("api_validate_template called");

    match templates::validate_and_parse_template(&template_json) {
        Ok(template) => {
            info!("Template '{}' validated successfully", template.name);
            Ok(template.name)
        }
        Err(e) => {
            warn!("Template validation failed: {}", e);
            Err(e)
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullTemplateItem {
    pub free: Option<templates::types::FreeTemplate>,
    pub id: String,
    pub name: String,
    pub description: String,
    pub sections: Vec<TemplateSection>,
    pub is_builtin: bool,
    pub is_custom: bool,
    pub is_overridden: bool,
}

#[tauri::command]
pub async fn api_list_templates_detailed<R: Runtime>(
    _app: tauri::AppHandle<R>,
) -> Result<Vec<FullTemplateItem>, String> {
    let mut items = Vec::new();
    for id in templates::loader::list_template_ids() {
        if let Ok(tpl) = templates::get_template(&id) {
            let is_builtin = templates::loader::is_builtin_template(&id);
            let has_custom = templates::loader::has_custom_override(&id);
            items.push(FullTemplateItem {
                free: tpl.free,
                id,
                name: tpl.name,
                description: tpl.description,
                sections: tpl.sections,
                is_builtin,
                is_custom: !is_builtin,
                is_overridden: is_builtin && has_custom,
            });
        }
    }
    Ok(items)
}

#[tauri::command]
pub async fn api_save_custom_template<R: Runtime>(
    _app: tauri::AppHandle<R>,
    id: String,
    template: Template,
) -> Result<String, String> {
    templates::loader::save_custom_template(&id, &template)
}

#[tauri::command]
pub async fn api_delete_custom_template<R: Runtime>(
    _app: tauri::AppHandle<R>,
    id: String,
) -> Result<(), String> {
    templates::loader::delete_custom_template(&id)
}

#[tauri::command]
pub async fn api_export_template<R: Runtime>(
    _app: tauri::AppHandle<R>,
    id: String,
) -> Result<String, String> {
    let tpl = templates::get_template(&id)?;
    serde_json::to_string_pretty(&tpl).map_err(|e| format!("导出模板 JSON 失败：{}", e))
}

#[tauri::command]
pub async fn api_import_template<R: Runtime>(
    _app: tauri::AppHandle<R>,
    id: Option<String>,
    content: String,
) -> Result<FullTemplateItem, String> {
    let tpl = templates::loader::parse_import_template(&content)?;
    let raw_id = id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            let ts = chrono::Utc::now().timestamp();
            format!("custom_{}", ts)
        });
    let saved_id = templates::loader::save_custom_template(&raw_id, &tpl)?;
    let is_builtin = templates::loader::is_builtin_template(&saved_id);
    Ok(FullTemplateItem {
        free: tpl.free,
        id: saved_id,
        name: tpl.name,
        description: tpl.description,
        sections: tpl.sections,
        is_builtin,
        is_custom: !is_builtin,
        is_overridden: is_builtin,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_list_templates() {
        // This test requires the templates to be embedded/available
        // In a real test environment, you might want to mock the templates module

        // For now, just verify the function compiles and runs
        // You can expand this with more specific assertions
    }

    #[tokio::test]
    async fn test_validate_template_valid() {
        let valid_json = r#"
        {
            "name": "Test Template",
            "description": "A test template",
            "sections": [
                {
                    "title": "Summary",
                    "instruction": "Provide a summary",
                    "format": "paragraph"
                }
            ]
        }"#;

        // Mock app handle would be needed for actual testing
        // For now, test the validation logic directly
        let result = templates::validate_and_parse_template(valid_json);
        assert!(result.is_ok());
    }

    #[tokio::test]
    async fn test_validate_template_invalid() {
        let invalid_json = "invalid json";

        let result = templates::validate_and_parse_template(invalid_json);
        assert!(result.is_err());
    }
}
