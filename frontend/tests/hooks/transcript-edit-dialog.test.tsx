import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { TranscriptEditContext } from '../../src/components/MeetingDetails/transcript-edit-api';

const originalApi = { ...await import('../../src/components/MeetingDetails/transcript-edit-api') };
const originalDialog = { ...await import('../../src/components/ui/dialog') };
const originalToast = { ...await import('sonner') };
const calls: { command: string; args: Record<string, unknown> }[] = [];
let execute: (command: string, args: Record<string, unknown>) => Promise<unknown>;
const success = mock((..._args: unknown[]) => {}), warning = mock((..._args: unknown[]) => {}), error = mock((..._args: unknown[]) => {});
const apiMock = () => ({ ...originalApi, invokeTranscriptEdit: (command: string, args: Record<string, unknown>) => {
  calls.push({ command, args }); return execute(command, args);
} });
const dialogMock = () => {
  const Box = ({ children }: any) => <div>{children}</div>;
  return { ...originalDialog, Dialog: ({ children, open }: any) => open ? <div>{children}</div> : null,
    DialogContent: Box, DialogHeader: Box, DialogTitle: Box, DialogDescription: Box };
};
mock.module('../../src/components/MeetingDetails/transcript-edit-api', apiMock);
mock.module('../../src/components/ui/dialog', dialogMock);
mock.module('sonner', () => ({ toast: { success, warning, error } }));
const { TranscriptEditDialog } = await import('../../src/components/MeetingDetails/TranscriptEditDialog');

let renderer: ReactTestRenderer | undefined;
let context: TranscriptEditContext;
const close = mock(() => {}), complete = mock(async () => {});
const button = (text: string) => renderer!.root.findAllByType('button').find(node => node.children.includes(text))!;
const textarea = () => renderer!.root.findByProps({ 'aria-label': '转写文字' });
const splitInput = () => renderer!.root.findByProps({ 'aria-label': '分段时间（秒）' });
async function show(props: Partial<Parameters<typeof TranscriptEditDialog>[0]> = {}) {
  await act(async () => {
    renderer = create(<TranscriptEditDialog meetingId="meeting-actual" transcriptId="stored-1" disabled={false}
      playbackTime={14.25} onClose={close} onComplete={complete} {...props} />);
  });
}
function edit(value: string, selectionStart = value.length) {
  act(() => textarea().props.onChange({ target: { value, selectionStart } }));
}
function select(selectionStart: number) {
  act(() => textarea().props.onSelect({ currentTarget: { selectionStart } }));
}
const mutations = () => calls.filter(call => call.command !== 'get_transcript_edit_context');
beforeEach(() => {
  mock.module('../../src/components/MeetingDetails/transcript-edit-api', apiMock);
  mock.module('../../src/components/ui/dialog', dialogMock);
  mock.module('sonner', () => ({ toast: { success, warning, error } }));
  calls.length = 0; close.mockClear(); complete.mockClear(); success.mockClear(); warning.mockClear(); error.mockClear();
  context = {
    segment: { id: 'stored-1', text: ' \t甲\r\n😀乙  ', speaker: '甲', audioStartTime: 10, audioEndTime: 20 },
    next: { id: 'stored-next', text: '  下一段\r\n末行\t', speaker: '乙', audioStartTime: 22, audioEndTime: 30 },
  };
  execute = async command => command === 'get_transcript_edit_context' ? context : { updated: 1, exportWarning: null };
});
afterEach(() => { act(() => renderer?.unmount()); renderer = undefined; });
afterAll(() => {
  mock.module('../../src/components/MeetingDetails/transcript-edit-api', () => originalApi);
  mock.module('../../src/components/ui/dialog', () => originalDialog);
  mock.module('sonner', () => originalToast);
});

test('save sends exact original expected text and edited whitespace/line separators, then closes before refresh', async () => {
  const events: string[] = [];
  await show({ onClose: () => events.push('close'), onComplete: async () => { events.push('refresh'); } });
  expect(calls[0]).toEqual({ command: 'get_transcript_edit_context', args: { meetingId: 'meeting-actual', transcriptId: 'stored-1' } });
  expect(textarea().props.value).toBe(' \t甲\n😀乙  ');
  edit(' \t甲\n😀修改乙  ');
  await act(async () => { button('保存文字').props.onClick(); });
  expect(mutations()).toEqual([{ command: 'edit_meeting_transcript', args: {
    meetingId: 'meeting-actual', transcriptId: 'stored-1', expectedText: ' \t甲\r\n😀乙  ', text: ' \t甲\r\n😀修改乙  ',
  } }]);
  expect(events).toEqual(['close', 'refresh']);
});

