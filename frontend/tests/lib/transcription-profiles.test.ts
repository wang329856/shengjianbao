import { describe, expect, test } from 'bun:test';
import { DEFAULT_MEETING_API_CONFIG, TRANSCRIPTION_PRESETS } from '../../src/lib/meeting-api';
import {
  formatActiveTranscriptionLabel,
  getLocalHardwareGuidance,
  getWhisperRecommendation,
} from '../../src/lib/model-recommendations';
import {
  buildOnlinePresetConfig,
  getActiveTranscriptionMode,
  getDefaultOnlineConfig,
  isOnlineConfigReady,
  pickBestAvailableLocalModel,
  resolveOnlinePreset,
} from '../../src/lib/transcription-profiles';

describe('Chinese meeting model recommendations', () => {
  test('recommends GPU 1.7B when NVIDIA CUDA is available and CPU 0.6B otherwise', () => {
    const gpuGuide = getLocalHardwareGuidance(true);
    expect(gpuGuide.recommendedModelId).toBe('qwen3-asr:1.7b-gpu');
    expect(gpuGuide.alternativeModelId).toBe('qwen3-asr:0.6b-gpu');

    const cpuGuide = getLocalHardwareGuidance(false);
    expect(cpuGuide.recommendedModelId).toBe('qwen3-asr:0.6b');
    expect(cpuGuide.alternativeModelId).toBe('qwen3-asr:1.7b');
  });

  test('provides clean Chinese labels for active transcription modes', () => {
    expect(formatActiveTranscriptionLabel('qwen', 'qwen3-asr:0.6b')).toBe('Qwen 0.6B 轻量');
    expect(formatActiveTranscriptionLabel('localWhisper', 'large-v3-turbo')).toBe('Whisper Turbo');
    expect(
      formatActiveTranscriptionLabel('meeting-api', TRANSCRIPTION_PRESETS.bailian.model, {
        ...DEFAULT_MEETING_API_CONFIG,
        ...TRANSCRIPTION_PRESETS.bailian,
        mode: 'online',
      })
    ).toBe('百炼实时转写');
  });

  test('provides Chinese capability and device load metadata for Whisper variants', () => {
    const turbo = getWhisperRecommendation('large-v3-turbo');
    expect(turbo.chineseCapability.level).toBe(4);
    expect(turbo.deviceLoad.level).toBe('medium');

    const tiny = getWhisperRecommendation('tiny-q5_1');
    expect(tiny.chineseCapability.level).toBe(2);
    expect(tiny.deviceLoad.level).toBe('low');
  });
});

describe('dual-mode transcription profiles', () => {
  test('distinguishes local vs online active modes accurately', () => {
    expect(getActiveTranscriptionMode({ provider: 'qwen', model: 'qwen3-asr:0.6b' })).toBe('local');
    expect(getActiveTranscriptionMode({ provider: 'localWhisper', model: 'large-v3-turbo' })).toBe(
      'local'
    );
    expect(
      getActiveTranscriptionMode(
        { provider: 'meeting-api', model: TRANSCRIPTION_PRESETS.bailian.model },
        getDefaultOnlineConfig()
      )
    ).toBe('online');
    expect(
      getActiveTranscriptionMode(
        { provider: 'meeting-api', model: 'Qwen/Qwen3-ASR-1.7B' },
        DEFAULT_MEETING_API_CONFIG
      )
    ).toBe('local');
  });

  test('validates online readiness strictly on key and cloud consent', () => {
    const incomplete = getDefaultOnlineConfig({ apiKey: '', cloudConsent: false });
    expect(isOnlineConfigReady(incomplete).ready).toBe(false);

    const noConsent = getDefaultOnlineConfig({ apiKey: 'sk-test', cloudConsent: false });
    expect(isOnlineConfigReady(noConsent).ready).toBe(false);

    const ready = getDefaultOnlineConfig({ apiKey: 'sk-test', cloudConsent: true });
    expect(isOnlineConfigReady(ready).ready).toBe(true);
  });

  test('preserves DashScope API key across Bailian presets and clears across vendors', () => {
    const bailianLive = getDefaultOnlineConfig({ apiKey: 'sk-bailian', cloudConsent: true });
    expect(resolveOnlinePreset(bailianLive)).toBe('bailian-streaming');

    const bailianSegmented = buildOnlinePresetConfig('bailian-segmented', bailianLive);
    expect(bailianSegmented.apiKey).toBe('sk-bailian');
    expect(bailianSegmented.protocol).toBe('qwen-chat');
    expect(bailianSegmented.cloudConsent).toBe(false);
    expect(resolveOnlinePreset(bailianSegmented)).toBe('bailian-segmented');

    const openai = buildOnlinePresetConfig('openai', bailianSegmented);
    expect(openai.apiKey).toBe('');
    expect(openai.protocol).toBe('openai-audio');
    expect(resolveOnlinePreset(openai)).toBe('openai');
  });

  test('picks saved local model first and otherwise prioritizes Chinese-strong local models', () => {
    const available = {
      qwen: ['qwen3-asr:0.6b', 'qwen3-asr:1.7b-gpu'],
      whisper: ['large-v3-turbo', 'small'],
      parakeet: ['parakeet-tdt-0.6b-v3-int8'],
    };

    expect(
      pickBestAvailableLocalModel(available, { provider: 'localWhisper', model: 'large-v3-turbo' })
    ).toEqual({ provider: 'localWhisper', model: 'large-v3-turbo' });

    // Stale preferred model falls back to highest Chinese priority available model
    expect(
      pickBestAvailableLocalModel(available, { provider: 'qwen', model: 'qwen3-asr:missing' })
    ).toEqual({ provider: 'qwen', model: 'qwen3-asr:1.7b-gpu' });

    expect(
      pickBestAvailableLocalModel({ qwen: [], whisper: ['medium-q5_0'], parakeet: ['p1'] })
    ).toEqual({ provider: 'localWhisper', model: 'medium-q5_0' });

    expect(pickBestAvailableLocalModel({ qwen: [], whisper: [], parakeet: [] })).toBeNull();
  });
});
