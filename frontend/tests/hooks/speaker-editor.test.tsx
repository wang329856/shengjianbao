import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
const originalCore = { ...await import('../../src/components/MeetingDetails/speaker-api') };
const originalToast = { ...await import('sonner') };
const calls: { command: string; args: any }[] = [];
let execute: (command: string, args: any) => Promise<unknown>;
const notify = mock(() => {});
const mockedCore = () => ({ ...originalCore, invokeSpeakerCommand: (command: string, args: any) => { calls.push({ command, args }); return execute(command, args); } });
mock.module('../../src/components/MeetingDetails/speaker-api', mockedCore);
beforeEach(() => { mock.module('../../src/components/MeetingDetails/speaker-api', mockedCore); mock.module('sonner', () => ({ toast: { error: notify, warning: notify, success: notify } })); });
mock.module('sonner', () => ({ toast: { error: notify, warning: notify, success: notify } }));
const { useSpeakerEditor } = await import('../../src/components/MeetingDetails/useSpeakerEditor');
let editor: ReturnType<typeof useSpeakerEditor>;
let renderer: ReactTestRenderer;
function Harness({ id, complete }: { id: string; complete?: () => Promise<void> }) { editor = useSpeakerEditor(id, complete); return <output>{JSON.stringify(editor.speakers)}</output>; }
afterEach(() => { act(() => renderer?.unmount()); calls.length = 0; notify.mockClear(); });
afterAll(() => { mock.module('../../src/components/MeetingDetails/speaker-api', () => originalCore); mock.module('sonner', () => originalToast); });
test('unused roster additions refresh and retain zero-segment speakers', async () => {
  let roster = [{ name: '甲', segments: 1 }];
  const complete = mock(async () => {});
  execute = async (command, args) => { if (command === 'get_meeting_speakers') return roster; roster = [...roster, { name: args.name, segments: 0 }]; return { updated: 0, exportWarning: null }; };
  act(() => { renderer = create(<Harness id="meeting-a" complete={complete} />); });
  await act(async () => { await editor.load(); await editor.mutate('add_meeting_speaker', { name: '乙' }); });
  expect(editor.speakers).toContainEqual({ name: '乙', segments: 0 });
  expect(complete).toHaveBeenCalledTimes(1); expect(calls.every(c => c.args.meetingId === 'meeting-a')).toBe(true);
});
test('failure unlocks editor; export warning still refreshes committed result', async () => {
  let fail = true;
  execute = async command => { if (command === 'get_meeting_speakers') return []; if (fail) throw new Error('database rejected'); return { updated: 1, exportWarning: 'export failed' }; };
  const complete = mock(async () => {});
  act(() => { renderer = create(<Harness id="a" complete={complete} />); });
  await act(async () => { await editor.mutate('add_meeting_speaker', { name: '甲' }); });
  expect(editor.busy).toBe(false); expect(complete).not.toHaveBeenCalled();
  fail = false;
  await act(async () => { await editor.mutate('assign_transcript_speaker', { transcriptId: 'actual-stored-id', speakerName: null }); });
  expect(complete).toHaveBeenCalledTimes(1); expect(editor.loaded).toBe(true);
  expect(calls.some(c => c.args.transcriptId === 'actual-stored-id' && c.args.speakerName === null)).toBe(true);
});
test('meeting switch discards stale completion and duplicate clicks are locked', async () => {
  let resolve!: (value: unknown) => void;
  execute = async command => command === 'get_meeting_speakers' ? [{ name: '当前', segments: 0 }] : new Promise(r => { resolve = r; });
  const oldComplete = mock(async () => {});
  act(() => { renderer = create(<Harness id="old" complete={oldComplete} />); });
  let pending!: Promise<void>;
  act(() => { pending = editor.mutate('add_meeting_speaker', { name: '旧' }); void editor.mutate('add_meeting_speaker', { name: '旧' }); });
  expect(calls).toHaveLength(1);
  act(() => { renderer.update(<Harness id="new" />); });
  await act(async () => { await editor.load(); });
  await act(async () => { resolve({ updated: 1, exportWarning: null }); await pending; });
  expect(oldComplete).not.toHaveBeenCalled(); expect(editor.speakers).toEqual([{ name: '当前', segments: 0 }]); expect(editor.busy).toBe(false);
});

