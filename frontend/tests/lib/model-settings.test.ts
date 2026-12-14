import { expect, test } from 'bun:test';
import { commitSettings, isLoopbackEndpoint, summaryLocation, switchTranscriptionMode, transcriptionLocation } from '../../src/lib/model-settings';
import { DEFAULT_MEETING_API_CONFIG, TRANSCRIPTION_PRESETS } from '../../src/lib/meeting-api';

test('native GPU output mode survives switching legacy connection drafts', () => {
  const current = { ...DEFAULT_MEETING_API_CONFIG, qwenOutputMode: 'streaming' as const };
  const next = switchTranscriptionMode(current, 'online', {}, { ...DEFAULT_MEETING_API_CONFIG, ...TRANSCRIPTION_PRESETS.qwen, mode: 'online' });
  expect(next.qwenOutputMode).toBe('streaming');
  expect(next.outputMode).toBe('segmented');
});

test('independent Filetrans config survives both mode switches over fallback and stale drafts', () => {
  const filetrans = { endpoint: 'https://dashscope.aliyuncs.com/api/v1', apiKey: 'fixture', cloudConsent: false };
  const local = { ...DEFAULT_MEETING_API_CONFIG, filetrans };
  const fallback = { ...DEFAULT_MEETING_API_CONFIG, ...TRANSCRIPTION_PRESETS.bailian, mode: 'online' as const };
  const online = switchTranscriptionMode(local, 'online', {}, fallback);
  expect(online.filetrans).toEqual(filetrans);
  const staleLocal = { ...DEFAULT_MEETING_API_CONFIG, filetrans: { ...filetrans, apiKey: 'stale', cloudConsent: true } };
  const returned = switchTranscriptionMode(online, 'local', { local: staleLocal }, DEFAULT_MEETING_API_CONFIG);
  expect(returned.filetrans).toEqual(filetrans);
  const onlineDraft = switchTranscriptionMode(returned, 'online', { online: { ...fallback, filetrans: staleLocal.filetrans } }, fallback);
  expect(onlineDraft.filetrans).toEqual(filetrans);
});

test('location follows the actual endpoint, including local custom APIs and legacy remote ASR', () => {
  for (const endpoint of ['http://127.0.0.1:8765/v1', 'https://LOCALHOST:9000/v1', 'http://[::1]:9000']) expect(isLoopbackEndpoint(endpoint)).toBe(true);
  for (const endpoint of ['https://localhost.example.com', 'http://127.0.0.1.evil.com', 'file:///tmp', 'invalid']) expect(isLoopbackEndpoint(endpoint)).toBe(false);
  expect(summaryLocation({ provider: 'custom-openai', customOpenAIEndpoint: 'http://localhost:8000/v1' })).toBe('本机');
  expect(summaryLocation({ provider: 'custom-openai' })).toBe('未配置');
  expect(summaryLocation({ provider: 'ollama', ollamaEndpoint: 'http://192.168.1.2:11434' })).toBe('远程');
  expect(transcriptionLocation('openai', null)).toBe('远程');
  expect(transcriptionLocation('meeting-api', null)).toBe('读取中');
});
test('mode round trips preserve endpoints, model, credentials and shared speaker choices', () => {
  const local = { ...DEFAULT_MEETING_API_CONFIG, model: 'my-local', endpoint: 'http://localhost:9000/v1', apiKey: 'local-test-key', autoDiarize: true };
  const online = { ...DEFAULT_MEETING_API_CONFIG, ...TRANSCRIPTION_PRESETS.qwen, mode: 'online' as const, apiKey: 'remote-test-key', cloudConsent: true };
  const selected = switchTranscriptionMode(local, 'online', { online }, online);
  expect(selected.endpoint).toBe(online.endpoint); expect(selected.apiKey).toBe('remote-test-key'); expect(selected.autoDiarize).toBe(true);
  const returned = switchTranscriptionMode({ ...selected, numSpeakers: 3 }, 'local', { local }, DEFAULT_MEETING_API_CONFIG);
  expect(returned.endpoint).toBe(local.endpoint); expect(returned.model).toBe('my-local'); expect(returned.apiKey).toBe('local-test-key'); expect(returned.numSpeakers).toBe(3);
});
test('active settings change only after persistence succeeds; rejected saves do not commit', async () => {
  const sequence: string[] = []; let active = 'old';
  await expect(commitSettings('new', async () => { sequence.push('save'); throw new Error('disk'); }, value => { active = value; })).rejects.toThrow('disk');
  expect(active).toBe('old');
  await commitSettings('new', async () => { sequence.push('save'); }, value => { sequence.push('commit'); active = value; });
  expect(sequence).toEqual(['save', 'save', 'commit']); expect(active).toBe('new');
});
