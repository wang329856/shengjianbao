// Model manager for built-in AI models - handles downloads and lifecycle
// Follows the same pattern as whisper_engine/whisper_engine.rs for consistency

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use tokio::fs;
use tokio::sync::RwLock;

use super::{download, models::{download_integrity, download_sources, get_available_models, get_model_by_name}};

// ============================================================================
// Model Status Types
// ============================================================================

/// Detailed download progress info (MB-based with speed)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadProgress {
    /// Bytes downloaded so far
    pub downloaded_bytes: u64,
    /// Total file size in bytes
    pub total_bytes: u64,
    /// Downloaded in MB (for display)
    pub downloaded_mb: f64,
    /// Total size in MB (for display)
    pub total_mb: f64,
    /// Download speed in MB/s
    pub speed_mbps: f64,
    /// Percentage complete (0-100)
    pub percent: u8,
}

impl DownloadProgress {
    pub fn new(downloaded: u64, total: u64, speed_mbps: f64) -> Self {
        let percent = if total > 0 {
            ((downloaded as f64 / total as f64) * 100.0) as u8
        } else {
            0
        };
        Self {
            downloaded_bytes: downloaded,
            total_bytes: total,
            downloaded_mb: downloaded as f64 / (1024.0 * 1024.0),
            total_mb: total as f64 / (1024.0 * 1024.0),
            speed_mbps,
            percent,
        }
    }
}

/// Model status in the system
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ModelStatus {
    /// Model is not yet downloaded
    NotDownloaded,

    /// Model is currently being downloaded (progress 0-100)
    Downloading { progress: u8 },

    /// Model is downloaded and ready to use
    Available,

    /// Model file is corrupted and needs redownload
    Corrupted { file_size: u64, expected_min_size: u64 },

    /// Error occurred with the model
    Error { message: String },
}

/// Model information for UI display
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    /// Model name (e.g., "gemma3:1b")
    pub name: String,

    /// Display name for UI
    pub display_name: String,

    /// Current status
    pub status: ModelStatus,

    /// File path (if available)
    pub path: PathBuf,

    /// Size in MB
    pub size_mb: u64,

    /// Context window size in tokens
    pub context_size: u32,

    /// Description
    pub description: String,

    /// GGUF filename on disk
    pub gguf_file: String,
}

// ============================================================================
// Model Manager
// ============================================================================

pub struct ModelManager {
    /// Directory where models are stored
    models_dir: PathBuf,

    /// Currently available models with their status
    available_models: Arc<RwLock<HashMap<String, ModelInfo>>>,

    /// Active downloads (model names)
    active_downloads: Arc<RwLock<HashSet<String>>>,

    /// Independent cancellation markers for concurrently downloading models
    cancelled_downloads: Arc<RwLock<HashSet<String>>>,

    // Hash large files once per unchanged file, rather than on each UI poll.
    verified_files: RwLock<HashMap<PathBuf, (u64, std::time::SystemTime)>>,
}

impl ModelManager {
    /// Create a new model manager with default models directory
    pub fn new() -> Result<Self> {
        Self::new_with_models_dir(None)
    }

    /// Create a new model manager with custom models directory
    pub fn new_with_models_dir(models_dir: Option<PathBuf>) -> Result<Self> {
        let models_dir = if let Some(dir) = models_dir {
            dir
        } else {
            // Fallback: Use current directory in development
            let current_dir = std::env::current_dir()
                .map_err(|e| anyhow!("Failed to get current directory: {}", e))?;

            if cfg!(debug_assertions) {
                // Development mode
                current_dir.join("models").join("summary")
            } else {
                // Production mode fallback (caller should provide path)
                log::warn!("ModelManager: No models directory provided, using fallback path");
                dirs::data_dir()
                    .or_else(|| dirs::home_dir())
                    .ok_or_else(|| anyhow!("Could not find system data directory"))?
                    .join("Meetily")
                    .join("models")
                    .join("summary")
            }
        };

        log::info!(
            "Built-in AI ModelManager using directory: {}",
            models_dir.display()
        );

        Ok(Self {
            models_dir,
            available_models: Arc::new(RwLock::new(HashMap::new())),
            active_downloads: Arc::new(RwLock::new(HashSet::new())),
            cancelled_downloads: Arc::new(RwLock::new(HashSet::new())),
            verified_files: RwLock::new(HashMap::new()),
        })
    }

