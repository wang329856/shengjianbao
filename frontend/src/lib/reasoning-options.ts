export type ReasoningProtocol = 'auto' | 'deepseek' | 'openai';
export type ReasoningEffort = 'default' | 'none' | 'low' | 'medium' | 'high' | 'max';
export function restoreReasoningSettings(config: { reasoningProtocol?: ReasoningProtocol | null; reasoningEffort?: ReasoningEffort | null }) {
  return { protocol: config.reasoningProtocol || 'auto', effort: config.reasoningEffort || 'default' } as const;
}
export function resolveReasoningProtocol(protocol: ReasoningProtocol, endpoint: string, model: string): 'deepseek' | 'openai' | null {
  if (protocol !== 'auto') return protocol;
  try { return new URL(endpoint).hostname.toLowerCase() === 'api.deepseek.com' && model.toLowerCase().startsWith('deepseek-') ? 'deepseek' : null; }
  catch { return null; }
}
export function reasoningEfforts(protocol: 'deepseek' | 'openai' | null): ReasoningEffort[] {
  return protocol === 'deepseek' ? ['default', 'none', 'low', 'high', 'max'] : protocol === 'openai' ? ['default', 'none', 'low', 'medium', 'high'] : ['default'];
}
export const REASONING_LABELS: Record<ReasoningEffort, string> = { default: '默认（跟随服务）', none: '关闭', low: '低', medium: '中', high: '高', max: '最高' };
