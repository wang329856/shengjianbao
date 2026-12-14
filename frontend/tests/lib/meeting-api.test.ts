import { describe, expect, test } from 'bun:test';
import { DEFAULT_MEETING_API_CONFIG, TRANSCRIPTION_PRESETS, transcriptWithSpeaker, supportsIncrementalOutput, type MeetingApiConfig } from '../../src/lib/meeting-api';

describe('Chinese meeting configuration and speaker export', () => {
  test('starts locally without cloud consent or credentials', () => {
    expect(DEFAULT_MEETING_API_CONFIG.mode).toBe('local');
    expect(DEFAULT_MEETING_API_CONFIG.cloudConsent).toBe(false);
    expect(DEFAULT_MEETING_API_CONFIG.apiKey).toBe('');
    expect(DEFAULT_MEETING_API_CONFIG.autoDiarize).toBe(false);
  });
  test('uses the different protocols required by Qwen and OpenAI audio', () => {
    expect(TRANSCRIPTION_PRESETS.qwen.protocol).toBe('qwen-chat');
    expect(TRANSCRIPTION_PRESETS.openai.protocol).toBe('openai-audio');
    expect(TRANSCRIPTION_PRESETS.localLarge.model).toBe('Qwen/Qwen3-ASR-1.7B');
  });
  test('preserves speaker labels in copied text and summary inputs', () => {
    expect(transcriptWithSpeaker({ text: '下周继续。', speaker: '说话人 2' })).toBe('说话人 2：下周继续。');
    expect(transcriptWithSpeaker({ text: '历史会议', speaker: null })).toBe('历史会议');
    expect(transcriptWithSpeaker({ text: '未标注' })).toBe('未标注');
  });
});


describe('incremental output capability', () => {
  test('defaults to segmented and keeps old configurations without outputMode valid', () => {
    expect(DEFAULT_MEETING_API_CONFIG.outputMode).toBe('segmented');
    const { outputMode: _, ...legacy } = DEFAULT_MEETING_API_CONFIG;
    const oldConfig: MeetingApiConfig = legacy;
    expect(oldConfig.outputMode ?? 'segmented').toBe('segmented');
    expect(supportsIncrementalOutput(oldConfig)).toBe(true);
  });
  test.each(['http://127.0.0.1:8765/v1', 'http://localhost:8765/v1', 'http://localhost:8765/v1/'])('accepts managed local endpoint %s for both Qwen models', endpoint => {
    for (const model of ['Qwen/Qwen3-ASR-1.7B', 'Qwen/Qwen3-ASR-0.6B']) expect(supportsIncrementalOutput({ ...DEFAULT_MEETING_API_CONFIG, endpoint, model })).toBe(true);
  });
  test.each([
    'https://127.0.0.1:8765/v1', 'http://127.0.0.1:8766/v1', 'http://127.0.0.1/v1',
    'http://localhost:8765', 'http://localhost:8765/v1/audio/transcriptions',
    'http://localhost:8765/v1?key=value', 'http://localhost:8765/v1#fragment',
    'http://user:password@localhost:8765/v1', 'http://user@localhost:8765/v1',
    'http://localhost.evil.example:8765/v1', 'http://192.168.1.2:8765/v1',
    'http://[::1]:8765/v1', 'not a URL', '',
  ])('rejects unsupported endpoint %s', endpoint => {
    expect(supportsIncrementalOutput({ ...DEFAULT_MEETING_API_CONFIG, endpoint })).toBe(false);
  });
  test('rejects online mode, chat audio protocol, and unsupported models', () => {
    expect(supportsIncrementalOutput({ ...DEFAULT_MEETING_API_CONFIG, mode: 'online' })).toBe(false);
    expect(supportsIncrementalOutput({ ...DEFAULT_MEETING_API_CONFIG, protocol: 'qwen-chat' })).toBe(false);
    for (const model of ['qwen3-asr-flash', 'gpt-4o-mini-transcribe', 'Qwen/Qwen3-ASR-1.7B-other', '']) expect(supportsIncrementalOutput({ ...DEFAULT_MEETING_API_CONFIG, model })).toBe(false);
  });
});

test('Bailian live preset enables streaming output with the exact WebSocket model', () => {
  expect(TRANSCRIPTION_PRESETS.bailian.model).toBe('qwen-audio-3.1-asr-flash-streaming');
  expect(TRANSCRIPTION_PRESETS.bailian.endpoint).toBe('wss://dashscope.aliyuncs.com/api-ws/v1/inference');
  expect(supportsIncrementalOutput({ ...DEFAULT_MEETING_API_CONFIG, ...TRANSCRIPTION_PRESETS.bailian, mode: 'online' })).toBe(true);
});
