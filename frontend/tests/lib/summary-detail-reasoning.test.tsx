import { afterEach, describe, expect, test } from 'bun:test';
import { act, create } from 'react-test-renderer';
import { readSummaryDetail, saveSummaryDetail } from '../../src/lib/summary-detail-preferences';
import { restoreReasoningSettings, resolveReasoningProtocol, reasoningEfforts } from '../../src/lib/reasoning-options';
import { useSummaryDetail } from '../../src/hooks/meeting-details/useSummaryDetail';

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});
function installStorage() {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } } });
}
describe('summary length preferences', () => {
  test('defaults normal and preserves per-meeting choices alongside the global default', () => {
    installStorage();
    expect(readSummaryDetail('a')).toBe('normal');
    expect(saveSummaryDetail('a', 'detailed')).toBe(true);
    expect(readSummaryDetail('b')).toBe('detailed');
    saveSummaryDetail('b', 'concise');
    expect(readSummaryDetail('a')).toBe('detailed');
    expect(readSummaryDetail('b')).toBe('concise');
    expect(readSummaryDetail('c')).toBe('concise');
  });
  test('meeting changes load the correct choice and updates persist', () => {
    installStorage(); saveSummaryDetail('a', 'detailed'); saveSummaryDetail('b', 'concise');
    let state: ReturnType<typeof useSummaryDetail>;
    function Probe({ id }: { id: string }) { state = useSummaryDetail(id); return null; }
    let renderer: ReturnType<typeof create>;
    act(() => { renderer = create(<Probe id="a" />); });
    expect(state!.detailLevel).toBe('detailed');
    act(() => renderer!.update(<Probe id="b" />));
    expect(state!.detailLevel).toBe('concise');
    act(() => state!.setDetailLevel('normal'));
    expect(readSummaryDetail('b')).toBe('normal');
    expect(readSummaryDetail('a')).toBe('detailed');
    act(() => renderer!.unmount());
  });
  test('SSR and inaccessible storage safely use normal', () => {
    Reflect.deleteProperty(globalThis, 'window');
    expect(readSummaryDetail('a')).toBe('normal');
    Object.defineProperty(globalThis, 'window', { configurable: true, get: () => { throw new Error('blocked'); } });
    expect(readSummaryDetail('a')).toBe('normal');
    expect(saveSummaryDetail('a', 'concise')).toBe(false);
  });
});
describe('protocol-aware thinking choices', () => {
  test('restores saved thinking settings on reload or provider switch and supports old configurations', () => {
    const saved = { reasoningProtocol: 'deepseek', reasoningEffort: 'max' } as const;
    let current = restoreReasoningSettings(saved);
    expect(current).toEqual({ protocol: 'deepseek', effort: 'max' });
    current = restoreReasoningSettings({});
    expect(current).toEqual({ protocol: 'auto', effort: 'default' });
    current = restoreReasoningSettings(saved);
    expect(current).toEqual({ protocol: 'deepseek', effort: 'max' });
    expect(restoreReasoningSettings({ reasoningProtocol: null, reasoningEffort: null })).toEqual({ protocol: 'auto', effort: 'default' });
  });
  test('auto detection requires the exact official host and DeepSeek model', () => {
    expect(resolveReasoningProtocol('auto', 'https://api.deepseek.com/v1', 'deepseek-flash')).toBe('deepseek');
    expect(resolveReasoningProtocol('auto', 'https://api.deepseek.com/v1', 'other-deepseek-flash')).toBeNull();
    expect(resolveReasoningProtocol('auto', 'https://api.deepseek.com.proxy.test', 'deepseek-flash')).toBeNull();
    expect(resolveReasoningProtocol('auto', 'https://proxy.test', 'deepseek-flash')).toBeNull();
    expect(resolveReasoningProtocol('deepseek', 'https://proxy.test', 'custom')).toBe('deepseek');
    expect(resolveReasoningProtocol('auto', 'invalid', 'deepseek-flash')).toBeNull();
  });
  test('only exposes efforts supported by the selected protocol', () => {
    expect(reasoningEfforts(null)).toEqual(['default']);
    expect(reasoningEfforts('deepseek')).toEqual(['default', 'none', 'low', 'high', 'max']);
    expect(reasoningEfforts('openai')).toEqual(['default', 'none', 'low', 'medium', 'high']);
  });
});
