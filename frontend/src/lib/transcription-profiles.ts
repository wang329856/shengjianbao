import { invoke } from '@tauri-apps/api/core';
import {
  DEFAULT_MEETING_API_CONFIG,
  MeetingApiConfig,
  TRANSCRIPTION_PRESETS,
} from './meeting-api';
import { isLoopbackEndpoint } from './model-settings';
import {
  OnlinePresetKey,
  QWEN_MODEL_RECOMMENDATIONS,
  getWhisperRecommendation,
} from './model-recommendations';

export type TranscriptionMode = 'local' | 'online';

export type LocalEngineProvider = 'qwen' | 'localWhisper' | 'parakeet' | 'meeting-api';

export interface LocalTranscriptionProfile {
  provider: LocalEngineProvider;
  model: string;
}

const LOCAL_PROFILE_STORAGE_KEY = 'shengjian.localTranscriptionProfile.v1';

export function getDefaultOnlineConfig(base?: Partial<MeetingApiConfig>): MeetingApiConfig {
  return {
    ...DEFAULT_MEETING_API_CONFIG,
    ...TRANSCRIPTION_PRESETS.bailian,
    ...base,
    mode: 'online',
    protocol: base?.protocol ?? TRANSCRIPTION_PRESETS.bailian.protocol,
    endpoint: base?.endpoint ?? TRANSCRIPTION_PRESETS.bailian.endpoint,
    model: base?.model ?? TRANSCRIPTION_PRESETS.bailian.model,
    outputMode:
      (base?.protocol ?? TRANSCRIPTION_PRESETS.bailian.protocol) === 'bailian-streaming'
        ? 'streaming'
        : base?.outputMode ?? 'segmented',
    apiKey: base?.apiKey ?? '',
    cloudConsent: base?.cloudConsent ?? false,
  };
}

export function getActiveTranscriptionMode(
  transcriptConfig: { provider?: string; model?: string } | null | undefined,
  apiConfig?: MeetingApiConfig | null
): TranscriptionMode {
  const provider = transcriptConfig?.provider || 'localWhisper';
  if (provider === 'qwen' || provider === 'localWhisper' || provider === 'parakeet') {
    return 'local';
  }
  if (provider === 'meeting-api') {
    if (apiConfig) {
      if (apiConfig.mode === 'online') return 'online';
      if (apiConfig.mode === 'local' && isLoopbackEndpoint(apiConfig.endpoint)) return 'local';
      return isLoopbackEndpoint(apiConfig.endpoint) ? 'local' : 'online';
    }
    const model = transcriptConfig?.model || '';
    if (
      model === TRANSCRIPTION_PRESETS.bailian.model ||
      model === TRANSCRIPTION_PRESETS.qwen.model ||
      model.startsWith('gpt-') ||
      model.endsWith('-streaming')
    ) {
      return 'online';
    }
    return 'local';
  }
  return 'online';
}

export function readSavedLocalProfile(): LocalTranscriptionProfile | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LOCAL_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalTranscriptionProfile>;
    if (
      parsed &&
      typeof parsed.model === 'string' &&
      parsed.model.trim() &&
      (parsed.provider === 'qwen' ||
        parsed.provider === 'localWhisper' ||
        parsed.provider === 'parakeet' ||
        parsed.provider === 'meeting-api')
    ) {
      return { provider: parsed.provider, model: parsed.model.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLocalProfile(profile: LocalTranscriptionProfile): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!profile.model.trim()) return;
    window.localStorage.setItem(
      LOCAL_PROFILE_STORAGE_KEY,
      JSON.stringify({ provider: profile.provider, model: profile.model.trim() })
    );
  } catch {
    // Non-critical cache
  }
}

export function resolveOnlinePreset(config: MeetingApiConfig): OnlinePresetKey {
  if (config.protocol === 'bailian-streaming') return 'bailian-streaming';
  if (
    config.protocol === 'qwen-chat' &&
    config.endpoint.trim() === TRANSCRIPTION_PRESETS.qwen.endpoint
  ) {
    return 'bailian-segmented';
  }
  if (
    config.protocol === 'openai-audio' &&
    config.endpoint.trim() === TRANSCRIPTION_PRESETS.openai.endpoint
  ) {
    return 'openai';
  }
  return 'custom';
}

function isDashScopeEndpoint(endpoint: string): boolean {
  const normalized = endpoint.trim().toLowerCase();
  return (
    normalized.includes('dashscope.aliyuncs.com') ||
    normalized === TRANSCRIPTION_PRESETS.bailian.endpoint ||
    normalized === TRANSCRIPTION_PRESETS.qwen.endpoint
  );
}

