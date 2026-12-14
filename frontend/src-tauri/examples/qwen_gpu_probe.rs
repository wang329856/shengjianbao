//! Run from a directory containing the chosen ONNX/CUDA runtime DLLs.
//! Arguments: MODEL_DIRECTORY WAV PROVIDER [OUTPUT_JSON]
use anyhow::{anyhow, Result};
use sherpa_onnx::{OfflineQwen3ASRModelConfig, OfflineRecognizer, OfflineRecognizerConfig, Wave};
use std::{path::PathBuf, time::Instant};

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 4 {
        return Err(anyhow!("MODEL_DIRECTORY WAV PROVIDER [OUTPUT_JSON]"));
    }
    let directory = PathBuf::from(&args[1]);
    let mut config = OfflineRecognizerConfig::default();
    config.model_config.qwen3_asr = OfflineQwen3ASRModelConfig {
        conv_frontend: Some(
            directory
                .join("conv_frontend.onnx")
                .to_string_lossy()
                .into(),
        ),
        encoder: Some(
            directory
                .join(if directory.join("encoder.onnx").exists() {
                    "encoder.onnx"
                } else {
                    "encoder.int8.onnx"
                })
                .to_string_lossy()
                .into(),
        ),
        decoder: Some(
            directory
                .join(if directory.join("decoder.onnx").exists() {
                    "decoder.onnx"
                } else {
                    "decoder.int8.onnx"
                })
                .to_string_lossy()
                .into(),
        ),
        tokenizer: Some(directory.join("tokenizer").to_string_lossy().into()),
        max_total_len: 4096,
        max_new_tokens: 512,
        temperature: 1e-6,
        top_p: 0.8,
        seed: 42,
        hotwords: None,
    };
    config.model_config.provider = Some(args[3].clone());
    config.model_config.num_threads = 8;
    config.model_config.model_type = Some("qwen3_asr".into());
    let wave = Wave::read(&args[2]).ok_or_else(|| anyhow!("Cannot read test WAV"))?;
    let duration = wave.samples().len() as f64 / wave.sample_rate() as f64;
    eprintln!("Loading {} with {}", directory.display(), args[3]);
    let started = Instant::now();
    let recognizer =
        OfflineRecognizer::create(&config).ok_or_else(|| anyhow!("Recognizer creation failed"))?;
    let loading = started.elapsed().as_secs_f64();
    let mut runs = Vec::new();
    for _ in 0..2 {
        let stream = recognizer.create_stream();
        stream.accept_waveform(wave.sample_rate(), wave.samples());
        let started = Instant::now();
        recognizer.decode(&stream);
        let result = stream
            .get_result()
            .ok_or_else(|| anyhow!("No recognition result"))?;
        if result.text.trim().is_empty() {
            return Err(anyhow!("Empty recognition"));
        }
        runs.push(
            serde_json::json!({"seconds":started.elapsed().as_secs_f64(),"text":result.text}),
        );
    }
    let report = serde_json::json!({"provider":args[3],"audio_seconds":duration,"load_seconds":loading,"runs":runs});
    let report = serde_json::to_string_pretty(&report)?;
    if let Some(output) = args.get(4) {
        std::fs::write(output, &report)?;
    }
    println!("{report}");
    Ok(())
}
