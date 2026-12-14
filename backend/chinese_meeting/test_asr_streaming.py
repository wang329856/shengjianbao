"""Offline streaming contracts; no checkpoint or GPU is loaded."""
import asyncio
import io
import json
import sys
import threading
import time
from types import SimpleNamespace

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient
import service
from asr_streaming import StreamJob, TokenStreamer, visible_text


def test_visible_metadata_and_token_chunks():
    events = []
    tokenizer = SimpleNamespace(decode=lambda tokens, **kw: ''.join(chr(n) for n in tokens))
    streamer = TokenStreamer(tokenizer, events.append, None)
    streamer.put(np.array([[99]]))
    for char in 'language Chinese<asr_text>今天开会。':
        streamer.put(np.array([ord(char)]))
    assert events[0]['text'] == '今'
    assert events[-1] == {'text': '今天开会。', 'done': False}
    assert visible_text('中文<|im_end|>', 'Chinese') == '中文'


def fake_engine(monkeypatch, fail=False, wait=False):
    monkeypatch.setitem(sys.modules, 'transformers', SimpleNamespace(StoppingCriteria=object, StoppingCriteriaList=list))
    monkeypatch.setitem(sys.modules, 'qwen_asr.inference.utils', SimpleNamespace(parse_asr_output=lambda raw, **kw: ('Chinese', raw)))
    class Inputs(dict):
        def to(self, value):
            return self
    class Processor:
        tokenizer = SimpleNamespace(decode=lambda tokens, **kw: ''.join(chr(n) for n in tokens))
        def __call__(self, **kw):
            return Inputs(input_ids=np.array([[1]]))
        def batch_decode(self, ids, **kw):
            return ['今天']
    class Model:
        device, dtype = 'cpu', 'float32'
        def generate(self, streamer, stopping_criteria, **kw):
            if fail:
                raise RuntimeError('PRIVATE MODEL PATH AUDIO SECRET')
            streamer.put(np.array([[1]]))
            for char in '今天':
                streamer.put(np.array([ord(char)]))
                time.sleep(.025)
            while wait and not stopping_criteria[0](None, None):
                time.sleep(.01)
            return np.array([[1, 2]])
    engine = SimpleNamespace(processor=Processor(), model=Model(), max_new_tokens=10,
        _build_text_prompt=lambda **kw: 'prompt')
    monkeypatch.setattr(service, 'load_asr', lambda model: engine)


def test_stream_success_and_lock(monkeypatch):
    fake_engine(monkeypatch)
    job = StreamJob(service, [], 'fake', 'Chinese')
    async def collect():
        return [json.loads(item[6:]) async for item in job.iterate()]
    events = asyncio.run(collect())
    assert events[0] == {'text': '今', 'done': False}
    assert events[-1] == {'text': '今天', 'done': True}
    assert service.LOCK.acquire(blocking=False)
    service.LOCK.release()
    assert not job.thread.is_alive()
    assert service.active_streaming_requests == 0


def test_stream_error_is_generic(monkeypatch):
    fake_engine(monkeypatch, fail=True)
    job = StreamJob(service, [], 'fake', 'Chinese')
    async def collect():
        return [item async for item in job.iterate()]
    events = asyncio.run(collect())
    assert 'PRIVATE' not in ''.join(events)
    assert json.loads(events[-1][6:])['done'] is True
    assert service.LOCK.acquire(blocking=False)
    service.LOCK.release()


def test_disconnect_stops_worker_and_releases_lock(monkeypatch):
    fake_engine(monkeypatch, wait=True)
    job = StreamJob(service, [], 'fake', 'Chinese')
    async def cancel():
        iterator = job.iterate()
        await anext(iterator)
        await iterator.aclose()
    asyncio.run(cancel())
    assert job.finished.is_set()
    assert not job.thread.is_alive()
    assert service.active_streaming_requests == 0
    assert service.LOCK.acquire(blocking=False)
    service.LOCK.release()


def test_bounded_latest_updates():
    job = StreamJob(service, [], 'fake', None)
    for n in range(1000):
        job.publish({'text': str(n), 'done': False})
    assert job.events.qsize() == 1
    assert job.events.get_nowait()['text'] == '999'


