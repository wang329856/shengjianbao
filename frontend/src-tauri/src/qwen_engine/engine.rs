//! In-process Qwen3-ASR transcription through sherpa-onnx.
//!
//! No Python runtime is involved: the desktop downloads the ONNX graph set once
//! and then loads it on demand, exactly like the Whisper engine.

use anyhow::{anyhow, Result};
use sherpa_onnx::{OfflineQwen3ASRModelConfig, OfflineRecognizer, OfflineRecognizerConfig};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::Mutex;

use crate::qwen_models::catalog;

struct LoadedModel {
    name: String,
    recognizer: Option<Arc<OfflineRecognizer>>,
    gpu: Option<super::gpu::GpuSession>,
}

pub struct QwenEngine {
    models_root: PathBuf,
    loaded: Mutex<Option<LoadedModel>>,
}

impl QwenEngine {
    pub fn new(models_root: PathBuf) -> Self {
        Self {
            models_root,
            loaded: Mutex::new(None),
        }
    }

    pub fn models_root(&self) -> &Path {
        &self.models_root
    }

    pub async fn current_model(&self) -> Option<String> {
        self.loaded
            .lock()
            .await
            .as_ref()
            .map(|model| model.name.clone())
    }

    pub async fn is_model_loaded(&self) -> bool {
        self.loaded.lock().await.is_some()
    }

    pub async fn unload(&self) {
        if let Some(mut model) = self.loaded.lock().await.take() {
            if let Some(gpu) = model.gpu.as_mut() {
                gpu.shutdown().await;
            }
        }
    }

    pub async fn load_model(&self, model_name: &str) -> Result<()> {
        let spec = catalog::find_spec(model_name)
            .ok_or_else(|| anyhow!("Unsupported Qwen model: {}", model_name))?;
        if !catalog::is_installed(&self.models_root, spec) {
            return Err(anyhow!("模型尚未下载，请先在设置中下载 Qwen3-ASR"));
        }
        let mut loaded = self.loaded.lock().await;
        if let Some(current) = loaded.as_mut() {
            if current.name == model_name
                && current.gpu.as_mut().map_or(true, |gpu| gpu.is_running())
            {
                return Ok(());
            }
        }
        // Free the previous GPU session before allocating a new model.
        if let Some(mut model) = loaded.take() {
            if let Some(gpu) = model.gpu.as_mut() {
                gpu.shutdown().await;
            }
        }
        let directory = catalog::model_directory(&self.models_root, spec);
        if spec.gpu_size.is_some() {
            let gpu = super::gpu::GpuSession::load(&directory).await?;
            *loaded = Some(LoadedModel {
                name: model_name.to_string(),
                recognizer: None,
                gpu: Some(gpu),
            });
            log::info!(
                "Qwen3-ASR '{}' loaded with native CUDA / FP16 (no Python)",
                model_name
            );
            return Ok(());
        }
        let recognizer = tokio::task::spawn_blocking(move || create_recognizer(&directory))
            .await
            .map_err(|error| anyhow!("Qwen 模型加载任务失败：{}", error))??;

        *loaded = Some(LoadedModel {
            name: model_name.to_string(),
            recognizer: Some(Arc::new(recognizer)),
            gpu: None,
        });
        log::info!("Qwen3-ASR model '{}' loaded", model_name);
        Ok(())
    }

    pub async fn transcribe(&self, samples: Vec<f32>) -> Result<String> {
        if samples.is_empty() {
            return Err(anyhow!("音频为空"));
        }
        let recognizer = {
            let mut loaded = self.loaded.lock().await;
            let model = loaded
                .as_mut()
                .ok_or_else(|| anyhow!("Qwen 模型尚未加载"))?;
            if let Some(gpu) = model.gpu.as_mut() {
                if !gpu.is_running() {
                    // A best-effort preview may have failed or been cancelled.
                    // Formal segments must recover instead of reusing its pipe.
                    gpu.shutdown().await;
                    let spec = catalog::find_spec(&model.name)
                        .ok_or_else(|| anyhow!("Unsupported Qwen model: {}", model.name))?;
                    *gpu = super::gpu::GpuSession::load(&catalog::model_directory(
                        &self.models_root,
                        spec,
                    ))
                    .await?;
                }
                return gpu.transcribe(samples).await;
            }
            model
                .recognizer
                .as_ref()
                .ok_or_else(|| anyhow!("Qwen CPU 引擎不可用"))?
                .clone()
        };

        let started = Instant::now();
        let text = tokio::task::spawn_blocking(move || {
            let stream = recognizer.create_stream();
            stream.accept_waveform(16_000, &samples);
            recognizer.decode(&stream);
            stream
                .get_result()
                .map(|result| result.text)
                .ok_or_else(|| anyhow!("Qwen 未返回转写结果"))
        })
        .await
        .map_err(|error| anyhow!("Qwen 转写任务失败：{}", error))??;

        log::info!(
            "Qwen3-ASR transcription finished in {:.2}s, {} characters",
            started.elapsed().as_secs_f64(),
            text.chars().count()
        );
        Ok(text.trim().to_string())
    }
}

fn create_recognizer(directory: &Path) -> Result<OfflineRecognizer> {
    let tokenizer = directory.join("tokenizer");
    let conv_frontend = directory.join("conv_frontend.onnx");
    let encoder = directory.join("encoder.int8.onnx");
    let decoder = directory.join("decoder.int8.onnx");
    for path in [&conv_frontend, &encoder, &decoder, &tokenizer] {
        if !path.exists() {
            return Err(anyhow!("Qwen 模型文件缺失：{}", path.display()));
        }
    }

    let mut config = OfflineRecognizerConfig::default();
    config.model_config.qwen3_asr = OfflineQwen3ASRModelConfig {
        conv_frontend: Some(conv_frontend.to_string_lossy().to_string()),
        encoder: Some(encoder.to_string_lossy().to_string()),
        decoder: Some(decoder.to_string_lossy().to_string()),
        tokenizer: Some(tokenizer.to_string_lossy().to_string()),
        max_total_len: 4096,
        max_new_tokens: 512,
        temperature: 1e-6,
        top_p: 0.8,
        seed: 42,
        hotwords: None,
    };
    config.model_config.num_threads = std::thread::available_parallelism()
        .map(|threads| threads.get().min(8) as i32)
        .unwrap_or(4);
    config.model_config.provider = Some("cpu".to_string());
    config.model_config.model_type = Some("qwen3_asr".to_string());

    OfflineRecognizer::create(&config)
        .ok_or_else(|| anyhow!("无法初始化 Qwen3-ASR 推理引擎，请检查模型文件是否完整"))
}