test('split uses raw CRLF and emoji cursor, exact text and adjustable estimated time', async () => {
  await show();
  select(5); // Display UTF16 offset inside 😀.
  expect(button('在光标处分段并保存').props.disabled).toBe(true);
  select(6); // After 😀: raw offset 7 because CRLF occupies two code units.
  expect(button('在光标处分段并保存').props.disabled).toBe(false);
  expect(splitInput().props.value).toBe('17.000');
  expect(JSON.stringify(renderer!.toJSON())).toContain('按文字比例估算');
  act(() => splitInput().props.onChange({ target: { value: '16.875' } }));
  await act(async () => { button('在光标处分段并保存').props.onClick(); });
  expect(mutations()).toEqual([{ command: 'split_meeting_transcript', args: {
    meetingId: 'meeting-actual', transcriptId: 'stored-1', expectedText: context.segment.text,
    text: context.segment.text, splitAt: 7, splitTime: 16.875,
  } }]);
});

test('unknown timing stays null and current playback position requires an explicit choice', async () => {
  context.segment.audioStartTime = null; context.segment.audioEndTime = null;
  await show(); select(6);
  expect(splitInput().props.value).toBe('');
  await act(async () => { button('在光标处分段并保存').props.onClick(); });
  expect(mutations()[0].args.splitTime).toBeNull();
  act(() => button('使用当前播放位置').props.onClick());
  expect(splitInput().props.value).toBe('14.250');
  select(3); // Explicit playback time survives cursor changes until reset.
  expect(splitInput().props.value).toBe('14.250');
});

test('current playback position control excludes unknown, invalid and outer-boundary positions', async () => {
  await show();
  for (const playbackTime of [null, NaN, Infinity, -1, 9, 10, 20, 21]) {
    await act(async () => renderer!.update(<TranscriptEditDialog meetingId="meeting-actual" transcriptId="stored-1"
      disabled={false} playbackTime={playbackTime} onClose={close} onComplete={complete} />));
    expect(button('使用当前播放位置').props.disabled).toBe(true);
  }
  await act(async () => renderer!.update(<TranscriptEditDialog meetingId="meeting-actual" transcriptId="stored-1"
    disabled={false} playbackTime={14.25} onClose={close} onComplete={complete} />));
  expect(button('使用当前播放位置').props.disabled).toBe(false);
  expect(mutations()).toHaveLength(0);
});

test('invalid split times do not invoke a mutation and keep text/cursor intact', async () => {
  await show(); select(6);
  for (const value of ['-1', 'Infinity', 'not-a-number']) {
    act(() => splitInput().props.onChange({ target: { value } }));
    await act(async () => { button('在光标处分段并保存').props.onClick(); });
  }
  expect(mutations()).toHaveLength(0); expect(error).toHaveBeenCalledTimes(3);
  expect(textarea().props.value).toBe(originalApi.displayTranscriptText(context.segment.text));
  expect(close).not.toHaveBeenCalled();
});

test('merge requires explicit attribution for different speakers and sends only immediate stored neighbor IDs', async () => {
  await show();
  act(() => button('与下一段合并…').props.onClick());
  expect(button('确认合并').props.disabled).toBe(true);
  const speaker = renderer!.root.findByProps({ 'aria-label': '合并后的说话人' });
  act(() => speaker.props.onChange({ target: { value: 'speaker:乙' } }));
  await act(async () => { button('确认合并').props.onClick(); });
  expect(mutations()).toEqual([{ command: 'merge_meeting_transcripts', args: {
    meetingId: 'meeting-actual', firstId: 'stored-1', secondId: 'stored-next',
    expectedFirstText: context.segment.text, expectedSecondText: context.next!.text, speakerName: '乙',
  } }]);
});

test('merge unassigned attribution is explicit null and dirty text blocks merge', async () => {
  await show();
  edit('修改后\n😀乙  ');
  expect(button('与下一段合并…').props.disabled).toBe(true);
  edit(originalApi.displayTranscriptText(context.segment.text));
  act(() => button('与下一段合并…').props.onClick());
  act(() => renderer!.root.findByProps({ 'aria-label': '合并后的说话人' }).props.onChange({ target: { value: '' } }));
  await act(async () => { button('确认合并').props.onClick(); });
  expect(mutations()[0].args.speakerName).toBeNull();
});

