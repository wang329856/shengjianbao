//! Catalog and on-disk layout for the built-in Qwen3-ASR engine.
//!
//! Files come from the `zengshuishui/Qwen3-ASR-onnx` ModelScope repository,
//! which publishes the exact ONNX graph set consumed by sherpa-onnx. Using
//! ONNX means local Qwen needs no Python environment and starts from the
//! desktop like Whisper does.

use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy)]
pub struct Artifact {
    /// Path below the model directory.
    pub relative_path: &'static str,
    /// Exact byte length published by ModelScope.
    pub bytes: u64,
}

pub struct QwenModelSpec {
    /// Identifier saved in the transcript settings.
    pub id: &'static str,
    /// Directory name below the Qwen models root.
    pub directory: &'static str,
    pub display_name: &'static str,
    /// ModelScope repository that hosts the ONNX export.
    pub repo: &'static str,
    /// Sub-directory inside the repository (`model_0.6B` / `model_1.7B`).
    pub remote_root: &'static str,
    pub size_mb: u64,
    pub description: &'static str,
    pub artifacts: &'static [Artifact],
    pub gpu_size: Option<&'static str>,
}

#[cfg(test)]
const TOKENIZER: &[Artifact] = &[
    Artifact {
        relative_path: "tokenizer/merges.txt",
        bytes: 1_671_853,
    },
    Artifact {
        relative_path: "tokenizer/vocab.json",
        bytes: 2_776_833,
    },
    Artifact {
        relative_path: "tokenizer/tokenizer_config.json",
        bytes: 12_487,
    },
];

const QWEN_ASR_06B: &[Artifact] = &[
    Artifact {
        relative_path: "conv_frontend.onnx",
        bytes: 44_148_281,
    },
    Artifact {
        relative_path: "encoder.int8.onnx",
        bytes: 182_491_662,
    },
    Artifact {
        relative_path: "decoder.int8.onnx",
        bytes: 755_914_231,
    },
    Artifact {
        relative_path: "tokenizer/merges.txt",
        bytes: 1_671_853,
    },
    Artifact {
        relative_path: "tokenizer/vocab.json",
        bytes: 2_776_833,
    },
    Artifact {
        relative_path: "tokenizer/tokenizer_config.json",
        bytes: 12_487,
    },
];

const QWEN_ASR_17B: &[Artifact] = &[
    Artifact {
        relative_path: "conv_frontend.onnx",
        bytes: 48_080_441,
    },
    Artifact {
        relative_path: "encoder.int8.onnx",
        bytes: 314_222_162,
    },
    Artifact {
        relative_path: "decoder.int8.onnx",
        bytes: 2_037_458_645,
    },
    Artifact {
        relative_path: "tokenizer/merges.txt",
        bytes: 1_671_853,
    },
    Artifact {
        relative_path: "tokenizer/vocab.json",
        bytes: 2_776_833,
    },
    Artifact {
        relative_path: "tokenizer/tokenizer_config.json",
        bytes: 12_487,
    },
];

const QWEN_GPU_06B: &[Artifact] = &[
    Artifact {
        relative_path: "model.safetensors",
        bytes: 1_876_091_704,
    },
    Artifact {
        relative_path: "conv_frontend.onnx",
        bytes: 44_148_281,
    },
    Artifact {
        relative_path: "tokenizer/merges.txt",
        bytes: 1_671_853,
    },
    Artifact {
        relative_path: "tokenizer/vocab.json",
        bytes: 2_776_833,
    },
    Artifact {
        relative_path: "tokenizer/tokenizer_config.json",
        bytes: 12_487,
    },
];
const QWEN_GPU_17B: &[Artifact] = &[
    Artifact {
        relative_path: "model-00001-of-00002.safetensors",
        bytes: 4_220_320_824,
    },
    Artifact {
        relative_path: "model-00002-of-00002.safetensors",
        bytes: 478_200_688,
    },
    Artifact {
        relative_path: "conv_frontend.onnx",
        bytes: 48_080_441,
    },
    Artifact {
        relative_path: "tokenizer/merges.txt",
        bytes: 1_671_853,
    },
    Artifact {
        relative_path: "tokenizer/vocab.json",
        bytes: 2_776_833,
    },
    Artifact {
        relative_path: "tokenizer/tokenizer_config.json",
        bytes: 12_487,
    },
];

