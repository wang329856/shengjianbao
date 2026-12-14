export interface FiletransConfig {
  endpoint: string; apiKey: string; cloudConsent: boolean;
}
export const DEFAULT_FILETRANS_CONFIG: FiletransConfig = { endpoint: 'https://dashscope.aliyuncs.com/api/v1', apiKey: '', cloudConsent: false };
export const BAILIAN_FILETRANS_MODEL = 'qwen-audio-3.1-asr-flash-filetrans';
export interface MeetingApiConfig {
  filetrans?: FiletransConfig;
  mode: 'local' | 'online'; protocol: 'openai-audio' | 'qwen-chat' | 'bailian-streaming';
  endpoint: string; model: string; apiKey: string; cloudConsent: boolean;
  diarizationEndpoint: string; autoDiarize: boolean; numSpeakers: number | null;
  liveDiarize?: boolean;
  speakerModel?: string;
  outputMode?: 'segmented' | 'streaming';
  qwenOutputMode?: 'segmented' | 'streaming';
}
export const DEFAULT_MEETING_API_CONFIG: MeetingApiConfig = {
  mode: 'local', protocol: 'openai-audio', endpoint: 'http://127.0.0.1:8765/v1',
  model: 'Qwen/Qwen3-ASR-1.7B', apiKey: '', cloudConsent: false,
  diarizationEndpoint: 'http://127.0.0.1:8765/v1', autoDiarize: false, numSpeakers: null,
  liveDiarize: true,
  speakerModel: 'campplus-zh',
  outputMode: 'segmented',
  qwenOutputMode: 'segmented',
};
export function supportsIncrementalOutput(config: MeetingApiConfig): boolean {
  if (config.mode === 'online' && config.protocol === 'bailian-streaming') return true;
  try {
    const url = new URL(config.endpoint);
    return config.mode === 'local' && config.protocol === 'openai-audio' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '8765' && !url.username && !url.password && !url.search && !url.hash && url.pathname.replace(/\/$/, '') === '/v1' && ['Qwen/Qwen3-ASR-1.7B', 'Qwen/Qwen3-ASR-0.6B'].includes(config.model);
  } catch { return false; }
}
export const TRANSCRIPTION_PRESETS = {
  bailian: { endpoint: 'wss://dashscope.aliyuncs.com/api-ws/v1/inference', model: 'qwen-audio-3.1-asr-flash-streaming', protocol: 'bailian-streaming', outputMode: 'streaming' },
  localSmall: { endpoint: 'http://127.0.0.1:8765/v1', model: 'Qwen/Qwen3-ASR-0.6B', protocol: 'openai-audio' },
  localLarge: { endpoint: 'http://127.0.0.1:8765/v1', model: 'Qwen/Qwen3-ASR-1.7B', protocol: 'openai-audio' },
  qwen: { endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3-asr-flash', protocol: 'qwen-chat' },
  openai: { endpoint: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe', protocol: 'openai-audio' },
} as const;
export function transcriptWithSpeaker(segment: { text: string; speaker?: string | null }): string {
  return segment.speaker ? `${segment.speaker}：${segment.text}` : segment.text;
}
