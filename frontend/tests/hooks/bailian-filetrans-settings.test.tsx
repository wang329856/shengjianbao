import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DEFAULT_FILETRANS_CONFIG } from '../../src/lib/meeting-api';
const original = { ...await import('@tauri-apps/api/core') };
const originalWindow = globalThis.window;
const calls: { command: string; args: any }[] = [];
let fail = false;
mock.module('@tauri-apps/api/core', () => ({ ...original, invoke: async (command: string, args: any) => { calls.push({ command, args }); if (fail) throw Error('fixture'); } }));
const { BailianFiletransSettings } = await import('../../src/components/BailianFiletransSettings');
let renderer: ReactTestRenderer;
const persisted: unknown[] = [];
const valid = { ...DEFAULT_FILETRANS_CONFIG, apiKey: 'fixture-key', cloudConsent: true };
afterEach(() => { act(() => renderer?.unmount()); calls.length = 0; persisted.length = 0; fail = false; });
afterAll(() => { globalThis.window = originalWindow; mock.module('@tauri-apps/api/core', () => original); });
async function show() { await act(async () => { renderer = create(<BailianFiletransSettings value={valid} onSaved={v => persisted.push(v)} />); }); }
function saveButton() {
  return renderer.root.findAllByType('button').find(btn => String(btn.props.children).includes('保存会后转写设置'))!;
}
test('independent save only invokes nested settings command and publishes after success', async () => {
  globalThis.window = { dispatchEvent: () => true } as any;
  await show();
  expect(calls).toEqual([]);
  await act(async () => { await saveButton().props.onClick(); });
  expect(calls).toEqual([{ command: 'save_bailian_filetrans_config', args: { config: valid } }]);
  expect(persisted).toEqual([valid]);
});
test('failed save keeps active settings unchanged', async () => {
  fail = true; await show();
  await act(async () => { await saveButton().props.onClick(); });
  expect(persisted).toEqual([]);
  expect(JSON.stringify(renderer.toJSON())).toContain('保存失败');
});
test('saving revoked consent is enabled and persists false', async () => {
  await show();
  act(() => renderer.root.findAllByType('input').find(input => input.props.type === 'checkbox')!.props.onChange({ target: { checked: false } }));
  expect(saveButton().props.disabled).toBe(false);
  await act(async () => { await saveButton().props.onClick(); });
  expect(calls[0].args.config.cloudConsent).toBe(false);
  expect(persisted).toEqual([{ ...valid, cloudConsent: false }]);
});