pub const MODELS: &[QwenModelSpec] = &[
    QwenModelSpec {
        id: "qwen3-asr:1.7b-gpu",
        directory: "Qwen3-ASR-1.7B-GPU",
        display_name: "Qwen3-ASR 1.7B · NVIDIA GPU",
        repo: "Qwen/Qwen3-ASR-1.7B",
        remote_root: "model_1.7B",
        size_mb: 4531,
        description:
            "免 Python，原生 CUDA / FP16；可复用本机原始权重，首次准备需要额外约 4.4 GiB 空间。",
        artifacts: QWEN_GPU_17B,
        gpu_size: Some("1.7b"),
    },
    QwenModelSpec {
        id: "qwen3-asr:0.6b-gpu",
        directory: "Qwen3-ASR-0.6B-GPU",
        display_name: "Qwen3-ASR 0.6B · NVIDIA GPU",
        repo: "Qwen/Qwen3-ASR-0.6B",
        remote_root: "model_0.6B",
        size_mb: 1836,
        description: "免 Python，原生 CUDA / FP16；资源占用较低，首次准备需要额外约 1.7 GiB 空间。",
        artifacts: QWEN_GPU_06B,
        gpu_size: Some("0.6b"),
    },
    QwenModelSpec {
        id: "qwen3-asr:0.6b",
        directory: "Qwen3-ASR-0.6B-onnx",
        display_name: "Qwen3-ASR 0.6B · 轻量",
        repo: "zengshuishui/Qwen3-ASR-onnx",
        remote_root: "model_0.6B",
        size_mb: 941,
        description: "免安装 Python，使用 CPU 运行；内存占用较低。",
        artifacts: QWEN_ASR_06B,
        gpu_size: None,
    },
    QwenModelSpec {
        id: "qwen3-asr:1.7b",
        directory: "Qwen3-ASR-1.7B-onnx",
        display_name: "Qwen3-ASR 1.7B",
        repo: "zengshuishui/Qwen3-ASR-onnx",
        remote_root: "model_1.7B",
        size_mb: 2_293,
        description: "免安装 Python，使用 CPU 运行；中文与中英混合识别，需要更多内存。",
        artifacts: QWEN_ASR_17B,
        gpu_size: None,
    },
];

pub fn find_spec(model_name: &str) -> Option<&'static QwenModelSpec> {
    MODELS.iter().find(|spec| spec.id == model_name)
}

pub fn model_directory(models_root: &Path, spec: &QwenModelSpec) -> PathBuf {
    models_root.join(spec.directory)
}

pub fn total_bytes(spec: &QwenModelSpec) -> u64 {
    spec.artifacts.iter().map(|artifact| artifact.bytes).sum()
}

/// Bytes already present for this model. Only exact artifact lengths count.
pub fn installed_bytes(models_root: &Path, spec: &QwenModelSpec) -> u64 {
    let directory = model_directory(models_root, spec);
    spec.artifacts
        .iter()
        .filter(|artifact| {
            directory
                .join(artifact.relative_path)
                .metadata()
                .is_ok_and(|metadata| metadata.is_file() && metadata.len() == artifact.bytes)
        })
        .map(|artifact| artifact.bytes)
        .sum()
}

pub fn is_installed(models_root: &Path, spec: &QwenModelSpec) -> bool {
    installed_bytes(models_root, spec) == total_bytes(spec)
        && spec.gpu_size.map_or(true, |size| {
            gpu_is_prepared(&model_directory(models_root, spec), size)
        })
}