    /// Initialize and scan for existing models
    pub async fn init(&self) -> Result<()> {
        // Create models directory if it doesn't exist
        if !self.models_dir.exists() {
            fs::create_dir_all(&self.models_dir).await?;
            log::info!("Created models directory: {}", self.models_dir.display());
        }

        // Scan for existing models
        self.scan_models().await?;

        Ok(())
    }

    /// Scan models directory and update status
    pub async fn scan_models(&self) -> Result<()> {
        let start = std::time::Instant::now();

        log::info!(
            "Starting model scan in directory: {}",
            self.models_dir.display()
        );

        let model_defs = get_available_models();
        let mut models_map = HashMap::new();

        for model_def in model_defs {
            let model_path = self.models_dir.join(&model_def.gguf_file);
            log::debug!(
                "Checking model '{}' at path: {}",
                model_def.name,
                model_path.display()
            );

            let is_actively_downloading = {
                let active = self.active_downloads.read().await;
                active.contains(&model_def.name)
            };

            // If actively downloading, preserve existing status from memory
            if is_actively_downloading {
                let existing_info = {
                    let models = self.available_models.read().await;
                    models.get(&model_def.name).cloned()
                };

                if let Some(info) = existing_info {
                    // Preserve existing status (should be Downloading)
                    models_map.insert(model_def.name.clone(), info);
                    log::debug!(
                        "Model '{}': Preserving Downloading status during scan",
                        model_def.name
                    );
                    continue;
                }
            }

            let status = if model_path.exists() {
                // Check if file size matches expected size (basic validation)
                match fs::metadata(&model_path).await {
                    Ok(metadata) => {
                        let file_size_mb = metadata.len() / (1024 * 1024);

                        let expected_min = download_integrity(&model_def.name).map(|(size, _)| size / 1048576).unwrap_or(model_def.size_mb);
                        let expected_max = expected_min;

                        log::info!(
                            "Model '{}': found {} MB (expected {}-{} MB)",
                            model_def.name,
                            file_size_mb,
                            expected_min,
                            expected_max
                        );

                        let size_valid = download_integrity(&model_def.name)
                            .is_some_and(|(size, _)| metadata.len() == size);
                        if size_valid {
                            log::info!("Model '{}': AVAILABLE", model_def.name);
                            match self.verify_model(&model_path, download_integrity(&model_def.name)).await {
                                Ok(()) => ModelStatus::Available,
                                Err(error) if error.downcast_ref::<download::IntegrityError>().is_some() => ModelStatus::Corrupted { file_size: file_size_mb, expected_min_size: expected_min },
                                Err(error) => ModelStatus::Error { message: error.to_string() },
                            }
                        } else {
                            log::warn!(
                                "Model '{}': CORRUPTED (size mismatch: {} MB, expected {} MB)",
                                model_def.name,
                                file_size_mb,
                                model_def.size_mb
                            );
                            ModelStatus::Corrupted {
                                file_size: file_size_mb,
                                expected_min_size: expected_min,
                            }
                        }
                    }
                    Err(e) => {
                        log::error!(
                            "Model '{}': Failed to read metadata: {}",
                            model_def.name,
                            e
                        );
                        ModelStatus::Error { message: format!("无法读取模型文件：{}", e) }
                    }
                }
            } else {
                log::debug!("Model '{}': NOT FOUND", model_def.name);
                ModelStatus::NotDownloaded
            };

            let model_info = ModelInfo {
                name: model_def.name.clone(),
                display_name: model_def.display_name.clone(),
                status,
                path: model_path,
                size_mb: model_def.size_mb,
                context_size: model_def.context_size,
                description: model_def.description.clone(),
                gguf_file: model_def.gguf_file.clone(),
            };

            models_map.insert(model_def.name.clone(), model_info);
        }

        let model_count = models_map.len();

        let mut models = self.available_models.write().await;
        *models = models_map;

        let elapsed = start.elapsed();
        log::info!(
            "Model scan complete: {} models checked in {:?}",
            model_count,
            elapsed
        );
        Ok(())
    }

    /// Get list of all models with their status
    pub async fn list_models(&self) -> Vec<ModelInfo> {
        self.available_models
            .read()
            .await
            .values()
            .cloned()
            .collect()
    }

    /// Get info for a specific model
    pub async fn get_model_info(&self, model_name: &str) -> Option<ModelInfo> {
        self.available_models
            .read()
            .await
            .get(model_name)
            .cloned()
    }