export function buildOnlinePresetConfig(
  preset: OnlinePresetKey,
  current: MeetingApiConfig
): MeetingApiConfig {
  const shared = {
    autoDiarize: current.autoDiarize,
    diarizationEndpoint: current.diarizationEndpoint,
    numSpeakers: current.numSpeakers,
    liveDiarize: current.liveDiarize ?? true,
    speakerModel: current.speakerModel ?? 'campplus-zh',
    qwenOutputMode: current.qwenOutputMode,
    filetrans: current.filetrans,
  };

  if (preset === 'bailian-streaming') {
    const keepKey = isDashScopeEndpoint(current.endpoint);
    const sameTarget = current.protocol === 'bailian-streaming';
    return {
      ...DEFAULT_MEETING_API_CONFIG,
      ...shared,
      ...TRANSCRIPTION_PRESETS.bailian,
      mode: 'online',
      apiKey: keepKey ? current.apiKey : '',
      cloudConsent: sameTarget ? current.cloudConsent : false,
    };
  }

  if (preset === 'bailian-segmented') {
    const keepKey = isDashScopeEndpoint(current.endpoint);
    const sameTarget =
      current.protocol === 'qwen-chat' &&
      current.endpoint.trim() === TRANSCRIPTION_PRESETS.qwen.endpoint;
    return {
      ...DEFAULT_MEETING_API_CONFIG,
      ...shared,
      ...TRANSCRIPTION_PRESETS.qwen,
      mode: 'online',
      outputMode: 'segmented',
      apiKey: keepKey ? current.apiKey : '',
      cloudConsent: sameTarget ? current.cloudConsent : false,
    };
  }

  if (preset === 'openai') {
    const sameTarget =
      current.protocol === 'openai-audio' &&
      current.endpoint.trim() === TRANSCRIPTION_PRESETS.openai.endpoint;
    return {
      ...DEFAULT_MEETING_API_CONFIG,
      ...shared,
      ...TRANSCRIPTION_PRESETS.openai,
      mode: 'online',
      outputMode: 'segmented',
      apiKey: sameTarget ? current.apiKey : '',
      cloudConsent: sameTarget ? current.cloudConsent : false,
    };
  }

  // Custom OpenAI-compatible online endpoint
  const wasCustom = resolveOnlinePreset(current) === 'custom' && current.mode === 'online';
  return {
    ...DEFAULT_MEETING_API_CONFIG,
    ...shared,
    mode: 'online',
    protocol: wasCustom ? current.protocol : 'openai-audio',
    endpoint: wasCustom ? current.endpoint : '',
    model: wasCustom ? current.model : '',
    apiKey: wasCustom ? current.apiKey : '',
    cloudConsent: wasCustom ? current.cloudConsent : false,
    outputMode: 'segmented',
  };
}

export function isOnlineConfigReady(config: MeetingApiConfig | null | undefined): {
  ready: boolean;
  reason?: string;
} {
  if (!config || config.mode !== 'online') {
    return { ready: false, reason: '尚未配置联网转写服务' };
  }
  const endpoint = config.endpoint.trim();
  const model = config.model.trim();
  if (!endpoint) {
    return { ready: false, reason: '请先填写联网转写 API 地址' };
  }
  if (!model) {
    return { ready: false, reason: '请先填写联网转写模型名称' };
  }
  const requiresKey =
    config.protocol === 'bailian-streaming' ||
    isDashScopeEndpoint(endpoint) ||
    endpoint.toLowerCase().includes('api.openai.com');
  if (requiresKey && !config.apiKey.trim()) {
    return { ready: false, reason: '请先填写联网转写 API 密钥' };
  }
  if (!config.cloudConsent) {
    return { ready: false, reason: '请先在联网转写设置中确认允许发送音频' };
  }
  return { ready: true };
}

export async function loadStoredOnlineDraft(): Promise<MeetingApiConfig | null> {
  const value = await invoke<MeetingApiConfig | null>('load_transcription_draft', { mode: 'online' });
  return value?.mode === 'online' ? value : null;
}

export async function saveStoredOnlineDraft(config: MeetingApiConfig): Promise<void> {
  await invoke('save_transcription_draft', { config: { ...config, mode: 'online' } });
}

export async function loadStoredLocalServiceDraft(): Promise<MeetingApiConfig | null> {
  const value = await invoke<MeetingApiConfig | null>('load_transcription_draft', { mode: 'local' });
  return value?.mode === 'local' ? value : null;
}

export async function saveStoredLocalServiceDraft(config: MeetingApiConfig): Promise<void> {
  await invoke('save_transcription_draft', { config: { ...config, mode: 'local' } });
}

export interface AvailableLocalModels {
  qwen: string[];
  whisper: string[];
  parakeet: string[];
}

/**
 * Picks the best already-downloaded local model for Chinese meetings.
 * Prefers the user's saved profile if it is currently installed; otherwise ranks by Chinese meeting quality.
 */
export function pickBestAvailableLocalModel(
  available: AvailableLocalModels,
  preferred?: LocalTranscriptionProfile | null
): LocalTranscriptionProfile | null {
  if (preferred) {
    if (preferred.provider === 'qwen' && available.qwen.includes(preferred.model)) {
      return preferred;
    }
    if (preferred.provider === 'localWhisper' && available.whisper.includes(preferred.model)) {
      return preferred;
    }
    if (preferred.provider === 'parakeet' && available.parakeet.includes(preferred.model)) {
      return preferred;
    }
  }

  const candidates: Array<LocalTranscriptionProfile & { priority: number }> = [
    ...available.qwen.map((model) => ({
      provider: 'qwen' as const,
      model,
      priority: QWEN_MODEL_RECOMMENDATIONS[model]?.chinesePriority ?? 75,
    })),
    ...available.whisper.map((model) => ({
      provider: 'localWhisper' as const,
      model,
      priority: getWhisperRecommendation(model).chinesePriority,
    })),
    ...available.parakeet.map((model) => ({
      provider: 'parakeet' as const,
      model,
      priority: 10,
    })),
  ];

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  return { provider: candidates[0].provider, model: candidates[0].model };
}