// Render the actual controls with an inline dialog surface (no browser portal required).
const originalDialog = { ...await import('../../src/components/ui/dialog') };
mock.module('../../src/components/ui/dialog', () => {
  const Box = ({ children }: any) => <div>{children}</div>;
  return { ...originalDialog, Dialog: ({ children, open }: any) => open ? <div>{children}</div> : null, DialogContent: Box, DialogHeader: Box, DialogTitle: Box, DialogDescription: Box };
});
afterAll(() => mock.module('../../src/components/ui/dialog', () => originalDialog));
const { SpeakerNamesDialog } = await import('../../src/components/MeetingDetails/SpeakerNamesDialog');
const { SpeakerAssignmentDialog } = await import('../../src/components/MeetingDetails/SpeakerAssignmentDialog');
const button = (text: string) => renderer.root.findAllByType('button').find(node => node.children.includes(text))!;
test('rendered roster controls add, block duplicate names, rename and delete with replacement', async () => {
  execute = async command => command === 'get_meeting_speakers' ? [{ name: '甲', segments: 2 }, { name: '乙', segments: 0 }] : { updated: 2, exportWarning: null };
  act(() => { renderer = create(<SpeakerNamesDialog meetingId="meeting-ui" />); });
  await act(async () => { renderer.root.findByProps({ title: '维护本场会议的说话人' }).props.onClick(); });
  act(() => { renderer.root.findByProps({ 'aria-label': '新增说话人名称' }).props.onChange({ target: { value: '甲' } }); });
  expect(button('新增').props.disabled).toBe(true);
  act(() => { renderer.root.findByProps({ 'aria-label': '新增说话人名称' }).props.onChange({ target: { value: '丙' } }); });
  await act(async () => { button('新增').props.onClick(); });
  expect(calls.some(c => c.command === 'add_meeting_speaker' && c.args.name === '丙')).toBe(true);
  act(() => { renderer.root.findByProps({ id: 'speaker-name-甲' }).props.onChange({ target: { value: '主持人' } }); });
  await act(async () => { button('保存').props.onClick(); });
  expect(calls.some(c => c.command === 'rename_meeting_speaker' && c.args.oldName === '甲' && c.args.newName === '主持人')).toBe(true);
  act(() => { button('删除').props.onClick(); });
  act(() => { renderer.root.findByType('select').props.onChange({ target: { value: '乙' } }); });
  await act(async () => { button('确认删除').props.onClick(); });
  expect(calls.some(c => c.command === 'delete_meeting_speaker' && c.args.name === '甲' && c.args.replacement === '乙')).toBe(true);
});
test('rendered per-segment editor creates and assigns a new name atomically using stored transcript id', async () => {
  execute = async command => command === 'get_meeting_speakers' ? [{ name: '甲', segments: 1 }] : { updated: 1, exportWarning: null };
  const close = mock(() => {});
  await act(async () => { renderer = create(<SpeakerAssignmentDialog meetingId="m" transcriptId="stored-42" onClose={close} />); });
  act(() => { renderer.root.findByType('select').props.onChange({ target: { value: 'new' } }); });
  act(() => { renderer.root.findByProps({ 'aria-label': '新说话人名称' }).props.onChange({ target: { value: '  新参会者  ' } }); });
  await act(async () => { button('保存归属').props.onClick(); });
  expect(calls.filter(c => c.command !== 'get_meeting_speakers')).toEqual([{ command: 'assign_transcript_speaker', args: { meetingId: 'm', transcriptId: 'stored-42', speakerName: '新参会者' } }]);
  expect(close).toHaveBeenCalledTimes(1);
});

