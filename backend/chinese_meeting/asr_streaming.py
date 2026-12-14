"""Bounded cumulative token streaming for the local Transformers ASR backend."""
import asyncio
import json
import queue
import re
import threading
import time

import anyio

ERROR = "本地流式转写失败，请重试或使用停顿分段模式"
MAX_SECONDS = 30
MAX_BYTES = 4_000_000
GENERATION_TIMEOUT = 90


def visible_text(raw, language=None):
    if "<asr_text>" in raw:
        raw = raw.split("<asr_text>", 1)[1]
    elif not language and ("language".startswith(raw.strip().lower()) or raw.lstrip().lower().startswith("language")):
        return ""
    # Never display partial control tokens or incomplete UTF-8 byte fallback.
    raw = re.sub(r"<[^>]*>", "", raw)
    raw = raw.split("<", 1)[0]
    return raw.rstrip("\ufffd").strip()


class TokenStreamer:
    """Decode actual generated token IDs, replacing the one pending preview."""
    def __init__(self, tokenizer, publish, language):
        self.tokenizer, self.publish, self.language = tokenizer, publish, language
        self.tokens = []
        self.prompt = True
        self.raw = ""
        self.previous = ""

    def put(self, value):
        if self.prompt:
            self.prompt = False
            return
        tokens = value.tolist()
        if tokens and isinstance(tokens[0], list):
            tokens = tokens[0]
        self.tokens.extend(tokens)
        self.raw = self.tokenizer.decode(self.tokens, skip_special_tokens=True, clean_up_tokenization_spaces=False)
        text = visible_text(self.raw, self.language)
        if text and text != self.previous:
            self.previous = text
            self.publish({"text": text, "done": False})

    def end(self):
        pass


class StreamJob:
    def __init__(self, service, audio, model, language):
        self.service, self.audio, self.model, self.language = service, audio, model, language
        self.stop = threading.Event()
        self.finished = threading.Event()
        self.events = queue.Queue(maxsize=1)
        self.thread = threading.Thread(target=self.run, name="qwen-stream", daemon=True)

    def publish(self, event):
        try:
            self.events.get_nowait()
        except queue.Empty:
            pass
        self.events.put_nowait(event)

    def run(self):
        service = self.service
        with service.STREAM_STATE_LOCK:
            service.active_streaming_requests += 1
        acquired = False
        engine = None
        inputs = output = sequences = None
        try:
            deadline = time.monotonic() + GENERATION_TIMEOUT
            while not self.stop.is_set():
                if service.LOCK.acquire(timeout=.1):
                    acquired = True
                    break
                if time.monotonic() >= deadline:
                    raise TimeoutError()
            if not acquired or self.stop.is_set():
                return
            engine = service.load_asr(self.model)
            from transformers import StoppingCriteria, StoppingCriteriaList
            from qwen_asr.inference.utils import parse_asr_output
            job = self
            class Cancelled(StoppingCriteria):
                def __call__(self, input_ids, scores, **kwargs):
                    return job.stop.is_set() or time.monotonic() >= deadline
            torch = service.sys.modules.get("torch")
            if torch is not None and torch.cuda.is_available():
                torch.cuda.reset_peak_memory_stats()
            with service.inference_context():
                prompt = engine._build_text_prompt(context="", force_language=self.language)
                inputs = engine.processor(text=[prompt], audio=[self.audio], return_tensors="pt", padding=True)
                inputs = inputs.to(engine.model.device).to(engine.model.dtype)
                streamer = TokenStreamer(engine.processor.tokenizer, self.publish, self.language)
                output = engine.model.generate(**inputs, max_new_tokens=engine.max_new_tokens,
                    streamer=streamer, stopping_criteria=StoppingCriteriaList([Cancelled()]))
                if self.stop.is_set():
                    return
                if time.monotonic() >= deadline:
                    raise TimeoutError()
                sequences = output.sequences if hasattr(output, "sequences") else output
                raw = engine.processor.batch_decode(sequences[:, inputs["input_ids"].shape[1]:],
                    skip_special_tokens=True, clean_up_tokenization_spaces=False)[0]
                text = parse_asr_output(raw, user_language=self.language)[1]
                self.publish({"text": visible_text(text, self.language), "done": True})
        except Exception as error:
            torch = service.sys.modules.get("torch")
            oom = torch is not None and isinstance(error, torch.cuda.OutOfMemoryError)
            error.__traceback__ = None
            if oom and acquired:
                inputs = output = sequences = None
                engine = None
                service.release_asr()
            if not self.stop.is_set():
                self.publish({"error": ERROR, "done": True})
        finally:
            try:
                if acquired:
                    torch = service.sys.modules.get("torch")
                    if torch is not None and torch.cuda.is_available():
                        service._runtime.update(gpuAllocatedMiB=round(torch.cuda.memory_allocated()/2**20, 1),
                            gpuReservedMiB=round(torch.cuda.memory_reserved()/2**20, 1),
                            gpuPeakMiB=round(torch.cuda.max_memory_allocated()/2**20, 1))
            finally:
                if acquired:
                    service.LOCK.release()
                with service.STREAM_STATE_LOCK:
                    service.active_streaming_requests -= 1
                self.finished.set()

    async def iterate(self):
        self.thread.start()
        try:
            while True:
                try:
                    event = self.events.get_nowait()
                except queue.Empty:
                    if self.finished.is_set():
                        break
                    await asyncio.sleep(.01)
                    continue
                yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
                if event.get("done"):
                    break
        finally:
            self.stop.set()
            # Starlette cancels the response task on disconnect. Shield cleanup;
            # the worker alone releases the model lock after generation returns.
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(lambda: self.thread.join(timeout=5))
