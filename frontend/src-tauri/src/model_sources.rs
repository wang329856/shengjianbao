//! Model download endpoints for mainland-China networks.
//!
//! The upstream project links directly to `huggingface.co`, which is often
//! unusably slow from mainland China. Every catalogued download therefore
//! exposes an ordered list of sources:
//!
//! 1. ModelScope (Alibaba's domestic model hub), when the exact file exists.
//! 2. `hf-mirror.com`, a community mirror of Hugging Face.
//! 3. The original Hugging Face endpoint, kept as the final fallback.
//!
//! The mirror requires a browser-like `User-Agent`; without one it answers
//! with a redirect to `huggingface.co`. All HTTP clients that download model
//! files must therefore send [`DOWNLOAD_USER_AGENT`].

/// Shared User-Agent for model downloads. See the module documentation.
pub const DOWNLOAD_USER_AGENT: &str =
    concat!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ",
     "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Meetily/", env!("CARGO_PKG_VERSION"));

const HF_MIRROR: &str = "https://hf-mirror.com";
const HF_ORIGIN: &str = "https://huggingface.co";
const WHISPER_MODELSCOPE: &str =
    "https://modelscope.cn/models/cjc1887415157/whisper.cpp/resolve/master";
const WHISPER_REPO: &str = "ggerganov/whisper.cpp";

/// Build the three ordered URLs for a file in a Hugging Face repository.
pub fn huggingface_sources(repo: &str, revision: &str, file: &str) -> Vec<String> {
    vec![
        format!("{HF_MIRROR}/{repo}/resolve/{revision}/{file}"),
        format!("{HF_ORIGIN}/{repo}/resolve/{revision}/{file}"),
    ]
}

/// Exact byte lengths published by Hugging Face and ModelScope. They are used
/// to reject a truncated response before it is treated as an installed model.
pub fn whisper_exact_size(model_name: &str) -> Option<u64> {
    Some(match model_name {
        "tiny" => 77_691_713,
        "base" => 147_951_465,
        "small" => 487_601_967,
        "medium" => 1_533_763_059,
        "large-v3-turbo" => 1_624_555_275,
        "large-v3" => 3_095_033_483,
        "tiny-q5_1" => 32_152_673,
        "base-q5_1" => 59_707_625,
        "small-q5_1" => 190_085_487,
        "medium-q5_0" => 539_212_467,
        "large-v3-turbo-q5_0" => 574_041_195,
        "large-v3-q5_0" => 1_081_140_203,
        _ => return None,
    })
}

fn whisper_file(model_name: &str) -> Option<String> {
    crate::config::WHISPER_MODEL_CATALOG
        .iter()
        .find(|model| model.0 == model_name)
        .map(|model| model.1.to_string())
}

/// Ordered download sources for a Whisper GGML model.
///
/// `cjc1887415157/whisper.cpp` mirrors the upstream files byte-for-byte but
/// predates the `large-v3-turbo` release, so those two models start at the
/// Hugging Face mirror instead.
pub fn whisper_sources(model_name: &str) -> Vec<String> {
    let Some(file) = whisper_file(model_name) else {
        return Vec::new();
    };
    let mut sources = Vec::with_capacity(3);
    if !matches!(model_name, "large-v3-turbo" | "large-v3-turbo-q5_0") {
        sources.push(format!("{WHISPER_MODELSCOPE}/{file}"));
    }
    sources.extend(huggingface_sources(WHISPER_REPO, "main", &file));
    sources
}

/// Ordered base URLs for a Parakeet ONNX model directory.
pub fn parakeet_base_urls(model_name: &str) -> Vec<&'static str> {
    match model_name {
        "parakeet-tdt-0.6b-v3-int8" => vec![
            "https://hf-mirror.com/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main",
            "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/main",
            "https://meetily.towardsgeneralintelligence.com/models/parakeet-tdt-0.6b-v3-onnx",
        ],
        "parakeet-tdt-0.6b-v2-int8" => vec![
            "https://hf-mirror.com/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/0bbb45a3365852604aef28b538a8f066f4ccaa85",
            "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/0bbb45a3365852604aef28b538a8f066f4ccaa85",
        ],
        _ => Vec::new(),
    }
}

/// ModelScope mirror for a built-in summary GGUF model, when available.
pub fn summary_modelscope_url(model_name: &str, huggingface_url: &str) -> Option<String> {
    let repo = match model_name {
        "qwen3.5:2b" => "unsloth/Qwen3.5-2B-GGUF",
        "qwen3.5:4b" => "unsloth/Qwen3.5-4B-GGUF",
        "gemma3:1b" => "bartowski/google_gemma-3-1b-it-GGUF",
        "gemma3:4b" => "bartowski/google_gemma-3-4b-it-GGUF",
        _ => return None,
    };
    let file = huggingface_url.rsplit('/').next()?;
    Some(format!(
        "https://modelscope.cn/models/{repo}/resolve/master/{file}"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whisper_sources_prefer_modelscope_and_keep_fallbacks() {
        let sources = whisper_sources("large-v3");
        assert!(sources[0].starts_with("https://modelscope.cn/"));
        assert!(sources.iter().any(|url| url.contains("hf-mirror.com")));
        assert!(sources.iter().any(|url| url.contains("huggingface.co")));
        assert!(sources[0].ends_with("ggml-large-v3.bin"));
    }

    #[test]
    fn whisper_turbo_skips_the_incomplete_modelscope_mirror() {
        let sources = whisper_sources("large-v3-turbo");
        assert!(!sources.iter().any(|url| url.contains("modelscope.cn")));
        assert!(sources[0].contains("hf-mirror.com"));
        assert!(sources[0].ends_with("ggml-large-v3-turbo.bin"));
    }

    #[test]
    fn every_catalogued_whisper_model_has_a_size_and_sources() {
        for (name, _file, _size, _accuracy, _speed, _description) in
            crate::config::WHISPER_MODEL_CATALOG
        {
            assert!(
                whisper_exact_size(name).is_some(),
                "missing exact size for {name}"
            );
            assert!(
                !whisper_sources(name).is_empty(),
                "missing sources for {name}"
            );
        }
    }

    #[test]
    fn parakeet_sources_are_ordered_domestic_first() {
        let urls = parakeet_base_urls("parakeet-tdt-0.6b-v3-int8");
        assert_eq!(urls.len(), 3);
        assert!(urls[0].starts_with("https://hf-mirror.com/"));
        assert!(urls[2].starts_with("https://meetily."));
    }

    #[test]
    fn summary_modelscope_urls_are_built_from_the_huggingface_url() {
        assert_eq!(
            summary_modelscope_url(
                "qwen3.5:4b",
                "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf",
            ),
            Some("https://modelscope.cn/models/unsloth/Qwen3.5-4B-GGUF/resolve/master/Qwen3.5-4B-Q4_K_M.gguf".to_string())
        );
        assert_eq!(summary_modelscope_url("unknown", "https://example.com/a.gguf"), None);
    }
}