    /// Check if a model is ready to use
    /// If refresh=true, scans filesystem before checking (slower but accurate)
    pub async fn is_model_ready(&self, model_name: &str, refresh: bool) -> bool {
        if refresh {
            if let Err(e) = self.scan_models().await {
                log::error!("Failed to scan models: {}", e);
                return false;
            }
        }

        if let Some(info) = self.get_model_info(model_name).await {
            info.status == ModelStatus::Available
        } else {
            false
        }
    }

    /// Download a model with simple percentage callback (backward compatible)
    pub async fn download_model(
        &self,
        model_name: &str,
        progress_callback: Option<Box<dyn Fn(u8) + Send>>,
    ) -> Result<()> {
        // Wrap the simple callback to use detailed progress internally
        let detailed_callback: Option<Box<dyn Fn(DownloadProgress) + Send>> =
            progress_callback.map(|cb| {
                Box::new(move |p: DownloadProgress| cb(p.percent)) as Box<dyn Fn(DownloadProgress) + Send>
            });
        self.download_model_detailed(model_name, detailed_callback).await
    }

    /// Download a model with detailed progress (MB, speed, etc.)
    pub async fn download_model_detailed(
        &self,
        model_name: &str,
        progress_callback: Option<Box<dyn Fn(DownloadProgress) + Send>>,
    ) -> Result<()> {
        let model_def = get_model_by_name(model_name)
            .ok_or_else(|| anyhow!("未知模型：{}", model_name))?;
        let integrity = Some(download_integrity(model_name).ok_or_else(|| anyhow!("模型缺少完整性元数据，请更新应用"))?);
        // Atomic registration: concurrent clicks cannot open two writers.
        if !self.active_downloads.write().await.insert(model_name.to_string()) {
            return Err(anyhow!("此模型正在下载，请等待或取消当前任务"));
        }
        {
            let mut flag = self.cancelled_downloads.write().await;
            flag.remove(model_name);
        }
        if let Some(info) = self.available_models.write().await.get_mut(model_name) {
            info.status = ModelStatus::Downloading { progress: 0 };
        }
        let file_path = self.models_dir.join(&model_def.gguf_file);
        let completed_path = file_path.clone();
        let result = async move {
            fs::create_dir_all(&self.models_dir).await?;
            // Keep existing files and offsets. Only a verified complete model skips HTTP.
            let already_complete = fs::metadata(&file_path).await.is_ok_and(|info| {
                integrity.is_some_and(|(size, _)| info.len() == size)
            });
            if already_complete {
                self.verify_model(&file_path, integrity).await?;
                let size = fs::metadata(&file_path).await?.len();
                if let Some(ref callback) = progress_callback {
                    callback(DownloadProgress::new(size, size, 0.0));
                }
            } else {
                download::download_file(&download_sources(&model_def), &file_path, integrity,
                    &self.cancelled_downloads, model_name, progress_callback).await?;
                self.verify_model(&file_path, integrity).await?;
            }
            Ok::<(), anyhow::Error>(())
        }.await;
        let result = if self.cancelled_downloads.read().await.contains(model_name) {
            Err(anyhow!("CANCELLED: 已取消下载，进度已保留"))
        } else { result };
        // Every path, including connect/file/hash errors, releases the reservation.
        let actual_size = fs::metadata(&completed_path).await.map(|info| info.len() / 1048576).unwrap_or(0);
        self.active_downloads.write().await.remove(model_name);
        if let Some(info) = self.available_models.write().await.get_mut(model_name) {
            info.status = match &result {
                Ok(()) => ModelStatus::Available,
                Err(error) if error.to_string().starts_with("CANCELLED:") => ModelStatus::NotDownloaded,
                Err(error) if error.downcast_ref::<download::IntegrityError>().is_some() => ModelStatus::Corrupted { file_size: actual_size, expected_min_size: integrity.unwrap().0 / 1048576 },
                Err(error) => ModelStatus::Error { message: error.to_string() },
            };
        }
        result
    }

    async fn verify_model(&self, path: &PathBuf, integrity: Option<(u64, &str)>) -> Result<()> {
        let metadata = fs::metadata(path).await?;
        let identity = (metadata.len(), metadata.modified()?);
        if self.verified_files.read().await.get(path) == Some(&identity) { return Ok(()); }
        self.validate_gguf_file(path).await?;
        download::verify_file(path, integrity).await?;
        let after = fs::metadata(path).await?;
        if (after.len(), after.modified()?) != identity {
            return Err(anyhow!("校验时模型文件发生变化，请重试"));
        }
        self.verified_files.write().await.insert(path.clone(), identity);
        Ok(())
    }

