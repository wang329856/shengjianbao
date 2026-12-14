import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { PaginatedTranscriptsResponse } from '../../src/types';
const originalCore = { ...await import('@tauri-apps/api/core') };
let read: (args: { meetingId: string; offset: number; limit: number }) => Promise<PaginatedTranscriptsResponse>;
const mockCore = () => ({ ...originalCore, invoke: (_command: string, args: any) => read(args) });
mock.module('@tauri-apps/api/core', mockCore);
const { useTranscriptExplorer } = await import('../../src/hooks/useTranscriptExplorer');
let explorer: ReturnType<typeof useTranscriptExplorer>;
let renderer: ReactTestRenderer | undefined;
function Harness({ id, enabled }: { id: string; enabled: boolean }) { explorer = useTranscriptExplorer(id, enabled); return null; }
async function show(id: string, enabled = true) {
  await act(async () => { if (renderer) renderer.update(<Harness id={id} enabled={enabled} />); else renderer = create(<Harness id={id} enabled={enabled} />); });
}
const page = (ids: string[], more = false): PaginatedTranscriptsResponse => ({
  transcripts: ids.map(id => ({ id, timestamp: '', text: `预算${id}`, audio_start_time: undefined })), total_count: more ? 501 : ids.length, has_more: more,
});
const deferred = () => { let resolve!: (page: PaginatedTranscriptsResponse) => void; const promise = new Promise<PaginatedTranscriptsResponse>(yes => { resolve = yes; }); return { promise, resolve }; };
beforeEach(() => mock.module('@tauri-apps/api/core', mockCore));
afterEach(() => { act(() => renderer?.unmount()); renderer = undefined; });
afterAll(() => mock.module('@tauri-apps/api/core', () => originalCore));

test('closed explorer does not read; opening searches beyond the first 500 rows', async () => {
  const offsets: number[] = [];
  read = async args => { offsets.push(args.offset); return args.offset === 0 ? page(Array.from({ length: 500 }, (_, i) => String(i)), true) : page(['late']); };
  await show('a', false); expect(offsets).toEqual([]);
  await show('a'); expect(offsets).toEqual([0, 500]);
  expect(explorer.segments.length).toBe(501); expect(explorer.segments[500].id).toBe('late'); expect(explorer.loading).toBe(false);
});
test('old meeting responses cannot replace the new meeting or resurrect a closed search', async () => {
  const old = deferred();
  read = args => args.meetingId === 'a' ? old.promise : Promise.resolve(page(['b']));
  await show('a'); await show('b');
  await act(async () => old.resolve(page(['a'])));
  expect(explorer.segments.map(s => s.id)).toEqual(['b']);
  await show('b', false); expect(explorer.segments).toEqual([]);
});
test('retry refreshes edits and invalidates earlier same-meeting responses', async () => {
  const old = deferred(); let calls = 0;
  read = async () => ++calls === 1 ? old.promise : page(['corrected']);
  await show('a'); await act(async () => explorer.reload());
  await act(async () => old.resolve(page(['obsolete'])));
  expect(explorer.segments.map(s => s.id)).toEqual(['corrected']);
});
test('incomplete reads show an error and can retry instead of claiming no matches', async () => {
  read = async () => { throw new Error('disk unavailable'); };
  await show('a'); expect(explorer.error).toContain('disk unavailable'); expect(explorer.loading).toBe(false);
  read = async () => page(['recovered']);
  await act(async () => explorer.reload()); expect(explorer.error).toBe(''); expect(explorer.segments[0].id).toBe('recovered');
});
test('an empty intermediate page cannot loop forever', async () => {
  read = async () => page([], true);
  await show('a'); expect(explorer.error).toContain('读取未完成'); expect(explorer.loading).toBe(false);
});
