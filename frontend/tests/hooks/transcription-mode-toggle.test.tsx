import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DEFAULT_MEETING_API_CONFIG, TRANSCRIPTION_PRESETS } from '../../src/lib/meeting-api';

const originals = {
  config: { ...await import('../../src/contexts/ConfigContext') },
  recording: { ...await import('../../src/contexts/RecordingStateContext') },
  tooltip: { ...await import('../../src/components/ui/tooltip') },
};

const previousWindow = globalThis.window;
const calls: { command: string; args: any }[] = [];
const commits: any[] = [];
let activeTranscript = { provider: 'qwen', model: 'qwen3-asr:0.6b', apiKey: null as string | null };
let storedMeetingApi: any = {
  ...DEFAULT_MEETING_API_CONFIG,
  ...TRANSCRIPTION_PRESETS.bailian,
  mode: 'online',
  apiKey: 'sk-ready',
  cloudConsent: true,
};
let isRecording = false;
let qwenModels: any[] = [{ name: 'qwen3-asr:0.6b', status: { type: 'available' } }];

const mockInvoke = async (command: string, args: any) => {
  calls.push({ command, args });
  if (command === 'get_meeting_api_config') return storedMeetingApi;
  if (command === 'qwen_asr_list_models') return qwenModels;
  if (command === 'whisper_get_available_models') return [];
  if (command === 'parakeet_get_available_models') return [];
  return null;
};

const setup = () => {
  const Pass = ({ children }: any) => <>{children}</>;
  mock.module('../../src/components/ui/tooltip', () => ({
    ...originals.tooltip,
    TooltipProvider: Pass,
    Tooltip: Pass,
    TooltipTrigger: Pass,
    TooltipContent: () => null,
  }));
  mock.module('../../src/contexts/ConfigContext', () => ({
    ...originals.config,
    useConfig: () => ({
      transcriptModelConfig: activeTranscript,
      setTranscriptModelConfig: (value: any) => {
        activeTranscript = value;
        commits.push(value);
      },
    }),
  }));
  mock.module('../../src/contexts/RecordingStateContext', () => ({
    ...originals.recording,
    useRecordingState: () => ({
      isRecording,
      isStartingRecording: false,
      isStopping: false,
      isProcessing: false,
    }),
  }));
};

setup();
const { TranscriptionModeToggle } = await import('../../src/components/TranscriptionModeToggle');

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  setup();
  calls.length = 0;
  commits.length = 0;
  isRecording = false;
  activeTranscript = { provider: 'qwen', model: 'qwen3-asr:0.6b', apiKey: null };
  storedMeetingApi = {
    ...DEFAULT_MEETING_API_CONFIG,
    ...TRANSCRIPTION_PRESETS.bailian,
    mode: 'online',
    apiKey: 'sk-ready',
    cloudConsent: true,
  };
  qwenModels = [{ name: 'qwen3-asr:0.6b', status: { type: 'available' } }];
  const storage = new Map<string, string>();
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: mockInvoke,
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
  } as any;
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  globalThis.window = previousWindow;
});

afterAll(() => {
  globalThis.window = previousWindow;
  mock.module('../../src/contexts/ConfigContext', () => originals.config);
  mock.module('../../src/contexts/RecordingStateContext', () => originals.recording);
  mock.module('../../src/components/ui/tooltip', () => originals.tooltip);
});

test('one click switches from local to configured online mode', async () => {
  const setupPrompts: Array<{ mode: string; reason: string }> = [];
  await act(async () => {
    renderer = create(
      <TranscriptionModeToggle onNeedsSetup={(mode, reason) => setupPrompts.push({ mode, reason })} />
    );
  });

  const toggle = renderer!.root.findByProps({ role: 'switch' });
  expect(toggle.props['aria-checked']).toBe(false);

  await act(async () => {
    await toggle.props.onClick();
  });

  expect(setupPrompts).toEqual([]);
  expect(commits).toEqual([
    { provider: 'meeting-api', model: TRANSCRIPTION_PRESETS.bailian.model, apiKey: null },
  ]);
  expect(calls.some((c) => c.command === 'api_save_transcript_config')).toBe(true);
});

test('guides user to online setup when online config lacks key or consent', async () => {
  storedMeetingApi = {
    ...DEFAULT_MEETING_API_CONFIG,
    ...TRANSCRIPTION_PRESETS.bailian,
    mode: 'online',
    apiKey: '',
    cloudConsent: false,
  };
  const setupPrompts: Array<{ mode: string; reason: string }> = [];
  await act(async () => {
    renderer = create(
      <TranscriptionModeToggle onNeedsSetup={(mode, reason) => setupPrompts.push({ mode, reason })} />
    );
  });

  const toggle = renderer!.root.findByProps({ role: 'switch' });
  await act(async () => {
    await toggle.props.onClick();
  });

  expect(commits).toEqual([]);
  expect(setupPrompts.length).toBe(1);
  expect(setupPrompts[0].mode).toBe('online');
});

test('one click switches from online back to available local model', async () => {
  activeTranscript = {
    provider: 'meeting-api',
    model: TRANSCRIPTION_PRESETS.bailian.model,
    apiKey: null,
  };
  await act(async () => {
    renderer = create(<TranscriptionModeToggle />);
  });

  const toggle = renderer!.root.findByProps({ role: 'switch' });
  expect(toggle.props['aria-checked']).toBe(true);

  await act(async () => {
    await toggle.props.onClick();
  });

  expect(commits).toEqual([{ provider: 'qwen', model: 'qwen3-asr:0.6b', apiKey: null }]);
});

test('disables mode toggle while recording is active', async () => {
  isRecording = true;
  await act(async () => {
    renderer = create(<TranscriptionModeToggle />);
  });

  const toggle = renderer!.root.findByProps({ role: 'switch' });
  expect(toggle.props.disabled).toBe(true);
});