def test_invalid_requests(monkeypatch, tmp_path):
    (tmp_path / 'config.json').write_text('{}')
    monkeypatch.setattr(service, 'MODELS', {'fake': tmp_path})
    client = TestClient(service.app)
    def request(model='fake', language='zh', seconds=.2, audio=None):
        out = io.BytesIO()
        sf.write(out, np.zeros(int(16000 * seconds)), 16000, format='WAV')
        return client.post('/v1/audio/transcriptions/stream', data={'model': model, 'language': language},
            files={'file': ('test.wav', audio if audio is not None else out.getvalue(), 'audio/wav')})
    assert request(model='missing').status_code == 400
    assert request(language='invalid').status_code == 400
    assert request(audio=b'broken').status_code == 400
    assert request(seconds=31).status_code == 413
    assert request(audio=b'x' * 4_000_001).status_code == 413

def test_cancellation_while_waiting_for_model_lock():
    job = StreamJob(service, [], 'fake', None)
    service.LOCK.acquire()
    async def cancel():
        async def consume():
            return [item async for item in job.iterate()]
        task = asyncio.create_task(consume())
        await asyncio.sleep(.03)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    try:
        asyncio.run(cancel())
        assert not job.thread.is_alive()
        assert service.active_streaming_requests == 0
        assert job.finished.is_set()
    finally:
        service.LOCK.release()


def test_endpoint_sse(monkeypatch, tmp_path):
    fake_engine(monkeypatch)
    (tmp_path / 'config.json').write_text('{}')
    monkeypatch.setattr(service, 'MODELS', {'fake': tmp_path})
    out = io.BytesIO()
    sf.write(out, np.zeros(3200), 16000, format='WAV')
    result = TestClient(service.app).post('/v1/audio/transcriptions/stream',
        data={'model': 'fake', 'language': 'zh'}, files={'file': ('audio.wav', out.getvalue(), 'audio/wav')})
    assert result.status_code == 200
    assert result.headers['content-type'].startswith('text/event-stream')
    events = [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith('data: ')]
    assert events[-1] == {'text': '今天', 'done': True}
    assert any(event['done'] is False for event in events)

def test_warmup_valid_invalid_and_lock(monkeypatch, tmp_path):
    (tmp_path / 'config.json').write_text('{}')
    monkeypatch.setattr(service, 'MODELS', {'fake': tmp_path})
    calls = []
    def load(model):
        assert service.LOCK.locked()
        calls.append(model)
        monkeypatch.setattr(service, '_asr_id', model)
        return object()
    monkeypatch.setattr(service, 'load_asr', load)
    client = TestClient(service.app)
    assert client.post('/v1/warmup', data={'model': 'missing'}).status_code == 400
    result = client.post('/v1/warmup', data={'model': 'fake'})
    assert result.status_code == 200
    assert result.json()['loadedModel'] == 'fake'
    assert calls == ['fake']
    assert not service.LOCK.locked()


def test_warmup_waits_for_inference_lock(monkeypatch, tmp_path):
    (tmp_path / 'config.json').write_text('{}')
    monkeypatch.setattr(service, 'MODELS', {'fake': tmp_path})
    loaded = threading.Event()
    monkeypatch.setattr(service, 'load_asr', lambda model: loaded.set())
    service.LOCK.acquire()
    thread = threading.Thread(target=service.warmup_asr, args=('fake',))
    thread.start()
    try:
        assert not loaded.wait(.05)
    finally:
        service.LOCK.release()
        thread.join(timeout=3)
    assert loaded.is_set()
    assert not thread.is_alive()

def test_repeated_warmup_reuses_loaded_checkpoint(monkeypatch, tmp_path):
    (tmp_path / 'config.json').write_text('{}')
    monkeypatch.setattr(service, 'MODELS', {'fake': tmp_path})
    checkpoint = object()
    monkeypatch.setattr(service, '_asr', checkpoint)
    monkeypatch.setattr(service, '_asr_id', 'fake')
    assert service.warmup_asr('fake')['loadedModel'] == 'fake'
    assert service.warmup_asr('fake')['loadedModel'] == 'fake'
    assert service._asr is checkpoint