pub fn gpu_is_prepared(directory: &Path, size: &str) -> bool {
    use sha2::{Digest, Sha256};
    let json = match size {
        "0.6b" => include_str!("../../assets/qwen-gpu/0.6b/weights.json"),
        "1.7b" => include_str!("../../assets/qwen-gpu/1.7b/weights.json"),
        _ => return false,
    };
    // 0.7.0 was built from a Windows CRLF checkout before templates were
    // pinned to LF in Git. The weights and graph plan are identical; accept
    // either newline encoding of this exact template when upgrading.
    let normalized = json.replace("\r\n", "\n");
    let expected = format!("{:x}", Sha256::digest(normalized.as_bytes()));
    let legacy = format!(
        "{:x}",
        Sha256::digest(normalized.replace('\n', "\r\n").as_bytes())
    );
    let Some(marker) = std::fs::read(directory.join("gpu-ready.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
    else {
        return false;
    };
    if marker["version"] != 1
        || (marker["template_sha256"] != expected && marker["template_sha256"] != legacy)
    {
        return false;
    }
    let Some(files) = marker["files"].as_array() else {
        return false;
    };
    if files.len() != 4 {
        return false;
    }
    let Ok(plan) = serde_json::from_str::<serde_json::Value>(json) else {
        return false;
    };
    let expected_graphs = plan["graphs"].as_array().unwrap();
    expected_graphs.iter().all(|graph| {
        let name = graph["file"].as_str().unwrap();
        let data_name = graph["data_file"].as_str().unwrap();
        let graph_bytes = match (size, name) {
            ("0.6b", "encoder.onnx") => {
                include_bytes!("../../assets/qwen-gpu/0.6b/encoder.onnx").len() as u64
            }
            ("0.6b", _) => include_bytes!("../../assets/qwen-gpu/0.6b/decoder.onnx").len() as u64,
            ("1.7b", "encoder.onnx") => {
                include_bytes!("../../assets/qwen-gpu/1.7b/encoder.onnx").len() as u64
            }
            _ => include_bytes!("../../assets/qwen-gpu/1.7b/decoder.onnx").len() as u64,
        };
        [
            (name, graph_bytes),
            (data_name, graph["data_bytes"].as_u64().unwrap()),
        ]
        .iter()
        .all(|&(name, bytes)| {
            if files
                .iter()
                .filter(|file| file["file"] == name && file["bytes"] == bytes)
                .count()
                != 1
            {
                return false;
            }
            directory
                .join(name)
                .metadata()
                .is_ok_and(|metadata| metadata.is_file() && metadata.len() == bytes)
        })
    })
}

/// Include partial artifacts in transfer progress, without treating them as valid models.
pub fn downloaded_bytes(models_root: &Path, spec: &QwenModelSpec) -> u64 {
    let directory = model_directory(models_root, spec);
    spec.artifacts
        .iter()
        .map(|artifact| {
            directory
                .join(artifact.relative_path)
                .metadata()
                .ok()
                .filter(|metadata| metadata.is_file() && metadata.len() <= artifact.bytes)
                .map(|metadata| metadata.len())
                .unwrap_or(0)
        })
        .sum()
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum QwenModelStatus {
    NotDownloaded,
    Partial { downloaded_bytes: u64 },
    Downloading { progress: u8 },
    Available,
}

#[derive(Debug, Clone, Serialize)]
pub struct QwenModelInfo {
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub size_mb: u64,
    pub size_bytes: u64,
    pub downloaded_bytes: u64,
    pub status: QwenModelStatus,
    pub directory: String,
    pub execution_provider: &'static str,
}

pub fn model_info(models_root: &Path, spec: &QwenModelSpec) -> QwenModelInfo {
    let total = total_bytes(spec);
    let downloaded = downloaded_bytes(models_root, spec);
    let status = if is_installed(models_root, spec) {
        QwenModelStatus::Available
    } else if downloaded > 0 {
        QwenModelStatus::Partial {
            downloaded_bytes: downloaded,
        }
    } else {
        QwenModelStatus::NotDownloaded
    };
    QwenModelInfo {
        name: spec.id.to_string(),
        display_name: spec.display_name.to_string(),
        description: spec.description.to_string(),
        size_mb: spec.size_mb,
        size_bytes: total,
        downloaded_bytes: downloaded,
        status,
        directory: model_directory(models_root, spec)
            .to_string_lossy()
            .to_string(),
        execution_provider: if spec.gpu_size.is_some() {
            "cuda"
        } else {
            "cpu"
        },
    }
}

/// Ordered download URLs for one artifact: ModelScope first (mainland China),
/// then the Hugging Face mirror, then the origin.
pub fn artifact_sources(spec: &QwenModelSpec, artifact: &Artifact) -> Vec<String> {
    if spec.gpu_size.is_some() {
        let (repo, remote_path) = if artifact.relative_path == "conv_frontend.onnx" {
            (
                "zengshuishui/Qwen3-ASR-onnx",
                format!("{}/conv_frontend.onnx", spec.remote_root),
            )
        } else {
            (
                spec.repo,
                artifact
                    .relative_path
                    .strip_prefix("tokenizer/")
                    .unwrap_or(artifact.relative_path)
                    .to_string(),
            )
        };
        return vec![
            format!("https://modelscope.cn/models/{repo}/resolve/master/{remote_path}"),
            format!("https://hf-mirror.com/{repo}/resolve/main/{remote_path}"),
            format!("https://huggingface.co/{repo}/resolve/main/{remote_path}"),
        ];
    }
    // The ONNX graphs live under model_0.6B / model_1.7B, while the shared
    // tokenizer files sit at the repository root.
    let remote_path = if artifact.relative_path.starts_with("tokenizer/") {
        artifact.relative_path.to_string()
    } else {
        format!("{}/{}", spec.remote_root, artifact.relative_path)
    };
    vec![
        format!(
            "https://modelscope.cn/models/{}/resolve/master/{}",
            spec.repo, remote_path
        ),
        format!(
            "https://hf-mirror.com/{}/resolve/main/{}",
            spec.repo, remote_path
        ),
        format!(
            "https://huggingface.co/{}/resolve/main/{}",
            spec.repo, remote_path
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gpu_readiness_requires_every_prepared_file_and_current_template() {
        use sha2::{Digest, Sha256};
        let directory = tempfile::tempdir().unwrap();
        let json = include_str!("../../assets/qwen-gpu/0.6b/weights.json");
        let plan: serde_json::Value = serde_json::from_str(json).unwrap();
        let mut files = Vec::new();
        for graph in plan["graphs"].as_array().unwrap() {
            let name = graph["file"].as_str().unwrap();
            let bytes = if name == "encoder.onnx" {
                include_bytes!("../../assets/qwen-gpu/0.6b/encoder.onnx").len()
            } else {
                include_bytes!("../../assets/qwen-gpu/0.6b/decoder.onnx").len()
            } as u64;
            for (file, length) in [
                (name, bytes),
                (
                    graph["data_file"].as_str().unwrap(),
                    graph["data_bytes"].as_u64().unwrap(),
                ),
            ] {
                std::fs::File::create(directory.path().join(file))
                    .unwrap()
                    .set_len(length)
                    .unwrap();
                files.push(serde_json::json!({"file":file,"bytes":length}));
            }
        }
        let mut marker = serde_json::json!({"version":1,"template_sha256":format!("{:x}",Sha256::digest(json.as_bytes())),"files":files});
        let write = |marker: &serde_json::Value| {
            std::fs::write(directory.path().join("gpu-ready.json"), marker.to_string()).unwrap()
        };
        write(&marker);
        assert!(gpu_is_prepared(directory.path(), "0.6b"));
        marker["template_sha256"] = format!(
            "{:x}",
            Sha256::digest(json.replace("\r\n", "\n").replace('\n', "\r\n").as_bytes())
        )
        .into();
        write(&marker);
        assert!(gpu_is_prepared(directory.path(), "0.6b"));
        marker["template_sha256"] = "stale".into();
        write(&marker);
        assert!(!gpu_is_prepared(directory.path(), "0.6b"));
        marker["template_sha256"] = format!("{:x}", Sha256::digest(json.as_bytes())).into();
        write(&marker);
        std::fs::File::create(directory.path().join("decoder.onnx.data")).unwrap();
        assert!(!gpu_is_prepared(directory.path(), "0.6b"));
        marker["template_sha256"] = "stale".into();
        write(&marker);
        assert!(!gpu_is_prepared(directory.path(), "0.6b"));
    }

    #[test]
    fn every_model_has_exact_artifacts_and_consistent_size_labels() {
        for spec in MODELS {
            assert!(!spec.artifacts.is_empty());
            assert!(spec.artifacts.iter().all(|artifact| artifact.bytes > 0));
            let total_mib = total_bytes(spec) / (1024 * 1024);
            assert!(
                total_mib.abs_diff(spec.size_mb) <= 2,
                "{} label {} MiB does not match exact {} MiB",
                spec.id,
                spec.size_mb,
                total_mib
            );
        }
    }

    #[test]
    fn tokenizer_files_are_part_of_every_model() {
        for spec in MODELS {
            for artifact in TOKENIZER {
                assert!(spec
                    .artifacts
                    .iter()
                    .any(|candidate| candidate.relative_path == artifact.relative_path));
            }
        }
    }

    #[test]
    fn artifact_sources_are_ordered_domestic_first() {
        let spec = find_spec("qwen3-asr:0.6b").unwrap();
        let sources = artifact_sources(spec, &spec.artifacts[0]);
        assert!(sources[0].starts_with("https://modelscope.cn/models/zengshuishui/Qwen3-ASR-onnx/"));
        assert!(sources[0].contains("/model_0.6B/"));
        assert!(sources[1].starts_with("https://hf-mirror.com/"));
        assert!(sources[2].starts_with("https://huggingface.co/"));

        let tokenizer = spec
            .artifacts
            .iter()
            .find(|artifact| artifact.relative_path.starts_with("tokenizer/"))
            .unwrap();
        let tokenizer_sources = artifact_sources(spec, tokenizer);
        assert!(tokenizer_sources[0].contains("/resolve/master/tokenizer/"));
        assert!(!tokenizer_sources[0].contains("model_0.6B"));
    }

    #[test]
    fn installed_bytes_requires_exact_lengths() {
        let directory = tempfile::tempdir().unwrap();
        let spec = find_spec("qwen3-asr:0.6b").unwrap();
        let model_dir = model_directory(directory.path(), spec);
        std::fs::create_dir_all(&model_dir).unwrap();
        std::fs::write(model_dir.join("conv_frontend.onnx"), vec![0u8; 44_148_281]).unwrap();
        assert_eq!(installed_bytes(directory.path(), spec), 44_148_281);
        std::fs::write(model_dir.join("conv_frontend.onnx"), b"short").unwrap();
        assert_eq!(installed_bytes(directory.path(), spec), 0);
    }

    #[test]
    fn partial_model_reports_resumable_bytes_without_becoming_available() {
        let directory = tempfile::tempdir().unwrap();
        let spec = find_spec("qwen3-asr:0.6b").unwrap();
        let model_dir = model_directory(directory.path(), spec);
        std::fs::create_dir_all(&model_dir).unwrap();
        std::fs::write(model_dir.join("conv_frontend.onnx"), b"partial").unwrap();
        let info = model_info(directory.path(), spec);
        assert_eq!(info.downloaded_bytes, 7);
        assert!(matches!(
            info.status,
            QwenModelStatus::Partial {
                downloaded_bytes: 7
            }
        ));
        assert!(!is_installed(directory.path(), spec));
    }
}
