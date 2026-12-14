mod prepare;
use anyhow::{anyhow, bail, Result};
use ort::execution_providers::{CUDAExecutionProvider, ExecutionProvider};
use serde::Deserialize;
use sherpa_onnx::{OfflineQwen3ASRModelConfig, OfflineRecognizer, OfflineRecognizerConfig};
use std::{
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
};

fn emit(value: serde_json::Value) {
    println!("{value}");
    let _ = io::stdout().flush();
}
fn cuda_ready() -> Result<()> {
    let runtime_dir = std::env::var_os("SHENGJIAN_CUDA_RUNTIME_DIR")
        .map(PathBuf::from)
        .filter(|dir| dir.join("onnxruntime.dll").is_file())
        .unwrap_or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(Path::to_path_buf))
                .unwrap_or_else(|| PathBuf::from("."))
        });
    let runtime = runtime_dir.join("onnxruntime.dll");
    ort::init_from(runtime.to_string_lossy().to_string())
        .with_telemetry(false)
        .commit()?;
    let cuda = CUDAExecutionProvider::default();
    if !cuda.is_available()? {
        bail!("随附运行库未提供 CUDA 执行后端")
    }
    let mut builder = ort::session::Session::builder()?;
    cuda.register(&mut builder)
        .map_err(|e| anyhow!("CUDA 初始化失败：{e}"))?;
    // Run an actual CUDA MatMul. Merely finding the EP DLL can succeed on a
    // machine with a missing/incompatible driver. CPU fallback is forbidden.
    let mut session = builder
        .with_config_entry("session.disable_cpu_ep_fallback", "1")?
        .commit_from_memory(include_bytes!("../assets/cuda-probe.onnx"))?;
    let input = ort::value::Tensor::from_array(([2usize, 2], vec![1.0f32, 0.0, 0.0, 1.0]))?;
    let output = session.run(ort::inputs![input])?;
    let (_, values) = output[0].try_extract_tensor::<f32>()?;
    if values != [1.0, 0.0, 0.0, 1.0] {
        bail!("CUDA 自检结果错误")
    }
    Ok(())
}
fn load(directory: &Path) -> Result<OfflineRecognizer> {
    cuda_ready()?;
    let mut config = OfflineRecognizerConfig::default();
    config.model_config.qwen3_asr = OfflineQwen3ASRModelConfig {
        conv_frontend: Some(
            directory
                .join("conv_frontend.onnx")
                .to_string_lossy()
                .into(),
        ),
        encoder: Some(directory.join("encoder.onnx").to_string_lossy().into()),
        decoder: Some(directory.join("decoder.onnx").to_string_lossy().into()),
        tokenizer: Some(directory.join("tokenizer").to_string_lossy().into()),
        max_total_len: 4096,
        max_new_tokens: 512,
        temperature: 1e-6,
        top_p: 0.8,
        seed: 42,
        hotwords: None,
    };
    config.model_config.provider = Some("cuda".into());
    config.model_config.model_type = Some("qwen3_asr".into());
    config.model_config.num_threads = 4;
    OfflineRecognizer::create(&config).ok_or_else(|| anyhow!("GPU 模型初始化失败"))
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Request {
    Transcribe { samples: Vec<f32> },
    Quit,
}
fn run() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("--probe") => {
            cuda_ready()?;
            emit(serde_json::json!({"ok":true,"provider":"cuda"}));
        }
        Some("--prepare") => {
            let size = args.get(2).ok_or_else(|| anyhow!("Missing model size"))?;
            let directory = PathBuf::from(
                args.get(3)
                    .ok_or_else(|| anyhow!("Missing model directory"))?,
            );
            prepare::prepare(size, &directory, |done, total| {
                emit(serde_json::json!({"type":"progress","done":done,"total":total}))
            })?;
            emit(serde_json::json!({"ok":true,"prepared":true}));
        }
        Some("--model") => {
            let directory = PathBuf::from(
                args.get(2)
                    .ok_or_else(|| anyhow!("Missing model directory"))?,
            );
            let recognizer = load(&directory)?;
            emit(
                serde_json::json!({"ok":true,"ready":true,"provider":"cuda","precision":"float16"}),
            );
            for line in io::stdin().lock().lines() {
                let request: Request = serde_json::from_str(&line?)?;
                match request {
                    Request::Quit => break,
                    Request::Transcribe { samples } => {
                        if samples.is_empty() || samples.iter().any(|v| !v.is_finite()) {
                            emit(serde_json::json!({"ok":false,"error":"无效音频"}));
                            continue;
                        }
                        let started = std::time::Instant::now();
                        let stream = recognizer.create_stream();
                        stream.accept_waveform(16000, &samples);
                        recognizer.decode(&stream);
                        match stream.get_result() {
                            Some(result) => emit(
                                serde_json::json!({"ok":true,"text":result.text,"provider":"cuda","seconds":started.elapsed().as_secs_f64()}),
                            ),
                            None => {
                                emit(serde_json::json!({"ok":false,"error":"GPU 未返回识别结果"}))
                            }
                        }
                    }
                }
            }
        }
        _ => bail!("Use --probe, --prepare SIZE DIRECTORY, or --model DIRECTORY"),
    }
    Ok(())
}
fn main() {
    if let Err(error) = run() {
        emit(serde_json::json!({"ok":false,"error":format!("{error:#}")}));
        std::process::exit(1);
    }
}
