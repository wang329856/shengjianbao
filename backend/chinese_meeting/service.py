"""Loopback-only Qwen3-ASR + CAM++ service. Model downloads are explicit."""
import io
import gc
import logging
import os
import sys
import threading
from pathlib import Path

# Never download model weights as an unexpected side effect of a meeting.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["PYANNOTE_METRICS_ENABLED"] = "0"

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.concurrency import run_in_threadpool

app = FastAPI(title="Meetily 中文会议本地服务", version="1.0")
LOCK = threading.Lock()
STREAM_STATE_LOCK = threading.Lock()
active_streaming_requests = 0
ROOT = Path(os.environ.get("MEETILY_MODEL_DIR", str(Path(__file__).parent / "models")))
MODELS = {
    "Qwen/Qwen3-ASR-0.6B": Path(os.environ.get("QWEN_ASR_06B_PATH", str(ROOT / "Qwen3-ASR-0.6B"))),
    "Qwen/Qwen3-ASR-1.7B": Path(os.environ.get("QWEN_ASR_17B_PATH", str(ROOT / "Qwen3-ASR-1.7B"))),
}
DIARIZATION = Path(os.environ.get("PYANNOTE_MODEL_PATH", str(ROOT / "speaker-diarization-community-1")))
CAMPPLUS_ROOT = Path(os.environ.get("CAMPPLUS_MODEL_ROOT", str(ROOT)))
_asr = None
_asr_id = None
_diarizer = None
_runtime = {"loadedModel": None, "device": None, "precision": None, "attention": None}
MAX_BYTES = 231_000_000  # 2 hours of 16 kHz PCM16 plus WAV header
LANGUAGES = {
    "zh": "Chinese", "yue": "Cantonese", "en": "English", "ja": "Japanese",
    "ko": "Korean", "de": "German", "fr": "French", "es": "Spanish",
    "ru": "Russian", "pt": "Portuguese", "ar": "Arabic", "it": "Italian",
}


def available_models():
    return [name for name, path in MODELS.items() if (path / "config.json").is_file()]


def clear_cuda_cache():
    torch = sys.modules.get("torch")
    if torch is not None and torch.cuda.is_available():
        # PyTorch 2.8 retains a cuBLAS workspace (~8 MB) outside model tensors.
        # Guard the optional hook so CPU builds and future versions still work.
        clear_workspaces = getattr(getattr(torch, "_C", None), "_cuda_clearCublasWorkspaces", None)
        if clear_workspaces is not None:
            clear_workspaces()
        torch.cuda.empty_cache()


def release_asr():
    """Caller holds LOCK. Never retain two ASR checkpoints on an 8 GB GPU."""
    global _asr, _asr_id
    _asr = None
    _asr_id = None
    _runtime.update(loadedModel=None, device=None, precision=None, attention=None, gpuAllocatedMiB=0, gpuReservedMiB=0, gpuPeakMiB=0)
    gc.collect()
    clear_cuda_cache()


def inference_context():
    # Keep contract tests independent of PyTorch while real inference disables autograd.
    from contextlib import nullcontext
    torch = sys.modules.get("torch")
    return torch.inference_mode() if torch is not None else nullcontext()


def release_all_models():
    global _diarizer
    _diarizer = None
    release_asr()


def out_of_memory():
    logging.getLogger("meetily.local").warning("GPU 显存不足，已清理本地模型；请释放其他 GPU 模型或选择 0.6B 后重试")
    return HTTPException(503, "显存不足，已释放本地模型。请先卸载其他 GPU 模型，再重试或改用 0.6B")


