import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DEFAULT_MEETING_API_CONFIG, TRANSCRIPTION_PRESETS } from '../../src/lib/meeting-api';

const originals = {
  core: { ...await import('@tauri-apps/api/core') },
  recording: { ...await import('../../src/contexts/RecordingStateContext') },
  qwen: { ...await import('../../src/components/QwenModelManager') },
};
const previousWindow = globalThis.window;
const calls: { command: string; args: any }[] = [];
const commits: unknown[] = [];
let rejectSave = false;
const saved = {
  ...DEFAULT_MEETING_API_CONFIG,
  mode: 'online' as const,
  ...TRANSCRIPTION_PRESETS.bailian,
  apiKey: 'fixture-key',
  cloudConsent: true,
};
const setup = () => {
  mock.module('@tauri-apps/api/core', () => ({
    ...originals.core,
    invoke: async (command: string, args: any) => {
      calls.push({ command, args });
      if (command === 'get_meeting_api_config') return saved;
      if (command === 'save_meeting_api_config' && rejectSave) throw Error('fixture failure');
      return [];
    },
  }));
  mock.module('../../src/contexts/RecordingStateContext', () => ({
    ...originals.recording,
    useRecordingState: () => ({ isRecording: false }),
  }));
  mock.module('../../src/components/QwenModelManager', () => ({
    ...originals.qwen,
    QwenModelManager: () => null,
  }));
};
setup();
const { TranscriptSettings } = await import('../../src/components/TranscriptSettings');
let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  setup();
  globalThis.window = { dispatchEvent: () => true, setTimeout, clearTimeout } as any;
  calls.length = 0;
  commits.length = 0;
  rejectSave = false;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  globalThis.window = previousWindow;
});
afterAll(() => {
  globalThis.window = previousWindow;
  mock.module('@tauri-apps/api/core', () => originals.core);
  mock.module('../../src/contexts/RecordingStateContext', () => originals.recording);
  mock.module('../../src/components/QwenModelManager', () => originals.qwen);
});

async function show() {
  await act(async () => {
    renderer = create(
      <TranscriptSettings
        transcriptModelConfig={{ provider: 'qwen', model: 'qwen3-asr:0.6b-gpu' }}
        setTranscriptModelConfig={(value) => commits.push(value)}
      />
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

const textOf = (node: any): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node) return '';
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node.children) return node.children.map(textOf).join('');
  return '';
};

const onlineTab = () =>
  renderer!.root
    .findAllByProps({ role: 'tab' })
    .find((tab) => textOf(tab).includes('联网转写'))!;

const buttonWithText = (label: string) =>
  renderer!.root
    .findAllByType('button')
    .find((button) => textOf(button).includes(label))!;

test('switching to Online tab keeps saved Bailian credentials and commits only after saving', async () => {
  await show();
  act(() => onlineTab().props.onClick());
  expect(renderer!.root.findByProps({ id: 'asr-key' }).props.value).toBe(saved.apiKey);
  expect(commits).toEqual([]);
  await act(async () => {
    await buttonWithText('保存并启用').props.onClick();
  });
  const write = calls.find((call) => call.command === 'save_meeting_api_config');
  expect(write!.args.config).toMatchObject({
    protocol: 'bailian-streaming',
    outputMode: 'streaming',
    cloudConsent: true,
  });
  expect(commits).toEqual([
    { provider: 'meeting-api', model: TRANSCRIPTION_PRESETS.bailian.model, apiKey: null },
  ]);
});

test('failed save does not activate the cloud provider', async () => {
  await show();
  act(() => onlineTab().props.onClick());
  rejectSave = true;
  await act(async () => {
    await buttonWithText('保存并启用').props.onClick();
  });
  expect(commits).toEqual([]);
  expect(calls.some((call) => call.command === 'api_save_transcript_config')).toBe(false);
  expect(JSON.stringify(renderer!.toJSON())).toContain('保存失败');
});

test('saving online config without switching preserves active local provider', async () => {
  await show();
  act(() => onlineTab().props.onClick());
  await act(async () => {
    await buttonWithText('仅保存配置').props.onClick();
  });
  expect(calls.some((call) => call.command === 'save_meeting_api_config')).toBe(true);
  expect(calls.some((call) => call.command === 'api_save_transcript_config')).toBe(false);
  expect(commits).toEqual([]);
});
