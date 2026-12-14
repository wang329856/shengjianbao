"""Explicit download from ModelScope, suitable for mainland China."""
import argparse
from pathlib import Path


def download_diarization(output):
    """Download every neural component explicitly, without a gated HF account."""
    from modelscope import snapshot_download
    # The model card's old v1.0.0 tag currently returns 404. The maintained
    # master configuration uses these three published Chinese speech models.
    sources = (
        ("iic/speech_campplus_speaker-diarization_common", "campplus-diarization", "master", ["configuration.json", "README.md", "examples/2speakers_example.*"]),
        ("iic/speech_campplus_sv_zh-cn_16k-common", "campplus-speaker", "master", ["configuration.json", "config.yaml", "campplus_cn_common.bin", "README.md"]),
        ("iic/speech_campplus-transformer_scl_zh-cn_16k-common", "campplus-change", "master", ["configuration.json", "campplus_cn_encoder.pt", "transformer_backend.pt", "README.md"]),
        ("iic/speech_fsmn_vad_zh-cn-16k-common-pytorch", "campplus-vad", "v2.0.2", ["configuration.json", "config.yaml", "model.pb", "am.mvn", "README.md"]),
    )
    for model, folder, revision, patterns in sources:
        snapshot_download(model, revision=revision, local_dir=str(output / folder), allow_patterns=patterns)
        print(f"模型已保存：{output / folder}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="下载中文会议本地转写模型")
    parser.add_argument("--size", choices=["0.6B", "1.7B"], help="Qwen3-ASR 规格；默认 1.7B")
    parser.add_argument("--diarization", action="store_true", help="下载完整 CAM++ 中文说话人模型；可与 --size 同时使用")
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "models")
    args = parser.parse_args()
    from modelscope import snapshot_download
    if args.size or not args.diarization:
        name = f"Qwen3-ASR-{args.size or '1.7B'}"
        snapshot_download(f"Qwen/{name}", local_dir=str(args.output / name))
        print(f"模型已保存：{args.output / name}")
    if args.diarization:
        download_diarization(args.output)
