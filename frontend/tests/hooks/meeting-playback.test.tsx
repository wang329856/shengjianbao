import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { MeetingPlaybackController } from '../../src/hooks/useMeetingPlayback';
import type { MeetingTimelineSegment } from '../../src/lib/meeting-playback';

const originalApi = { ...await import('../../src/lib/meeting-playback-api') };
let resolveAudio: (id: string) => Promise<{ path: string; fileName: string } | null>;
let getTimeline: (id: string) => Promise<MeetingTimelineSegment[]>;
const calls: string[] = [];
const mockedApi = () => ({ meetingPlaybackApi: {
  resolveAudio: (id: string) => { calls.push(`audio:${id}`); return resolveAudio(id); },
  getTimeline: (id: string) => { calls.push(`timeline:${id}`); return getTimeline(id); },
  fileSource: (path: string) => `asset://${path}`,
} });
mock.module('../../src/lib/meeting-playback-api', mockedApi);
const { useMeetingPlayback } = await import('../../src/hooks/useMeetingPlayback');
const { MeetingAudioPlayer } = await import('../../src/components/MeetingDetails/MeetingAudioPlayer');

class FakeMedia extends EventTarget {
  currentTime = 0;
  duration = 60;
  readyState = 1;
  playbackRate = 1;
  paused = true;
  error: { code: number } | null = null;
  pauseCalls = 0;
  loadCalls = 0;
  playCalls = 0;
  nextPlay: Promise<void> | null = null;
  play() {
    this.playCalls++;
    this.paused = false;
    this.dispatchEvent(new Event('play'));
    return this.nextPlay ?? Promise.resolve();
  }
  pause() { this.pauseCalls++; this.paused = true; this.dispatchEvent(new Event('pause')); }
  load() { this.loadCalls++; }
  removeAttribute() {}
  emit(event: string) { this.dispatchEvent(new Event(event)); }
}
let media: FakeMedia;
let renderer: ReactTestRenderer | undefined;
let playback: MeetingPlaybackController;
function Harness({ id, disabled = false }: { id: string; disabled?: boolean }) {
  playback = useMeetingPlayback(id, disabled);
  return <MeetingAudioPlayer playback={playback} follow={true} onFollowChange={() => {}} />;
}
async function show(id = 'a', disabled = false) {
  await act(async () => {
    if (renderer) renderer.update(<Harness id={id} disabled={disabled} />);
    else renderer = create(<Harness id={id} disabled={disabled} />, { createNodeMock: element => element.type === 'audio' ? media : null });
  });
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
beforeEach(() => {
  mock.module('../../src/lib/meeting-playback-api', mockedApi);
  media = new FakeMedia();
  calls.length = 0;
  resolveAudio = async id => ({ path: `${id}/audio.wav`, fileName: 'audio.wav' });
  getTimeline = async () => [{ id: 'first', start: 1, end: 3 }, { id: 'second', start: 5, end: 7 }, { id: 'unknown', start: null, end: null }];
});
afterEach(() => { act(() => renderer?.unmount()); renderer = undefined; });
afterAll(() => mock.module('../../src/lib/meeting-playback-api', () => originalApi));

test('real audio element source streams through asset URL; paused seeks, segment autoplay, rate and exclusive ends', async () => {
  await show();
  expect(renderer!.root.findByType('audio').props['data-meeting-audio']).toBe(true);
  expect(renderer!.root.findByType('audio').props.src).toBe('asset://a/audio.wav');
  expect(calls).toEqual(['timeline:a', 'audio:a']);
  const reload = playback.reloadTimeline;
  await act(async () => { await playback.seekTo(2); });
  expect(media.currentTime).toBe(2); expect(media.playCalls).toBe(0);
  expect(playback.activeSegmentId).toBe('first');
  await act(async () => { await playback.seekSegment('second'); });
  expect(media.currentTime).toBe(5); expect(playback.isPlaying).toBe(true);
  act(() => { playback.setRate(1.5); media.currentTime = 7; media.emit('timeupdate'); });
  expect(media.playbackRate).toBe(1.5); expect(playback.activeSegmentId).toBeNull();
  expect(playback.reloadTimeline).toBe(reload);
  await act(async () => { await playback.seekSegment('unknown'); });
  expect(media.currentTime).toBe(7);
  act(() => playback.pause());
  expect(media.paused).toBe(true); expect(playback.isPlaying).toBe(false);
});

test('rapid pre-metadata seeks retain only latest position and preserve pause intent', async () => {
  media.readyState = 0;
  await show();
  await act(async () => { await playback.seekTo(10, true); await playback.seekTo(20, false); await playback.seekTo(25); });
  expect(media.paused).toBe(true);
  act(() => { media.readyState = 1; media.emit('loadedmetadata'); });
  expect(media.currentTime).toBe(25); expect(playback.currentTime).toBe(25);
  expect(playback.isPlaying).toBe(false);
});

test('pause invalidates a pending play and its late completion cannot restart playback', async () => {
  await show();
  const pending = deferred<void>(); media.nextPlay = pending.promise;
  let playing!: Promise<void>;
  act(() => { playing = playback.play(); });
  act(() => playback.pause());
  await act(async () => { media.paused = false; pending.resolve(); await playing; });
  expect(media.paused).toBe(true); expect(playback.isPlaying).toBe(false);
});

test('late completion of an earlier seek never pauses a newer seek autoplay', async () => {
  await show();
  const earlier = deferred<void>(); media.nextPlay = earlier.promise;
  let first!: Promise<void>;
  act(() => { first = playback.seekTo(2, true); });
  media.nextPlay = null;
  await act(async () => { await playback.seekTo(6, true); });
  await act(async () => { earlier.resolve(); await first; });
  expect(media.currentTime).toBe(6); expect(media.paused).toBe(false);
  expect(playback.isPlaying).toBe(true); expect(playback.activeSegmentId).toBe('second');
});

test('meeting switch invalidates late audio, timeline, and pending play; unmount releases media', async () => {
  const audioA = deferred<{ path: string; fileName: string }>();
  const timelineA = deferred<MeetingTimelineSegment[]>();
  resolveAudio = id => id === 'a' ? audioA.promise : Promise.resolve({ path: `${id}/audio.wav`, fileName: 'audio.wav' });
  getTimeline = id => id === 'a' ? timelineA.promise : Promise.resolve([{ id: 'b-row', start: 4, end: 8 }]);
  await show('a'); await show('b');
  await act(async () => { audioA.resolve({ path: 'a/audio.wav', fileName: 'audio.wav' }); timelineA.resolve([{ id: 'a-row', start: 0, end: 9 }]); });
  expect(playback.src).toBe('asset://b/audio.wav'); expect(playback.timeline[0].id).toBe('b-row');
  const pending = deferred<void>(); media.nextPlay = pending.promise;
  let playing!: Promise<void>;
  act(() => { playing = playback.play(); });
  await show('c');
  await act(async () => { pending.resolve(); await playing; });
  expect(media.paused).toBe(true); expect(playback.isPlaying).toBe(false);
  const pauses = media.pauseCalls;
  act(() => { renderer!.unmount(); renderer = undefined; });
  expect(media.pauseCalls).toBeGreaterThan(pauses); expect(media.loadCalls).toBeGreaterThan(0);
});

test('recording disables playback and reenabling never auto resumes', async () => {
  await show();
  await act(async () => { await playback.play(); });
  expect(playback.isPlaying).toBe(true);
  await show('a', true);
  expect(media.paused).toBe(true);
  const plays = media.playCalls;
  await act(async () => { await playback.play(); await playback.seekSegment('second'); });
  expect(media.playCalls).toBe(plays);
  await show('a', false);
  expect(media.paused).toBe(true); expect(media.playCalls).toBe(plays);
});

test('timeline reload uses newest response without refetching audio', async () => {
  await show();
  const first = deferred<MeetingTimelineSegment[]>(); const last = deferred<MeetingTimelineSegment[]>();
  let count = 0; getTimeline = () => (++count === 1 ? first.promise : last.promise);
  let one!: Promise<void>; let two!: Promise<void>;
  act(() => { one = playback.reloadTimeline(); two = playback.reloadTimeline(); });
  await act(async () => { last.resolve([{ id: 'latest', start: 2, end: 5 }]); await two; });
  await act(async () => { first.resolve([{ id: 'stale', start: 1, end: 4 }]); await one; });
  expect(playback.timeline[0].id).toBe('latest');
  expect(calls.filter(call => call.startsWith('audio:'))).toHaveLength(1);
});

test('missing recordings and read errors leave a truthful Chinese player state', async () => {
  resolveAudio = async () => null;
  await show();
  expect(playback.src).toBeNull(); expect(playback.error).toBeNull();
  expect(JSON.stringify(renderer!.toJSON())).toContain('暂无录音文件');
  resolveAudio = async () => { throw new Error('权限不足'); };
  await show('b');
  expect(playback.error).toContain('权限不足');
  resolveAudio = async id => ({ path: `${id}/audio.wav`, fileName: 'audio.wav' });
  await show('c');
  act(() => { media.error = { code: 2 }; media.emit('error'); });
  expect(playback.error).toContain('移动或删除');
});

test('playing media clock drives highlighting between native timeupdate events', async () => {
  await show();
  await act(async () => { await playback.play(); });
  await act(async () => { media.currentTime = 5.5; await new Promise(resolve => setTimeout(resolve, 130)); });
  expect(playback.currentTime).toBe(5.5); expect(playback.activeSegmentId).toBe('second');
});
