//! Tauri commands for the built-in Qwen3-ASR engine and its model manager.

use log::{info, warn};
use once_cell::sync::Lazy;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager, Runtime};

use super::engine::QwenEngine;
use crate::qwen_models::{catalog, download};

pub static QWEN_ENGINE: Lazy<Mutex<Option<Arc<QwenEngine>>>> = Lazy::new(|| Mutex::new(None));

pub fn models_root<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{}", error))?
        .join("models")
        .join("qwen-asr");
    std::fs::create_dir_all(&root).map_err(|error| format!("无法创建 Qwen 模型目录：{}", error))?;
    Ok(root)
}

pub fn ensure_engine<R: Runtime>(app: &AppHandle<R>) -> Result<Arc<QwenEngine>, String> {
    let root = models_root(app)?;
    let mut guard = QWEN_ENGINE
        .lock()
        .map_err(|_| "Qwen 引擎状态不可用".to_string())?;
    if let Some(engine) = guard.as_ref() {
        return Ok(Arc::clone(engine));
    }
    let engine = Arc::new(QwenEngine::new(root));
    *guard = Some(Arc::clone(&engine));
    Ok(engine)
}

fn engine_ref() -> Option<Arc<QwenEngine>> {
    QWEN_ENGINE
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().cloned())
}

#[tauri::command]
pub async fn qwen_asr_list_models<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<catalog::QwenModelInfo>, String> {
    let root = models_root(&app)?;
    let active = download::active_downloads().await;
    Ok(catalog::MODELS
        .iter()
        .map(|spec| {
            let mut info = catalog::model_info(&root, spec);
            if active.contains_key(spec.id) {
                info.status = catalog::QwenModelStatus::Downloading { progress: 0 };
            }
            info
        })
        .collect())
}

#[tauri::command]
pub async fn qwen_asr_download_model<R: Runtime>(
    app: AppHandle<R>,
    model_name: String,
) -> Result<(), String> {
    let spec = catalog::find_spec(&model_name)
        .ok_or_else(|| format!("不支持的 Qwen 模型：{}", model_name))?;
    let root = models_root(&app)?;
    info!("Starting Qwen3-ASR model download: {}", model_name);
    download::download_model(app, &root, spec)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn qwen_asr_cancel_download(model_name: String) -> Result<bool, String> {
    Ok(download::cancel(&model_name).await)
}

#[tauri::command]
pub async fn qwen_asr_delete_model<R: Runtime>(
    app: AppHandle<R>,
    model_name: String,
) -> Result<(), String> {
    let spec = catalog::find_spec(&model_name)
        .ok_or_else(|| format!("不支持的 Qwen 模型：{}", model_name))?;
    let root = models_root(&app)?;
    let active = download::active_downloads().await;
    if active.contains_key(spec.id) {
        return Err("模型正在下载，请先取消下载".into());
    }
    if let Some(engine) = engine_ref() {
        if engine.current_model().await.as_deref() == Some(spec.id) {
            engine.unload().await;
        }
    }
    let directory = catalog::model_directory(&root, spec);
    if directory.exists() {
        tokio::fs::remove_dir_all(&directory)
            .await
            .map_err(|error| format!("删除模型失败：{}", error))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn qwen_asr_get_models_directory<R: Runtime>(
    app: AppHandle<R>,
) -> Result<String, String> {
    Ok(models_root(&app)?.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn qwen_asr_init<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let _ = ensure_engine(&app)?;
    Ok(())
}

#[tauri::command]
pub async fn qwen_asr_gpu_status() -> serde_json::Value {
    match super::gpu::probe().await {
        Ok(()) => serde_json::json!({"available":true,"provider":"cuda","requires_python":false}),
        Err(error) => {
            serde_json::json!({"available":false,"provider":"cuda","requires_python":false,"error":error.to_string()})
        }
    }
}

#[tauri::command]
pub async fn qwen_asr_has_available_models<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    let root = models_root(&app)?;
    Ok(catalog::MODELS
        .iter()
        .any(|spec| catalog::is_installed(&root, spec)))
}

/// Resolve a model for batch jobs (import / retranscription).
pub async fn engine_for_batch<R: Runtime>(
    app: &AppHandle<R>,
    requested: Option<&str>,
) -> Result<Arc<QwenEngine>, String> {
    let root = models_root(app)?;
    let model_name = requested
        .filter(|name| catalog::find_spec(name).is_some())
        .map(str::to_string)
        .or_else(|| {
            catalog::MODELS
                .iter()
                .find(|spec| catalog::is_installed(&root, spec))
                .map(|spec| spec.id.to_string())
        })
        .ok_or_else(|| "尚未下载 Qwen3-ASR 模型，请先在设置中下载".to_string())?;

    let engine = ensure_engine(app)?;
    engine
        .load_model(&model_name)
        .await
        .map_err(|error| format!("Qwen 模型加载失败：{}", error))?;
    Ok(engine)
}

/// Load the configured Qwen model before recording starts.
#[tauri::command]
pub async fn qwen_asr_validate_model_ready<R: Runtime>(
    app: AppHandle<R>,
) -> Result<String, String> {
    let state = app.state::<crate::state::AppState>();
    let config: Result<Option<(String, String)>, _> =
        sqlx::query_as("SELECT provider, model FROM transcript_settings WHERE id = '1' LIMIT 1")
            .fetch_optional(state.db_manager.pool())
            .await;

    let (provider, model) = config
        .map_err(|error| format!("读取转写设置失败：{}", error))?
        .ok_or_else(|| "尚未选择转写模型".to_string())?;
    if provider != "qwen" {
        return Err(format!("当前转写引擎不是内置 Qwen：{}", provider));
    }

    let engine = ensure_engine(&app)?;
    engine
        .load_model(&model)
        .await
        .map_err(|error| format!("Qwen 模型准备失败：{}", error))?;
    info!("Qwen3-ASR model '{}' is ready", model);
    Ok(model)
}

/// Best-effort unload used when the app releases GPU/CPU resources.
pub async fn unload_if_loaded() {
    if let Some(engine) = engine_ref() {
        if engine.is_model_loaded().await {
            engine.unload().await;
            warn!("Qwen3-ASR model unloaded");
        }
    }
}
