import { afterEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { InlineTranscriptEditor, type InlineTranscriptChange } from '../../src/components/InlineTranscriptEditor';
import { mergeRecordingSnapshot, type RecordingTranscript } from '../../src/lib/live-transcripts';

let renderer: ReactTestRenderer;
afterEach(() => { if (renderer) act(() => renderer.unmount()); });

function mountEditor(text: string) {
  const onSave = mock(async (_change: InlineTranscriptChange) => {});
  const node = { style: {}, selectionStart: 4, selectionEnd: 4, scrollHeight: 44, blur: () => {} };
  const render = (text: string) => <InlineTranscriptEditor id="seg_1" text={text} onSave={onSave} />;
  act(() => { renderer = create(render(text), { createNodeMock: () => node }); });
  const input = () => renderer.root.findByType('textarea').props;
  act(() => input().onFocus());
  const key = async (key: string, modifiers: object) => {
    await act(async () => { input().onKeyDown({ key, preventDefault() {}, nativeEvent: {}, ...modifiers }); });
  };
  return { onSave, input, key, render };
}

test('Alt+Enter splits at the original UTF-16 offset after Chinese, CRLF and emoji', async () => {
  const { key, onSave } = mountEditor('甲\r\n😀乙');
  await key('Enter', { altKey: true, nativeEvent: { isComposing: true } });
  expect(onSave).not.toHaveBeenCalled();
  await key('Enter', { altKey: true });
  expect(onSave.mock.calls).toEqual([[{ id: 'seg_1', expectedText: '甲\r\n😀乙', text: '甲\r\n😀乙', splitAt: 5 }]]);
});

test('a rerender preserves a dirty draft and blur commits it against its original text', async () => {
  const { input, onSave, render } = mountEditor('原文');
  act(() => input().onChange({ target: { value: '校订' } }));
  act(() => renderer.update(render('远端更新')));
  expect(input().value).toBe('校订');
  await act(async () => { input().onBlur({ currentTarget: {}, relatedTarget: null }); });
  expect(onSave.mock.calls).toEqual([[{ id: 'seg_1', expectedText: '原文', text: '校订', splitAt: undefined }]]);
});

test('Escape followed by blur discards the draft', async () => {
  const { input, key, onSave } = mountEditor('原文');
  act(() => input().onChange({ target: { value: '草稿' } }));
  await key('Escape', {});
  await act(async () => { input().onBlur({ currentTarget: {}, relatedTarget: null }); });
  expect(input().value).toBe('原文');
  expect(onSave).not.toHaveBeenCalled();
});

test('a native split snapshot keeps a later arriving transcript once', () => {
  const row = (sequence_id: number, text: string): RecordingTranscript => ({
    id: `seg_${sequence_id}`, text, sequence_id, audio_start_time: 1, audio_end_time: 2,
    confidence: 1, display_time: '00:01', duration: 1,
  });
  const current = mergeRecordingSnapshot([], [row(1, '原文'), row(2, '新段')]);
  expect(mergeRecordingSnapshot(current, [row(1, '原'), row(500, '文')]).map(segment => segment.text)).toEqual(['原', '文', '新段']);
});
