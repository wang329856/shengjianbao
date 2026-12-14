import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
const originalEvents = { ...await import('@tauri-apps/api/event') };
const callbacks = new Map<string, (event: { payload: unknown }) => void>();
const stopped = mock(() => {});
const eventMock = () => ({ ...originalEvents, listen: async (name: string, callback: any) => { callbacks.set(name, callback); return stopped; } });
mock.module('@tauri-apps/api/event', eventMock);
const { reducePreview, EMPTY_PREVIEW, LiveTranscriptionPreview } = await import('../../src/components/LiveTranscriptionPreview');
const realHTMLElement = globalThis.HTMLElement;
let renderer: ReactTestRenderer | undefined;
beforeEach(() => { callbacks.clear(); stopped.mockClear(); mock.module('@tauri-apps/api/event', eventMock); globalThis.HTMLElement = class {} as any; });
afterEach(() => { act(() => renderer?.unmount()); renderer = undefined; globalThis.HTMLElement = realHTMLElement; });
afterAll(() => mock.module('@tauri-apps/api/event', () => originalEvents));
const partial = (revision: number, text: string, sessionId = 's1') => ({ kind: 'partial', sessionId, revision, text });
const send = (value: unknown) => callbacks.get('transcription-preview')!({ payload: value });
test('revisions replace cumulative text and ignore late/duplicate revisions', () => {
  const state = reducePreview(EMPTY_PREVIEW, partial(3, '修订后的完整文本'));
  expect(reducePreview(state, partial(2, '迟到文本'))).toBe(state);
  expect(reducePreview(state, partial(3, '重复文本'))).toBe(state);
  expect(reducePreview(state, partial(4, '替换文本')).text).toBe('替换文本');
});
test('start accepts a new session; old session partial and clear cannot overwrite it', () => {
  const old = reducePreview(EMPTY_PREVIEW, partial(8, '旧录音'));
  const next = reducePreview(old, { kind: 'start', sessionId: 's2', revision: 1, text: '' });
  expect(next).toEqual({ sessionId: 's2', revision: 1, text: '' });
  expect(reducePreview(next, partial(99, '旧结果'))).toBe(next);
  expect(reducePreview(next, { kind: 'clear', sessionId: 's1', revision: 100, text: '' })).toBe(next);
  expect(reducePreview(next, partial(2, '新结果', 's2')).text).toBe('新结果');
});
test('clear and null clear only ephemeral state and never mutate saved segments', () => {
  const segments = Object.freeze([Object.freeze({ id: 'saved', text: '正式原文', speaker: '甲' })]);
  const state = reducePreview(EMPTY_PREVIEW, partial(1, '预览'));
  expect(reducePreview(state, { kind: 'clear', sessionId: 's1', revision: 2, text: '' })).toEqual({ sessionId: 's1', revision: 2, text: '' });
  expect(reducePreview(state, null)).toEqual(EMPTY_PREVIEW);
  expect(state.text).toBe('预览'); expect(segments).toEqual([{ id: 'saved', text: '正式原文', speaker: '甲' }]);
});
test('invalid control packets preserve state', () => {
  const state = reducePreview(EMPTY_PREVIEW, partial(1, '有效'));
  for (const invalid of [undefined, false, 'text', {}, partial(0, 'x'), partial(-1, 'x'), partial(1.5, 'x'), partial(NaN, 'x'), partial(Infinity, 'x'), { ...partial(2, 'x'), sessionId: 1 }, { ...partial(2, 'x'), sessionId: '' }, { ...partial(2, 'x'), kind: { toString: () => 'partial' } }, { ...partial(2, 'x'), kind: 'unknown' }, { ...partial(2, 'x'), text: null }, partial(2, 'x'.repeat(100001))]) expect(reducePreview(state, invalid)).toBe(state);
});

test('empty progress packets preserve text and advance the revision barrier', () => {
  const state = reducePreview(EMPTY_PREVIEW, partial(1, '当前完整预览'));
  const progress = reducePreview(state, partial(3, ''));
  expect(progress.text).toBe('当前完整预览');
  expect(progress.revision).toBe(3);
  expect(reducePreview(progress, partial(2, '迟到重放'))).toBe(progress);
  expect(reducePreview(progress, { kind: 'clear', sessionId: 's1', revision: 4, text: '' }).text).toBe('');
});

test('repeated updates retain the existing preview paragraph instead of hiding and remounting it', async () => {
  await act(async () => { renderer = create(<LiveTranscriptionPreview active paused={false} />); });
  act(() => send(partial(1, '今天讨论项目进度')));
  const box = renderer!.root.findByProps({ 'data-testid': 'live-transcription-preview' });
  const paragraph = box.findAllByType('p')[1];
  for (const [revision, text] of [[2, ''], [3, '今天讨论项目进度和计划'], [4, '今天讨论新项目进度和计划']] as const) {
    act(() => send(partial(revision, text)));
    expect(renderer!.root.findByProps({ 'data-testid': 'live-transcription-preview' })).toBe(box);
    expect(box.findAllByType('p')[1]).toBe(paragraph);
  }
  expect(paragraph.props.children).toBe('今天讨论新项目进度和计划');
});
test('Tauri partial events replace visible preview, pause/end hide it and unsubscribe on unmount', async () => {
  const saved = Object.freeze([{ id: 'saved', text: '已保存' }]);
  await act(async () => { renderer = create(<LiveTranscriptionPreview active paused={false} />); });
  act(() => send(partial(1, '部分识别')));
  expect(JSON.stringify(renderer!.toJSON())).toContain('部分识别');
  act(() => send(partial(2, '完整修订')));
  expect(JSON.stringify(renderer!.toJSON())).toContain('完整修订'); expect(JSON.stringify(renderer!.toJSON())).not.toContain('部分识别');
  expect(renderer!.root.findAllByProps({ 'data-testid': 'live-transcription-preview' })).toHaveLength(1);
  act(() => { renderer!.update(<LiveTranscriptionPreview active paused />); });
  act(() => send(partial(3, '暂停后的迟到事件')));
  expect(renderer!.toJSON()).toBeNull();
  act(() => { renderer!.update(<LiveTranscriptionPreview active paused={false} />); });
  expect(renderer!.toJSON()).toBeNull();
  act(() => send(partial(4, '继续识别')));
  expect(JSON.stringify(renderer!.toJSON())).toContain('继续识别');
  act(() => { renderer!.update(<LiveTranscriptionPreview active={false} paused={false} />); });
  act(() => send(partial(5, '结束后的迟到事件')));
  expect(renderer!.toJSON()).toBeNull(); expect(saved).toEqual([{ id: 'saved', text: '已保存' }]);
  act(() => renderer!.unmount()); renderer = undefined; expect(stopped).toHaveBeenCalledTimes(2);
});