    /// Validate that a file is a valid GGUF model
    async fn validate_gguf_file(&self, path: &PathBuf) -> Result<()> {
        let mut file = fs::File::open(path).await?;

        // Read first 4 bytes to check for GGUF magic number
        use tokio::io::AsyncReadExt;
        let mut magic = [0u8; 4];
        file.read_exact(&mut magic).await?;

        // GGUF magic number is "GGUF" (0x47475546)
        if &magic == b"GGUF" {
            Ok(())
        } else if &magic == b"ggjt" || &magic == b"ggla" || &magic == b"ggml" {
            // Older formats (GGML, GGJT)
            Ok(())
        } else {
            Err(download::IntegrityError("模型文件格式无效，请删除此模型后重新下载").into())
        }
    }

    /// Cancel an ongoing download
    pub async fn cancel_download(&self, model_name: &str) -> Result<()> {
        log::info!("Cancelling download for model: {}", model_name);

        // Set cancellation flag - download loop will detect this and handle cleanup
        {
            let mut cancel_flag = self.cancelled_downloads.write().await;
            cancel_flag.insert(model_name.to_string());
        }

        // Note: active_downloads cleanup is handled by the download loop when it detects
        // the cancellation flag. This avoids double-removal race condition.

        // Update status immediately for UI responsiveness
        {
            let mut models = self.available_models.write().await;
            if let Some(model_info) = models.get_mut(model_name) {
                model_info.status = ModelStatus::NotDownloaded;
            }
        }

        // Brief delay to let download loop detect cancellation
        tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;

        Ok(())
    }

    /// Delete a corrupted or available model file
    pub async fn delete_model(&self, model_name: &str) -> Result<()> {
        log::info!("Deleting model: {}", model_name);

        let active = self.active_downloads.write().await;
        if active.contains(model_name) { return Err(anyhow!("请先取消下载并等待任务停止，再删除模型")); }

        let model_def = get_model_by_name(model_name)
            .ok_or_else(|| anyhow!("Unknown model: {}", model_name))?;

        let file_path = self.models_dir.join(&model_def.gguf_file);

        if file_path.exists() {
            fs::remove_file(&file_path).await?;
            log::info!("Deleted model file: {}", file_path.display());
        }
        self.verified_files.write().await.remove(&file_path);

        // Update status
        {
            let mut models = self.available_models.write().await;
            if let Some(model_info) = models.get_mut(model_name) {
                model_info.status = ModelStatus::NotDownloaded;
            }
        }

        Ok(())
    }

    /// Get models directory path
    pub fn get_models_directory(&self) -> PathBuf {
        self.models_dir.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_download_error_status_serializes_for_frontend() {
        let status = ModelStatus::Error { message: "下载连接中断".into() };
        let json = serde_json::to_value(status).unwrap();
        assert_eq!(json["type"], "error");
        assert_eq!(json["message"], "下载连接中断");
        for model in get_available_models() {
            let (bytes, hash) = download_integrity(&model.name).expect("Every downloadable model needs exact metadata");
            assert!(bytes > 0);
            assert_eq!(hash.len(), 64);
        }
    }

    #[tokio::test]
    async fn summary_download_setup_error_allows_retry() {
        let directory = tempfile::tempdir().unwrap();
        let blocked = directory.path().join("not-a-directory");
        fs::write(&blocked, b"preserve").await.unwrap();
        let manager = ModelManager::new_with_models_dir(Some(blocked.clone())).unwrap();
        for _ in 0..2 {
            let error = manager.download_model_detailed("qwen3.5:4b", None).await.unwrap_err();
            assert!(!error.to_string().contains("正在下载"));
            assert!(manager.active_downloads.read().await.is_empty());
        }
        assert_eq!(fs::read(blocked).await.unwrap(), b"preserve");
    }

    #[tokio::test]
    async fn summary_download_delete_rejects_active_writer() {
        let directory = tempfile::tempdir().unwrap();
        let manager = ModelManager::new_with_models_dir(Some(directory.path().into())).unwrap();
        let path = directory.path().join("Qwen3.5-4B-Q4_K_M.gguf");
        fs::write(&path, b"GGUFpartial").await.unwrap();
        manager.active_downloads.write().await.insert("qwen3.5:4b".into());
        assert!(manager.delete_model("qwen3.5:4b").await.is_err());
        assert_eq!(fs::read(path).await.unwrap(), b"GGUFpartial");
    }
}