test('late roster read cannot replace the next meeting roster', async () => {
  let finish!: (value: unknown) => void;
  execute = async (_, args) => args.meetingId === 'old' ? new Promise(r => { finish = r; }) : [{ name: '新会议', segments: 0 }];
  act(() => { renderer = create(<Harness id="old" />); });
  let pending!: Promise<void>;
  act(() => { pending = editor.load(); });
  act(() => { renderer.update(<Harness id="next" />); });
  await act(async () => { await editor.load(); finish([{ name: '旧会议', segments: 9 }]); await pending; });
  expect(editor.speakers).toEqual([{ name: '新会议', segments: 0 }]);
});
test('rendered segment editor chooses existing speaker or clears assignment without transcript text mutation', async () => {
  execute = async command => command === 'get_meeting_speakers' ? [{ name: '甲', segments: 1 }] : { updated: 1, exportWarning: null };
  const close = mock(() => {});
  await act(async () => { renderer = create(<SpeakerAssignmentDialog meetingId="m" transcriptId="stored-id" onClose={close} />); });
  act(() => { renderer.root.findByType('select').props.onChange({ target: { value: 'speaker:甲' } }); });
  await act(async () => { button('保存归属').props.onClick(); });
  act(() => { renderer.root.findByType('select').props.onChange({ target: { value: '' } }); });
  await act(async () => { button('保存归属').props.onClick(); });
  expect(calls.filter(c => c.command === 'assign_transcript_speaker').map(c => c.args)).toEqual([
    { meetingId: 'm', transcriptId: 'stored-id', speakerName: '甲' },
    { meetingId: 'm', transcriptId: 'stored-id', speakerName: null },
  ]);
});

const originalRecording = { ...await import('../../src/contexts/RecordingStateContext') };
const originalConfig = { ...await import('../../src/contexts/ConfigContext') };
const modelConfigMock = () => ({ ...originalConfig, useConfig: () => ({ modelConfig: { provider: 'builtin-ai', model: 'fixture' } }) });
beforeEach(() => { mock.module('../../src/contexts/ConfigContext', modelConfigMock); });
afterAll(() => { mock.module('../../src/contexts/ConfigContext', () => originalConfig); });
const originalVirtualView = { ...await import('../../src/components/VirtualizedTranscriptView') };
const originalButtons = { ...await import('../../src/components/MeetingDetails/TranscriptButtonGroup') };
let backgroundRecording = false;
let virtualProps: any;
let buttonProps: any;
const recordingMock = () => ({ ...originalRecording, useRecordingState: () => ({ isRecording: backgroundRecording }) });
const virtualMock = () => ({ ...originalVirtualView, VirtualizedTranscriptView: (props: any) => { virtualProps = props; return <div />; } });
const buttonsMock = () => ({ ...originalButtons, TranscriptButtonGroup: (props: any) => { buttonProps = props; return <div />; } });
mock.module('../../src/contexts/RecordingStateContext', recordingMock);
mock.module('../../src/components/VirtualizedTranscriptView', virtualMock);
mock.module('../../src/components/MeetingDetails/TranscriptButtonGroup', buttonsMock);
beforeEach(() => { mock.module('../../src/contexts/RecordingStateContext', recordingMock); mock.module('../../src/components/VirtualizedTranscriptView', virtualMock); mock.module('../../src/components/MeetingDetails/TranscriptButtonGroup', buttonsMock); });
afterAll(() => { mock.module('../../src/contexts/RecordingStateContext', () => originalRecording); mock.module('../../src/components/VirtualizedTranscriptView', () => originalVirtualView); mock.module('../../src/components/MeetingDetails/TranscriptButtonGroup', () => originalButtons); });
const { TranscriptPanel } = await import('../../src/components/MeetingDetails/TranscriptPanel');
test('background recording disables historical speaker controls without activating live preview', async () => {
  execute = async command => command === 'get_meeting_speakers' ? [{ name: '甲', segments: 1 }] : { updated: 1, exportWarning: null };
  const props = { transcripts: [], segments: [{ id: 'stored-history', text: '历史发言', timestamp: 0 }], usePagination: true, meetingId: 'history', customPrompt: '', onPromptChange: () => {}, onCopyTranscript: () => {}, onOpenMeetingFolder: async () => {}, isRecording: false };
  backgroundRecording = false;
  act(() => { renderer = create(<TranscriptPanel {...props} />); });
  expect(virtualProps.isRecording).toBe(false); expect(virtualProps.isStopping).toBe(false); expect(virtualProps.speakerEditingDisabled).toBe(false);
  await act(async () => { virtualProps.onEditSpeaker('stored-history'); });
  expect(renderer.root.findAllByType(SpeakerAssignmentDialog)).toHaveLength(1);
  backgroundRecording = true;
  act(() => { renderer.update(<TranscriptPanel {...props} />); });
  expect(buttonProps.isRecording).toBe(true); expect(virtualProps.speakerEditingDisabled).toBe(true);
  expect(virtualProps.isRecording).toBe(false); expect(virtualProps.isPaused).toBe(false); expect(virtualProps.isStopping).toBe(false);
  expect(renderer.root.findByType(SpeakerAssignmentDialog).props.disabled).toBe(true);
  expect(button('保存归属').props.disabled).toBe(true);
  backgroundRecording = false;
});