def load_asr(model):
    global _asr, _asr_id
    if model not in MODELS or model not in available_models():
        raise HTTPException(400, "模型尚未下载，请先运行 download_models.py 或配置本地模型路径")
    if _asr_id != model:
        import torch
        from qwen_asr import Qwen3ASRModel
        release_asr()
        device = os.environ.get("MEETILY_DEVICE", "cuda:0" if torch.cuda.is_available() else "cpu")
        precision = os.environ.get("MEETILY_PRECISION", "auto").lower()
        can_bf16 = device.startswith("cuda") and torch.cuda.is_available() and torch.cuda.is_bf16_supported()
        if precision == "bf16" and not can_bf16:
            raise HTTPException(400, "当前 BF16 配置需要支持 BF16 的 NVIDIA 显卡，请检查驱动或切换普通启动方式")
        dtype = torch.bfloat16 if can_bf16 and precision != "fp32" else torch.float32
        threads = max(1, min(int(os.environ.get("MEETILY_CPU_THREADS", "4")), os.cpu_count() or 4))
        torch.set_num_threads(threads)
        attention = os.environ.get("MEETILY_ATTENTION", "sdpa")
        try:
            _asr = Qwen3ASRModel.from_pretrained(
                str(MODELS[model]), dtype=dtype, device_map=device,
                max_inference_batch_size=1, max_new_tokens=1024,
                attn_implementation=attention, low_cpu_mem_usage=True,
            )
        except torch.cuda.OutOfMemoryError as error:
            error.__traceback__ = None
            release_asr()
            raise out_of_memory() from None
        _asr_id = model
        _runtime.update(loadedModel=model, device=device, precision=str(_asr.model.dtype).replace("torch.", ""), attention=attention, batchSize=1, cpuThreads=threads)
    return _asr


def decode_wav(data):
    import numpy as np
    import soundfile as sf
    try:
        samples, rate = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    except Exception:
        raise HTTPException(400, "无法读取音频，请使用 16 kHz WAV") from None
    if rate != 16000:
        raise HTTPException(400, "本地服务接收 16 kHz WAV；Meetily 会自动转换")
    audio = samples.mean(axis=1)
    if len(audio) < 1600 or not np.isfinite(audio).all():
        raise HTTPException(400, "音频过短或包含无效采样")
    if len(audio) > 16000 * 60 * 120:
        raise HTTPException(413, "单次最多支持 2 小时录音")
    return audio


async def read_upload(file):
    data = bytearray()
    try:
        while part := await file.read(1024 * 1024):
            data.extend(part)
            if len(data) > MAX_BYTES:
                raise HTTPException(413, "音频文件超过大小限制")
        return bytes(data)
    finally:
        await file.close()


def transcribe(data, model, language):
    audio = decode_wav(data)
    lang = None if not language or language == "auto" else LANGUAGES.get(language, language)
    with LOCK:
        engine = load_asr(model)
        torch = sys.modules.get("torch")
        if torch is not None and torch.cuda.is_available():
            torch.cuda.reset_peak_memory_stats()
        try:
            with inference_context():
                results = engine.transcribe(audio=(audio, 16000), language=lang)
        except Exception as error:
            torch = sys.modules.get("torch")
            if torch is not None and isinstance(error, torch.cuda.OutOfMemoryError):
                error.__traceback__ = None
                del engine
                release_asr()
                raise out_of_memory() from None
            raise
        if torch is not None and torch.cuda.is_available():
            _runtime.update(gpuAllocatedMiB=round(torch.cuda.memory_allocated()/2**20, 1), gpuReservedMiB=round(torch.cuda.memory_reserved()/2**20, 1), gpuPeakMiB=round(torch.cuda.max_memory_allocated()/2**20, 1))
    return {"text": "".join(r.text for r in results), "model": model}


def merge_turns(turns, duration):
    """Keep chronological, non-overlapping turns and stable human-readable labels."""
    labels = {}
    result = []
    for start, end, speaker in sorted(turns, key=lambda row: (row[0], row[1])):
        start, end = max(0.0, float(start)), min(duration, float(end))
        if end - start < 0.1:
            continue
        label = labels.setdefault(speaker, f"说话人 {len(labels) + 1}")
        if result and result[-1][2] == label and start - result[-1][1] <= 0.3:
            result[-1] = (result[-1][0], max(end, result[-1][1]), label)
        else:
            result.append((start, end, label))
    return result


