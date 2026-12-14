"""Contract tests use fake inference; no model download, audio upload or GPU required."""
import io
import sys
from contextlib import nullcontext
from types import SimpleNamespace
import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient
import service

client = TestClient(service.app)

def wav(rate=16000, seconds=0.2):
    out = io.BytesIO()
    sf.write(out, np.zeros(int(rate * seconds), dtype=np.float32), rate, format="WAV", subtype="PCM_16")
    return out.getvalue()

def test_health_and_only_installed_models_are_advertised(monkeypatch, tmp_path):
    monkeypatch.setattr(service, "MODELS", {"small": tmp_path / "small", "large": tmp_path / "large"})
    assert client.get('/v1/models').json()['data'] == []
    (tmp_path / 'small').mkdir()
    (tmp_path / 'small' / 'config.json').write_text('{}')
    assert client.get('/v1/models').json()['data'] == [{'id': 'small', 'object': 'model'}]
    assert client.get('/health').json()['status'] == 'ok'

def test_openai_multipart_transcription_and_language(monkeypatch):
    seen = {}
    class Engine:
        def transcribe(self, *, audio, language):
            seen['rate'] = audio[1]
            seen['language'] = language
            return [SimpleNamespace(text='今天讨论项目进度。')]
    monkeypatch.setattr(service, 'load_asr', lambda model: Engine())
    result = client.post('/v1/audio/transcriptions', data={'model': 'Qwen/Qwen3-ASR-0.6B', 'language': 'zh'}, files={'file': ('会议.wav', wav(), 'audio/wav')})
    assert result.status_code == 200
    assert result.json()['text'] == '今天讨论项目进度。'
    assert seen == {'rate': 16000, 'language': 'Chinese'}

@pytest.mark.parametrize('data', [b'not wav', wav(rate=8000), wav(seconds=0.01)])
def test_invalid_audio_rejected_before_inference(data):
    result = client.post('/v1/audio/transcriptions', data={'model': 'not-installed'}, files={'file': ('audio.wav', data)})
    assert result.status_code == 400

def test_unknown_models_never_trigger_download():
    with pytest.raises(service.HTTPException) as error:
        service.load_asr('user/arbitrary-remote-model')
    assert error.value.status_code == 400

def test_upload_limit(monkeypatch):
    monkeypatch.setattr(service, 'MAX_BYTES', 16)
    result = client.post('/v1/audio/transcriptions', data={'model':'test'}, files={'file': ('audio.wav', wav())})
    assert result.status_code == 413

def test_speaker_count_validation_before_inference():
    result = client.post('/v1/diarize', data={'num_speakers': '0'}, files={'file': ('audio.wav', wav())})
    assert result.status_code == 400

def test_stable_speaker_ids_and_adjacent_turn_merge():
    assert service.merge_turns([(2,3,'B'),(0,1,'A'),(1.1,2,'A'),(3,4,'A'),(5,5.01,'C')],6) == [
        (0,2,'说话人 1'),(2,3,'说话人 2'),(3,4,'说话人 1')]

def test_diarization_endpoint_preserves_contract(monkeypatch):
    monkeypatch.setattr(service, 'diarize', lambda data, n, model: {'segments': [{'start':0,'end':1,'speaker':'说话人 1','text':'已确认。'}]})
    result=client.post('/v1/diarize',data={'num_speakers':'2'},files={'file':('audio.wav',wav())})
    assert result.json()['segments'][0]['speaker']=='说话人 1'

def test_diarization_uses_installed_large_model_without_small_model(monkeypatch):
    monkeypatch.setattr(service, 'available_models', lambda: ['Qwen/Qwen3-ASR-1.7B'])
    monkeypatch.delenv('MEETILY_DIARIZATION_ASR', raising=False)
    assert service.choose_diarization_model() == 'Qwen/Qwen3-ASR-1.7B'
    assert service.choose_diarization_model('Qwen/Qwen3-ASR-1.7B') == 'Qwen/Qwen3-ASR-1.7B'
    with pytest.raises(service.HTTPException):
        service.choose_diarization_model('Qwen/Qwen3-ASR-0.6B')

def test_diarization_forwards_selected_model(monkeypatch):
    seen = {}
    def infer(data, n, model):
        seen['model'] = model
        return {'segments': []}
    monkeypatch.setattr(service, 'diarize', infer)
    result = client.post('/v1/diarize', data={'model': 'Qwen/Qwen3-ASR-1.7B'}, files={'file': ('audio.wav', wav())})
    assert result.status_code == 200
    assert seen['model'] == 'Qwen/Qwen3-ASR-1.7B'


def test_unload_refuses_active_inference_and_releases_when_idle(monkeypatch):
    calls = []
    monkeypatch.setattr(service, 'release_asr', lambda: calls.append('released'))
    with service.LOCK:
        assert client.post('/v1/unload').status_code == 409
    assert calls == []
    assert client.post('/v1/unload').json() == {'released': True}
    assert calls == ['released']


