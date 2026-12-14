use anyhow::{anyhow, bail, Context, Result};
use half::{bf16, f16};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
struct Plan {
    version: u32,
    source_files: Vec<SourceFile>,
    graphs: Vec<Graph>,
}
#[derive(Deserialize)]
struct SourceFile {
    file: String,
    bytes: u64,
}
#[derive(Deserialize)]
struct Graph {
    file: String,
    data_file: String,
    data_bytes: u64,
    tensors: Vec<Tensor>,
}
#[derive(Deserialize)]
struct Tensor {
    source_key: String,
    source_shape: Vec<usize>,
    transpose: bool,
    offset: u64,
    bytes: u64,
    dtype: String,
}
#[derive(Deserialize)]
struct SourceTensor {
    dtype: String,
    shape: Vec<usize>,
    data_offsets: [u64; 2],
}
struct Source {
    file: PathBuf,
    base: u64,
    tensor: SourceTensor,
}

fn templates(size: &str) -> Result<(&'static str, &'static [u8], &'static [u8])> {
    match size {
        "0.6b" => Ok((
            include_str!("../../frontend/src-tauri/assets/qwen-gpu/0.6b/weights.json"),
            include_bytes!("../../frontend/src-tauri/assets/qwen-gpu/0.6b/encoder.onnx"),
            include_bytes!("../../frontend/src-tauri/assets/qwen-gpu/0.6b/decoder.onnx"),
        )),
        "1.7b" => Ok((
            include_str!("../../frontend/src-tauri/assets/qwen-gpu/1.7b/weights.json"),
            include_bytes!("../../frontend/src-tauri/assets/qwen-gpu/1.7b/encoder.onnx"),
            include_bytes!("../../frontend/src-tauri/assets/qwen-gpu/1.7b/decoder.onnx"),
        )),
        _ => bail!("Unsupported GPU model size: {size}"),
    }
}

fn encode_bf16(input: &[u8], shape: &[usize], transpose: bool, dtype: &str) -> Result<Vec<u8>> {
    let width = match dtype {
        "F16" => 2,
        "F32" => 4,
        _ => bail!("Unsupported target dtype"),
    };
    let count = shape.iter().try_fold(1usize, |n, &dim| {
        n.checked_mul(dim)
            .ok_or_else(|| anyhow!("Tensor size overflow"))
    })?;
    if input.len()
        != count
            .checked_mul(2)
            .ok_or_else(|| anyhow!("Tensor size overflow"))?
    {
        bail!("BF16 tensor byte count mismatch")
    }
    if transpose && shape.len() != 2 {
        bail!("Only matrix transposes are supported")
    }
    let mut output = vec![
        0u8;
        count
            .checked_mul(width)
            .ok_or_else(|| anyhow!("Tensor size overflow"))?
    ];
    let mut write = |source: usize, target: usize| {
        let bits = u16::from_le_bytes([input[2 * source], input[2 * source + 1]]);
        let value = bf16::from_bits(bits).to_f32();
        if width == 2 {
            output[2 * target..2 * target + 2]
                .copy_from_slice(&f16::from_f32(value).to_bits().to_le_bytes());
        } else {
            output[4 * target..4 * target + 4].copy_from_slice(&value.to_le_bytes());
        }
    };
    if transpose {
        let (rows, columns) = (shape[0], shape[1]);
        for row_base in (0..rows).step_by(32) {
            for col_base in (0..columns).step_by(32) {
                for row in row_base..(row_base + 32).min(rows) {
                    for col in col_base..(col_base + 32).min(columns) {
                        write(row * columns + col, col * rows + row);
                    }
                }
            }
        }
    } else {
        for i in 0..count {
            write(i, i);
        }
    }
    Ok(output)
}

fn replace_file(part: &Path, destination: &Path) -> Result<()> {
    if destination.exists() {
        fs::remove_file(destination)?;
    }
    fs::rename(part, destination)?;
    Ok(())
}