def choose_diarization_model(requested_model=None):
    installed = available_models()
    preferred = os.environ.get("MEETILY_DEFAULT_ASR", "Qwen/Qwen3-ASR-1.7B")
    model = requested_model or os.environ.get("MEETILY_DIARIZATION_ASR") or (preferred if preferred in installed else next(iter(installed), None))
    if model not in installed:
        raise HTTPException(400, "说话人转写模型未安装，请先下载所选 Qwen3-ASR 模型")
    return model


def diarization_engine():
    return os.environ.get("MEETILY_DIARIZATION_ENGINE", "pyannote" if os.environ.get("PYANNOTE_MODEL_PATH") else "campplus").lower()


def diarization_status():
    engine = diarization_engine()
    if engine == "campplus":
        from campplus import missing_components
        missing = missing_components(CAMPPLUS_ROOT)
    elif engine == "pyannote":
        # Community-1 references two local submodels. A lone config is not ready.
        missing = [name for name in ("config.yaml", "segmentation/pytorch_model.bin", "embedding/pytorch_model.bin") if not (DIARIZATION / name).is_file()]
    else:
        missing = ["未知说话人引擎配置"]
    if not available_models():
        missing.append("Qwen3-ASR")
    return engine, missing


def diarize(data, num_speakers, requested_model=None):
    global _diarizer
    import torch
    backend, missing = diarization_status()
    if missing:
        raise HTTPException(400, "说话人模型未安装完整，请运行 download_models.py --diarization。缺少：" + ", ".join(missing))
    audio = decode_wav(data)
    model = choose_diarization_model(requested_model)
    with LOCK:
        # Diarization and 1.7B ASR run in separate GPU phases on 8 GB laptops.
        release_asr()
        device = os.environ.get("MEETILY_DEVICE", "cuda:0" if torch.cuda.is_available() else "cpu")
        try:
            if _diarizer is None:
                if backend == "campplus":
                    from campplus import CampPlusDiarizer
                    _diarizer = CampPlusDiarizer(CAMPPLUS_ROOT)
                else:
                    from pyannote.audio import Pipeline
                    _diarizer = Pipeline.from_pretrained(str(DIARIZATION))
            _diarizer.to(torch.device(device))
            with torch.inference_mode():
                if backend == "campplus":
                    output = _diarizer(audio, num_speakers)
                else:
                    kwargs = {"num_speakers": num_speakers} if num_speakers else {}
                    output = _diarizer({"waveform": torch.from_numpy(audio).unsqueeze(0), "sample_rate": 16000}, **kwargs)
        except torch.cuda.OutOfMemoryError as error:
            error.__traceback__ = None
            _diarizer = None
            gc.collect()
            raise out_of_memory() from None
        except ValueError as error:
            raise HTTPException(400, str(error)) from None
        finally:
            if _diarizer is not None:
                try:
                    _diarizer.to(torch.device("cpu"))
                except Exception as error:
                    error.__traceback__ = None
                    _diarizer = None
                    gc.collect()
            clear_cuda_cache()
        if backend == "campplus":
            raw_turns = output
        else:
            annotation = getattr(output, "exclusive_speaker_diarization", None)
            if annotation is None:
                annotation = getattr(output, "speaker_diarization", output)
            raw_turns = [(turn.start, turn.end, speaker) for turn, _, speaker in annotation.itertracks(yield_label=True)]
        turns = merge_turns(raw_turns, len(audio) / 16000)
        if not turns:
            return {"segments": []}
        engine = load_asr(model)
        segments = []
        for start, end, speaker in turns:
            # Limit generation length and memory; preserve speaker and exact recording offset.
            while start < end:
                stop = min(start + 25, end)
                chunk = audio[int(start * 16000):int(stop * 16000)]
                if len(chunk) >= 1600:
                    try:
                        with torch.inference_mode():
                            result = engine.transcribe(audio=(chunk, 16000), language=None)
                    except torch.cuda.OutOfMemoryError as error:
                        error.__traceback__ = None
                        del engine
                        release_asr()
                        raise out_of_memory() from None
                    text = "".join(r.text for r in result).strip()
                    if text:
                        segments.append({"start": start, "end": stop, "speaker": speaker, "text": text})
                start = stop
    return {"segments": segments}