def test_browser_requests_cannot_unload_or_trigger_inference():
    assert client.post('/v1/unload', headers={'Origin': 'https://example.com'}).status_code == 403


def test_bf16_profile_uses_single_batch_sdpa_and_low_cpu_loading(monkeypatch, tmp_path):
    seen = {}
    torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: True, is_bf16_supported=lambda: True, empty_cache=lambda: None),
        bfloat16='bf16', float32='fp32', set_num_threads=lambda n: seen.update(threads=n),
    )
    def load(path, **kwargs):
        seen.update(kwargs)
        return SimpleNamespace(model=SimpleNamespace(dtype='torch.bfloat16'))
    monkeypatch.setitem(sys.modules, 'torch', torch)
    monkeypatch.setitem(sys.modules, 'qwen_asr', SimpleNamespace(Qwen3ASRModel=SimpleNamespace(from_pretrained=load)))
    monkeypatch.setattr(service, 'MODELS', {'large': tmp_path})
    monkeypatch.setattr(service, 'available_models', lambda: ['large'])
    monkeypatch.setattr(service, '_asr', None)
    monkeypatch.setattr(service, '_asr_id', None)
    monkeypatch.setattr(service, '_runtime', {})
    monkeypatch.setenv('MEETILY_DEVICE', 'cuda:0')
    monkeypatch.setenv('MEETILY_PRECISION', 'bf16')
    monkeypatch.setenv('MEETILY_CPU_THREADS', '4')
    monkeypatch.setenv('MEETILY_ATTENTION', 'sdpa')
    service.load_asr('large')
    assert seen['dtype'] == 'bf16'
    assert seen['max_inference_batch_size'] == 1
    assert seen['low_cpu_mem_usage'] is True
    assert seen['attn_implementation'] == 'sdpa'
    assert service._runtime['precision'] == 'bfloat16'
    torch.cuda.is_bf16_supported = lambda: False
    monkeypatch.setattr(service, '_asr_id', None)
    with pytest.raises(service.HTTPException, match='BF16'):
        service.load_asr('large')


def test_speaker_gpu_phase_releases_asr_then_offloads_before_reload(monkeypatch, tmp_path):
    calls = []
    (tmp_path / 'config.yaml').write_text('test')
    monkeypatch.setattr(service, 'DIARIZATION', tmp_path)
    monkeypatch.setattr(service, 'diarization_status', lambda: ('pyannote', []))
    monkeypatch.setattr(service, '_diarizer', None)
    monkeypatch.setattr(service, 'choose_diarization_model', lambda _: 'large')
    monkeypatch.setattr(service, 'release_asr', lambda: calls.append('asr-unloaded'))
    annotation = SimpleNamespace(itertracks=lambda **_: [(SimpleNamespace(start=0, end=0.2), None, 'A')])
    class Pipeline:
        @staticmethod
        def from_pretrained(_):
            return Pipeline()
        def to(self, device):
            calls.append(f'speaker-{device}')
        def __call__(self, *args, **kwargs):
            calls.append('diarize')
            return SimpleNamespace(exclusive_speaker_diarization=annotation)
    torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: True, empty_cache=lambda: None),
        device=lambda d: d, inference_mode=nullcontext,
        from_numpy=lambda _: SimpleNamespace(unsqueeze=lambda _: 'waveform'),
    )
    monkeypatch.setitem(sys.modules, 'torch', torch)
    monkeypatch.setitem(sys.modules, 'pyannote.audio', SimpleNamespace(Pipeline=Pipeline))
    monkeypatch.setenv('MEETILY_DEVICE', 'cuda:0')
    def load(_):
        calls.append('asr-loaded')
        return SimpleNamespace(transcribe=lambda **_: [SimpleNamespace(text='测试。')])
    monkeypatch.setattr(service, 'load_asr', load)
    result = service.diarize(wav(), None)
    assert result['segments'][0]['text'] == '测试。'
    assert calls.index('asr-unloaded') < calls.index('speaker-cuda:0')
    assert calls.index('speaker-cpu') < calls.index('asr-loaded')