pub fn prepare(size: &str, directory: &Path, mut progress: impl FnMut(u64, u64)) -> Result<()> {
    let (json, encoder, decoder) = templates(size)?;
    let plan: Plan = serde_json::from_str(json)?;
    if plan.version != 1 {
        bail!("Unknown GPU template version")
    }
    fs::create_dir_all(directory)?;
    // A readiness marker is written only after every output has been completed.
    let marker = directory.join("gpu-ready.json");
    if marker.exists() {
        fs::remove_file(&marker)?;
    }
    let mut sources = HashMap::new();
    for source in &plan.source_files {
        let path = directory.join(&source.file);
        let mut file =
            File::open(&path).with_context(|| format!("Missing weight file {}", source.file))?;
        if file.metadata()?.len() != source.bytes {
            bail!("Weight file length mismatch: {}", source.file)
        }
        let mut length = [0u8; 8];
        file.read_exact(&mut length)?;
        let length = u64::from_le_bytes(length);
        if length > 16 * 1024 * 1024 || length + 8 > source.bytes {
            bail!("Invalid safetensors header")
        }
        let mut header = vec![0u8; length as usize];
        file.read_exact(&mut header)?;
        let entries: HashMap<String, serde_json::Value> = serde_json::from_slice(&header)?;
        for (name, value) in entries {
            if name == "__metadata__" {
                continue;
            }
            let tensor: SourceTensor = serde_json::from_value(value)?;
            if tensor.data_offsets[0] > tensor.data_offsets[1]
                || tensor.data_offsets[1] > source.bytes - 8 - length
            {
                bail!("Invalid tensor bounds: {name}")
            }
            if sources
                .insert(
                    name.clone(),
                    Source {
                        file: path.clone(),
                        base: 8 + length,
                        tensor,
                    },
                )
                .is_some()
            {
                bail!("Duplicate source tensor {name}")
            }
        }
    }
    let total: u64 = plan.graphs.iter().map(|g| g.data_bytes).sum();
    let mut complete = 0u64;
    let mut outputs = Vec::new();
    for graph in &plan.graphs {
        let destination = directory.join(&graph.data_file);
        let part = directory.join(format!("{}.part", graph.data_file));
        let mut output = File::create(&part)?;
        for tensor in &graph.tensors {
            if output.stream_position()? != tensor.offset {
                bail!("Non-contiguous GPU template")
            }
            let source = sources
                .get(&tensor.source_key)
                .ok_or_else(|| anyhow!("Missing original tensor {}", tensor.source_key))?;
            if source.tensor.dtype != "BF16" || source.tensor.shape != tensor.source_shape {
                bail!("Original tensor schema mismatch: {}", tensor.source_key)
            }
            let length = source.tensor.data_offsets[1] - source.tensor.data_offsets[0];
            let mut input = vec![0u8; usize::try_from(length)?];
            let mut file = File::open(&source.file)?;
            file.seek(SeekFrom::Start(source.base + source.tensor.data_offsets[0]))?;
            file.read_exact(&mut input)?;
            let prepared = encode_bf16(
                &input,
                &tensor.source_shape,
                tensor.transpose,
                &tensor.dtype,
            )?;
            if prepared.len() as u64 != tensor.bytes {
                bail!("Prepared tensor length mismatch")
            }
            output.write_all(&prepared)?;
            complete += tensor.bytes;
            progress(complete, total);
        }
        output.sync_all()?;
        if output.metadata()?.len() != graph.data_bytes {
            bail!("GPU data length mismatch")
        }
        drop(output);
        replace_file(&part, &destination)?;
        let bytes = if graph.file == "encoder.onnx" {
            encoder
        } else {
            decoder
        };
        let graph_part = directory.join(format!("{}.part", graph.file));
        fs::write(&graph_part, bytes)?;
        replace_file(&graph_part, &directory.join(&graph.file))?;
        outputs.push(serde_json::json!({"file":graph.file,"bytes":bytes.len()}));
        outputs.push(serde_json::json!({"file":graph.data_file,"bytes":graph.data_bytes}));
    }
    let state = serde_json::json!({"version":1,"template_sha256":format!("{:x}",Sha256::digest(json.as_bytes())),"files":outputs});
    let part = directory.join("gpu-ready.json.part");
    fs::write(&part, serde_json::to_vec(&state)?)?;
    replace_file(&part, &marker)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transpose_and_precision_match_known_bf16_matrix() {
        let values: Vec<u8> = [1.0f32, 2.0, 3.0, 4.0, 5.0, 6.0]
            .iter()
            .flat_map(|&v| bf16::from_f32(v).to_bits().to_le_bytes())
            .collect();
        let output = encode_bf16(&values, &[2, 3], true, "F16").unwrap();
        let actual: Vec<f32> = output
            .chunks_exact(2)
            .map(|v| f16::from_bits(u16::from_le_bytes([v[0], v[1]])).to_f32())
            .collect();
        assert_eq!(actual, vec![1.0, 4.0, 2.0, 5.0, 3.0, 6.0]);
        assert!(encode_bf16(&values, &[2, 2], true, "F16").is_err());
    }
    #[test]
    fn both_plans_cover_contiguous_outputs() {
        for size in ["0.6b", "1.7b"] {
            let (json, _, _) = templates(size).unwrap();
            let plan: Plan = serde_json::from_str(json).unwrap();
            for graph in plan.graphs {
                let mut offset = 0;
                for tensor in graph.tensors {
                    assert_eq!(tensor.offset, offset);
                    offset += tensor.bytes;
                }
                assert_eq!(offset, graph.data_bytes);
            }
        }
    }
}