@app.get("/health")
def health():
    engine, missing = diarization_status()
    return {"serviceId": "meetily-chinese-meeting", "desktopManaged": os.environ.get("MEETILY_DESKTOP_MANAGED") == "1", "status": "ok", "models": available_models(), "diarization": not missing, "diarizationEngine": engine, "diarizationMissing": missing, "runtime": dict(_runtime), "activeStreamingRequests": active_streaming_requests, "capabilities": {"streamingTranscription": True}}


@app.middleware("http")
async def desktop_requests_only(request, call_next):
    if request.headers.get("origin") is not None:
        return JSONResponse(status_code=403, content={"detail": "本机服务仅接受桌面程序或本机 API 调用"})
    return await call_next(request)


@app.post("/v1/unload")
def unload_model():
    if not LOCK.acquire(blocking=False):
        raise HTTPException(409, "正在转写或区分说话人，请等待任务结束后释放显存")
    try:
        release_all_models()
        return {"released": True}
    finally:
        LOCK.release()


@app.get("/v1/models")
def models():
    return {"object": "list", "data": [{"id": name, "object": "model"} for name in available_models()]}


@app.post("/v1/audio/transcriptions")
async def audio_transcriptions(file: UploadFile = File(...), model: str = Form(...), language: str | None = Form(None), response_format: str = Form("json")):
    if response_format != "json":
        raise HTTPException(400, "仅支持 JSON 响应")
    return await run_in_threadpool(transcribe, await read_upload(file), model, language)


@app.post("/v1/diarize")
async def speaker_diarization(file: UploadFile = File(...), num_speakers: int | None = Form(None), model: str | None = Form(None)):
    if num_speakers is not None and not 1 <= num_speakers <= 50:
        raise HTTPException(400, "说话人数须为 1 至 50")
    return await run_in_threadpool(diarize, await read_upload(file), num_speakers, model)


@app.post("/v1/audio/transcriptions/stream")
async def audio_transcriptions_stream(file: UploadFile = File(...), model: str = Form(...), language: str | None = Form(None)):
    import asr_streaming
    try:
        if model not in MODELS or model not in available_models():
            raise HTTPException(400, "模型尚未下载")
        if language not in (None, "", "auto") and language not in LANGUAGES and language not in LANGUAGES.values():
            raise HTTPException(400, "不支持的转写语言")
        data = await file.read(asr_streaming.MAX_BYTES + 1)
        if len(data) > asr_streaming.MAX_BYTES:
            raise HTTPException(413, "流式音频文件超过大小限制")
    finally:
        await file.close()
    audio = await run_in_threadpool(decode_wav, data)
    if len(audio) > 16000 * asr_streaming.MAX_SECONDS:
        raise HTTPException(413, "流式快照最多支持 30 秒")
    lang = None if not language or language == "auto" else LANGUAGES.get(language, language)
    job = asr_streaming.StreamJob(sys.modules[__name__], audio, model, lang)
    return StreamingResponse(job.iterate(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def warmup_asr(model):
    if model not in MODELS or model not in available_models():
        raise HTTPException(400, "模型尚未下载")
    with LOCK:
        load_asr(model)
        return {"loadedModel": _asr_id, "runtime": dict(_runtime)}


@app.post("/v1/warmup")
async def warmup_model(model: str = Form(...)):
    return await run_in_threadpool(warmup_asr, model)
