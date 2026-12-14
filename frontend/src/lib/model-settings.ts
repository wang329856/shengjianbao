import type { MeetingApiConfig } from './meeting-api';

export function isLoopbackEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint.trim());
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch { return false; }
}

export function summaryLocation(config: { provider: string; ollamaEndpoint?: string | null; customOpenAIEndpoint?: string | null }) {
  if (config.provider === 'builtin-ai' || config.provider === 'local-agent') return '本机';
  if (config.provider === 'ollama') return !config.ollamaEndpoint?.trim() || isLoopbackEndpoint(config.ollamaEndpoint) ? '本机' : '远程';
  if (config.provider === 'custom-openai') return config.customOpenAIEndpoint?.trim()
    ? isLoopbackEndpoint(config.customOpenAIEndpoint) ? '本机' : '远程' : '未配置';
  return '远程';
}

export function transcriptionLocation(provider: string, api: MeetingApiConfig | null) {
  if (provider === 'meeting-api') return !api ? '读取中' : isLoopbackEndpoint(api.endpoint) ? '本机' : '远程';
  return ['localWhisper', 'parakeet', 'qwen'].includes(provider) ? '本机' : '远程';
}

/** Keep both connection drafts when switching mode. Speaker and Filetrans settings are shared. */
export function switchTranscriptionMode(current: MeetingApiConfig, mode: 'local' | 'online', drafts: Partial<Record<'local' | 'online', MeetingApiConfig>>, defaultOnline: MeetingApiConfig): MeetingApiConfig {
  const next = drafts[mode] ?? defaultOnline;
  return { ...next, mode, autoDiarize: current.autoDiarize, diarizationEndpoint: current.diarizationEndpoint, numSpeakers: current.numSpeakers, liveDiarize: current.liveDiarize ?? true, speakerModel: current.speakerModel ?? 'campplus-zh', qwenOutputMode: current.qwenOutputMode, filetrans: current.filetrans };
}

export async function commitSettings<T>(draft: T, persist: (value: T) => void | Promise<void>, commit: (value: T) => void) {
  await persist(draft);
  commit(draft);
}

export function readProviderModels(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem('providerModelMap') ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export function rememberProviderModel(provider: string, model: string) {
  try { localStorage.setItem('providerModelMap', JSON.stringify({ ...readProviderModels(), [provider]: model })); } catch { /* Optional cache. */ }
}
