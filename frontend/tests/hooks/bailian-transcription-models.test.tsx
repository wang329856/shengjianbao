import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DEFAULT_MEETING_API_CONFIG, TRANSCRIPTION_PRESETS, BAILIAN_FILETRANS_MODEL } from '../../src/lib/meeting-api';
const original = { ...await import('@tauri-apps/api/core') };
let config = { ...DEFAULT_MEETING_API_CONFIG, ...TRANSCRIPTION_PRESETS.bailian, mode: 'online' as const, filetrans: { endpoint: 'https://dashscope.aliyuncs.com/api/v1', apiKey: 'fixture', cloudConsent: true } };
let reads = 0;
mock.module('@tauri-apps/api/core', () => ({ ...original, invoke: async (command: string) => {
  if (command === 'get_meeting_api_config') { reads++; return config; }
  if (command === 'qwen_asr_list_models') {
    return [
      { name: 'qwen3-asr:1.7b-gpu', display_name: 'Qwen3-ASR 1.7B (GPU)', size_mb: 3400, status: { type: 'available' } },
      { name: 'qwen3-asr:0.6b', display_name: 'Qwen3-ASR 0.6B', size_mb: 980, status: { type: 'not_downloaded' } },
    ];
  }
  return [{ name: 'local-model', size_mb: 100, status: 'Available' }];
} }));
const { useTranscriptionModels } = await import('../../src/hooks/useTranscriptionModels');
let hook: ReturnType<typeof useTranscriptionModels>;
let renderer: ReactTestRenderer;
function View({ purpose, provider }: { purpose: 'import' | 'retranscription'; provider: string }) {
  hook = useTranscriptionModels({ provider, model: TRANSCRIPTION_PRESETS.bailian.model }, purpose); return null;
}
async function show(purpose: 'import' | 'retranscription', provider = 'meeting-api') {
  await act(async () => { renderer = create(<View purpose={purpose} provider={provider} />); });
  await act(async () => { await hook.fetchModels(); });
}
afterEach(() => { act(() => renderer?.unmount()); config = { ...config, filetrans: { ...config.filetrans, cloudConsent: true } }; });
afterAll(() => { mock.module('@tauri-apps/api/core', () => original); });
test('retranscription prefers Filetrans for active streaming and excludes live WebSocket model', async () => {
  await show('retranscription');
  expect(hook.availableModels.some(m => m.provider === 'meeting-api')).toBe(false);
  expect(hook.selectedModelKey).toBe(`bailian-filetrans:${BAILIAN_FILETRANS_MODEL}`);
  act(() => hook.setSelectedModelKey('whisper:local-model'));
  await act(async () => { await hook.fetchModels(); });
  expect(hook.selectedModelKey).toBe('whisper:local-model');
});
test('Filetrans remains available with a local live provider', async () => {
  await show('retranscription', 'localWhisper');
  expect(hook.availableModels.some(m => m.provider === 'bailian-filetrans')).toBe(true);
});
test('import does not read or expose independent Filetrans settings', async () => {
  reads = 0; await show('import', 'localWhisper');
  expect(reads).toBe(0);
  expect(hook.availableModels.some(m => m.provider === 'bailian-filetrans')).toBe(false);
});
test('revoked Filetrans disappears and a stale manual selection is replaced', async () => {
  await show('retranscription');
  act(() => hook.setSelectedModelKey(`bailian-filetrans:${BAILIAN_FILETRANS_MODEL}`));
  config = { ...config, filetrans: { ...config.filetrans, cloudConsent: false } };
  await act(async () => { await hook.fetchModels(); });
  expect(hook.availableModels.some(model => model.provider === 'bailian-filetrans')).toBe(false);
  expect(hook.selectedModelKey).toBe('qwen:qwen3-asr:1.7b-gpu');
});

test('retranscription includes downloaded local Qwen3-ASR models and matches qwen config', async () => {
  await show('retranscription', 'qwen');
  expect(hook.availableModels.some(m => m.provider === 'qwen' && m.name === 'qwen3-asr:1.7b-gpu')).toBe(true);
  expect(hook.availableModels.some(m => m.provider === 'qwen' && m.name === 'qwen3-asr:0.6b')).toBe(false);
  expect(hook.availableModels.some(m => m.provider === 'bailian-filetrans')).toBe(true);
});