test('conflict and save failures preserve draft, original comparison text and allow retry', async () => {
  let fail = true;
  execute = async command => {
    if (command === 'get_transcript_edit_context') return context;
    if (fail) throw new Error('转写已被其他操作修改，请刷新后重试');
    return { updated: 1, exportWarning: null };
  };
  await show(); edit('  草稿\n😀内容\t ');
  await act(async () => { button('保存文字').props.onClick(); });
  expect(textarea().props.value).toBe('  草稿\n😀内容\t ');
  expect(renderer!.root.findByType('fieldset').props.disabled).toBe(false);
  expect(close).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled();
  expect(error.mock.calls[0][0]).toContain('修改仍保留');
  fail = false;
  await act(async () => { button('保存文字').props.onClick(); });
  expect(mutations()).toHaveLength(2);
  expect(mutations()[1].args).toEqual(mutations()[0].args);
  expect(mutations()[1].args.expectedText).toBe(context.segment.text);
  expect(mutations()[1].args.text).toBe('  草稿\r\n😀内容\t ');
  expect(close).toHaveBeenCalledTimes(1); expect(complete).toHaveBeenCalledTimes(1);
});

test('failed split keeps edited draft, raw cursor and manual boundary for retry', async () => {
  execute = async command => { if (command === 'get_transcript_edit_context') return context; throw new Error('数据库忙'); };
  await show(); edit(' \t甲\n😀乙改  ', 6);
  act(() => splitInput().props.onChange({ target: { value: '15.5' } }));
  await act(async () => { button('在光标处分段并保存').props.onClick(); });
  expect(textarea().props.value).toBe(' \t甲\n😀乙改  '); expect(splitInput().props.value).toBe('15.5');
  expect(close).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled();
  await act(async () => { button('在光标处分段并保存').props.onClick(); });
  expect(mutations()).toHaveLength(2); expect(mutations()[1].args).toEqual(mutations()[0].args);
  expect(mutations()[1].args.splitAt).toBe(7);
});

test('failed merge keeps selected speaker and neighbor preview available for retry', async () => {
  execute = async command => { if (command === 'get_transcript_edit_context') return context; throw new Error('相邻段落发生变化'); };
  await show(); act(() => button('与下一段合并…').props.onClick());
  act(() => renderer!.root.findByProps({ 'aria-label': '合并后的说话人' }).props.onChange({ target: { value: 'speaker:甲' } }));
  await act(async () => { button('确认合并').props.onClick(); });
  expect(renderer!.root.findByProps({ 'aria-label': '合并后的说话人' }).props.value).toBe('speaker:甲');
  expect(JSON.stringify(renderer!.toJSON())).toContain('下一段');
  expect(close).not.toHaveBeenCalled(); expect(complete).not.toHaveBeenCalled();
  await act(async () => { button('确认合并').props.onClick(); });
  expect(mutations()[1].args).toEqual(mutations()[0].args);
});

test('cancel retains a dirty draft until explicit discard and makes no edit requests', async () => {
  await show(); edit('未保存的草稿');
  act(() => button('取消').props.onClick());
  expect(close).not.toHaveBeenCalled(); expect(button('继续编辑')).toBeDefined();
  act(() => button('继续编辑').props.onClick());
  expect(textarea().props.value).toBe('未保存的草稿');
  act(() => button('取消').props.onClick());
  act(() => button('放弃修改').props.onClick());
  expect(close).toHaveBeenCalledTimes(1); expect(mutations()).toHaveLength(0);
});

test('export warnings still close and refresh committed edits; concurrent clicks are locked', async () => {
  let finish!: (value: unknown) => void;
  execute = async command => command === 'get_transcript_edit_context' ? context : new Promise(resolve => { finish = resolve; });
  await show(); edit('已提交内容');
  act(() => { button('保存文字').props.onClick(); button('保存文字').props.onClick(); });
  expect(mutations()).toHaveLength(1); expect(renderer!.root.findByType('fieldset').props.disabled).toBe(true);
  await act(async () => { finish({ updated: 1, exportWarning: '导出同步失败' }); });
  expect(warning).toHaveBeenCalledWith('导出同步失败'); expect(close).toHaveBeenCalledTimes(1); expect(complete).toHaveBeenCalledTimes(1);
});