test('committed assignment closes before pagination removes segment, stays closed after reload and allows second edit', async () => {
  backgroundRecording = false;
  const segment = { id: 'persisted-segment', text: '保留原文', timestamp: 0 };
  let reload!: () => void;
  let refreshes = 0;
  execute = async command => command === 'get_meeting_speakers' ? [{ name: '甲', segments: 1 }] : { updated: 1, exportWarning: null };
  function PaginatedMeeting() {
    const [segments, setSegments] = useState([segment]);
    const refetch = async () => {
      refreshes++;
      setSegments([]);
      await new Promise<void>(resolve => { reload = resolve; });
      setSegments([segment]);
    };
    return <TranscriptPanel transcripts={[]} usePagination segments={segments} meetingId="history" customPrompt="" onPromptChange={() => {}} onCopyTranscript={() => {}} onOpenMeetingFolder={async () => {}} isRecording={false} onRefetchTranscripts={refetch} />;
  }
  act(() => { renderer = create(<PaginatedMeeting />); });
  for (let iteration = 1; iteration <= 2; iteration++) {
    await act(async () => { virtualProps.onEditSpeaker(segment.id); });
    expect(renderer.root.findAllByType(SpeakerAssignmentDialog)).toHaveLength(1);
    act(() => { renderer.root.findByType(SpeakerAssignmentDialog).findByType('select').props.onChange({ target: { value: 'speaker:甲' } }); });
    await act(async () => { button('保存归属').props.onClick(); });
    expect(refreshes).toBe(iteration);
    expect(virtualProps.segments).toEqual([]);
    expect(renderer.root.findAllByType(SpeakerAssignmentDialog)).toHaveLength(0);
    await act(async () => { reload(); });
    expect(virtualProps.segments).toEqual([segment]);
    expect(renderer.root.findAllByType(SpeakerAssignmentDialog)).toHaveLength(0);
    expect(virtualProps.speakerEditingDisabled).toBe(false);
  }
  expect(calls.filter(call => call.command === 'assign_transcript_speaker')).toHaveLength(2);
});

test('refresh rejection after intentional close reports committed save without stale state writes', async () => {
  let rejectRefresh!: (reason: Error) => void;
  let pending!: Promise<void>;
  const completed = mock(() => new Promise<void>((_, reject) => { rejectRefresh = reject; }));
  execute = async () => ({ updated: 1, exportWarning: null });
  act(() => { renderer = create(<Harness id="saved-meeting" complete={completed} />); });
  act(() => { pending = editor.mutate('assign_transcript_speaker', { transcriptId: 'saved-id', speakerName: '甲' }, () => { renderer.unmount(); }); });
  await act(async () => { await Promise.resolve(); });
  expect(completed).toHaveBeenCalledTimes(1);
  await act(async () => { rejectRefresh(new Error('pagination refresh unavailable')); await pending; });
  expect(notify.mock.calls.some((args: any) => args[0] === '说话人已保存，但刷新失败，请重新打开该会议' && args[1].description.includes('pagination refresh unavailable'))).toBe(true);
  expect(calls.map(call => call.command)).toEqual(['assign_transcript_speaker']);
});
