"""Offline adapter for Alibaba's official ModelScope CAM++ diarization pipeline.

Clustering, VAD, speaker embeddings and boundary refinement use the upstream
implementation. Only model location, device lifetime and service errors differ.
"""
import importlib.metadata
from pathlib import Path


REQUIRED_FILES = {
    "campplus-diarization": ("configuration.json",),
    "campplus-speaker": ("configuration.json", "campplus_cn_common.bin"),
    "campplus-change": ("configuration.json", "campplus_cn_encoder.pt", "transformer_backend.pt"),
    "campplus-vad": ("configuration.json", "config.yaml", "model.pb", "am.mvn"),
}
DEPENDENCIES = ("modelscope", "funasr", "hdbscan", "umap-learn", "addict", "datasets", "simplejson")


def missing_components(root):
    root = Path(root)
    missing = [f"{folder}/{name}" for folder, names in REQUIRED_FILES.items()
               for name in names if not (root / folder / name).is_file()
               or (root / folder / name).stat().st_size == 0]
    for package in DEPENDENCIES:
        try:
            importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            missing.append(f"Python dependency: {package}")
    return missing


class CampPlusDiarizer:
    def __init__(self, root):
        from modelscope.models import Model
        from modelscope.pipelines import pipeline
        from modelscope.pipelines.audio.segmentation_clustering_pipeline import SegmentationClusteringPipeline

        root = Path(root).resolve()
        # Construct the official components explicitly on CPU. In particular the
        # upstream pipeline otherwise lazily downloads its VAD/change models.
        self.speaker = pipeline(task="speaker-verification", model=str(root / "campplus-speaker"), device="cpu")
        self.change = pipeline(task="speaker-diarization", model=str(root / "campplus-change"), device="cpu")
        self.vad = pipeline(task="voice-activity-detection", model=str(root / "campplus-vad"), device="cpu", disable_update=True)
        cluster = Model.from_pretrained(
            str(root / "campplus-diarization"), device="cpu",
            speaker_model=self.speaker.model,
            change_locator=str(root / "campplus-change"),
            vad_model=str(root / "campplus-vad"),
        )
        self.pipeline = SegmentationClusteringPipeline(model=cluster, device="cpu")
        self.pipeline.sv_pipeline = self.speaker
        self.pipeline.vad_pipeline = self.vad
        self.pipeline.change_locator_pipeline = self.change

    def to(self, device):
        import torch
        device = torch.device(device)
        # Feature extraction, VAD and clustering stay on CPU; the neural speaker
        # networks share the GPU only during the diarization phase.
        self.speaker.model.embedding_model.to(device)
        self.speaker.model.device = device
        self.change.model.encoder.to(device)
        self.change.model.backend.to(device)
        self.change.model.device = device
        if device.type == "cpu":
            # Upstream attention modules cache their last GPU attention matrix
            # in a plain attribute, which nn.Module.to() cannot offload.
            for module in self.change.model.backend.modules():
                if isinstance(getattr(module, "att", None), torch.Tensor):
                    module.att = None
        return self

    def __call__(self, audio, num_speakers=None):
        # Reset per-call options: upstream config.update otherwise leaks a
        # previous request's oracle speaker count into automatic detection.
        self.pipeline.config.pop("oracle_num", None)
        vad_segments = self.pipeline.preprocess(audio)
        if not vad_segments:
            return []
        if sum(end - start for start, end, _ in vad_segments) <= 5:
            raise ValueError("CAM++ 需要超过 5 秒的有效语音；建议使用至少 30 秒的多人录音")
        kwargs = {"oracle_num": num_speakers} if num_speakers else {}
        return self.pipeline(vad_segments, **kwargs)["text"]