def test_partial_speaker_gpu_move_oom_is_discarded_then_retry_works(monkeypatch, tmp_path):
    (tmp_path / 'config.yaml').write_text('test')
    monkeypatch.setattr(service, 'DIARIZATION', tmp_path)
    monkeypatch.setattr(service, 'diarization_status', lambda: ('pyannote', []))
    monkeypatch.setattr(service, '_diarizer', None)
    monkeypatch.setattr(service, '_asr', None)
    monkeypatch.setattr(service, '_asr_id', None)
    monkeypatch.setattr(service, '_runtime', {})
    monkeypatch.setattr(service, 'choose_diarization_model', lambda _: 'large')
    monkeypatch.setenv('MEETILY_DEVICE', 'cuda:0')
    attempts = []
    class OOM(RuntimeError): pass
    annotation = SimpleNamespace(itertracks=lambda **_: [(SimpleNamespace(start=0, end=0.2), None, 'A')])
    class Pipeline:
        @staticmethod
        def from_pretrained(_):
            attempts.append('created')
            return Pipeline()
        def to(self, device):
            if device == 'cuda:0' and len(attempts) == 1:
                self.partial_gpu_state = object()
                raise OOM('partial migration')
        def __call__(self, *args, **kwargs):
            return SimpleNamespace(exclusive_speaker_diarization=annotation)
    torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: True, empty_cache=lambda: None, OutOfMemoryError=OOM),
        device=lambda d: d, inference_mode=nullcontext,
        from_numpy=lambda _: SimpleNamespace(unsqueeze=lambda _: 'waveform'),
    )
    monkeypatch.setitem(sys.modules, 'torch', torch)
    monkeypatch.setitem(sys.modules, 'pyannote.audio', SimpleNamespace(Pipeline=Pipeline))
    monkeypatch.setattr(service, 'load_asr', lambda _: SimpleNamespace(transcribe=lambda **_: [SimpleNamespace(text='恢复成功。')]))
    with pytest.raises(service.HTTPException) as error:
        service.diarize(wav(), None)
    assert error.value.status_code == 503
    assert service._diarizer is None
    assert client.post('/v1/unload').json()['released'] is True
    assert service.diarize(wav(), None)['segments'][0]['text'] == '恢复成功。'
    assert len(attempts) == 2


def test_campplus_health_requires_all_components_and_asr(monkeypatch, tmp_path):
    import campplus
    monkeypatch.setenv('MEETILY_DIARIZATION_ENGINE', 'campplus')
    monkeypatch.setattr(service, 'CAMPPLUS_ROOT', tmp_path)
    monkeypatch.setattr(service, 'available_models', lambda: ['large'])
    incomplete = client.get('/health').json()
    assert incomplete['diarizationEngine'] == 'campplus'
    assert incomplete['diarization'] is False
    for folder, names in campplus.REQUIRED_FILES.items():
        (tmp_path / folder).mkdir()
        for name in names:
            (tmp_path / folder / name).write_text('local checkpoint')
    monkeypatch.setattr(campplus.importlib.metadata, 'version', lambda name: '1.0')
    assert client.get('/health').json()['diarization'] is True
    (tmp_path / 'campplus-vad/model.pb').unlink()
    assert client.get('/health').json()['diarization'] is False
    assert 'campplus-vad/model.pb' in client.get('/health').json()['diarizationMissing']


def test_campplus_gpu_phase_and_unload_cover_all_components(monkeypatch):
    calls = []
    import campplus
    class Speaker:
        def __init__(self, root):
            calls.append('created')
        def to(self, device):
            calls.append(f'speaker-{device}')
        def __call__(self, audio, count):
            calls.append(f'count-{count}')
            return [[0, .2, 17]]
    monkeypatch.setattr(campplus, 'CampPlusDiarizer', Speaker)
    monkeypatch.setattr(service, 'diarization_status', lambda: ('campplus', []))
    monkeypatch.setattr(service, '_diarizer', None)
    monkeypatch.setattr(service, 'choose_diarization_model', lambda _: 'large')
    monkeypatch.setattr(service, 'release_asr', lambda: calls.append('asr-unloaded'))
    monkeypatch.setenv('MEETILY_DEVICE', 'cuda:0')
    torch = SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: True, empty_cache=lambda: None), device=lambda d: d, inference_mode=nullcontext)
    monkeypatch.setitem(sys.modules, 'torch', torch)
    def load(_):
        calls.append('asr-loaded')
        return SimpleNamespace(transcribe=lambda **_: [SimpleNamespace(text='中文。')])
    monkeypatch.setattr(service, 'load_asr', load)
    assert service.diarize(wav(), 2)['segments'] == [{'start':0., 'end':.2, 'speaker':'说话人 1', 'text':'中文。'}]
    assert calls.index('asr-unloaded') < calls.index('created')
    assert calls.index('speaker-cpu') < calls.index('asr-loaded')
    assert 'count-2' in calls
    client.post('/v1/unload')
    assert service._diarizer is None


def test_campplus_silence_and_short_audio_do_not_retain_oracle_count():
    from campplus import CampPlusDiarizer
    diarizer = CampPlusDiarizer.__new__(CampPlusDiarizer)
    diarizer.pipeline = SimpleNamespace(config={'oracle_num': 2}, preprocess=lambda _: [])
    assert diarizer(np.zeros(16000), None) == []
    assert 'oracle_num' not in diarizer.pipeline.config
    diarizer.pipeline.preprocess = lambda _: [[0, 4, np.zeros(64000)]]
    with pytest.raises(ValueError, match='5 秒'):
        diarizer(np.zeros(64000), 2)
