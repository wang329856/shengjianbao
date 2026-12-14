import { expect, test } from 'bun:test';
import { buildPlaybackTimeline, findActiveSegmentId, formatPlaybackTime } from '../../src/lib/meeting-playback';

test('missing timestamps never fabricate zero and explicit gaps stay unhighlighted', () => {
  const timeline = buildPlaybackTimeline([
    { id: 'unknown', start: null, end: null }, { id: 'a', start: 2, end: 4 },
    { id: 'b', start: 6, end: null }, { id: 'c', start: 9, end: 10 },
  ]);
  expect(findActiveSegmentId(timeline, 0)).toBeNull();
  expect(findActiveSegmentId(timeline, 2)).toBe('a');
  expect(findActiveSegmentId(timeline, 4)).toBeNull();
  expect(findActiveSegmentId(timeline, 5.999)).toBeNull();
  expect(findActiveSegmentId(timeline, 8.999)).toBe('b');
  expect(findActiveSegmentId(timeline, 9)).toBe('c');
  expect(findActiveSegmentId(timeline, 10)).toBeNull();
});

test('latest matching known start wins overlaps and stable equal starts', () => {
  const timeline = buildPlaybackTimeline([
    { id: 'long', start: 1, end: 20 }, { id: 'short', start: 3, end: 5 },
    { id: 'equal-first', start: 8, end: null }, { id: 'equal-last', start: 8, end: 9 },
  ]);
  expect(findActiveSegmentId(timeline, 4)).toBe('short');
  expect(findActiveSegmentId(timeline, 5)).toBe('long');
  expect(findActiveSegmentId(timeline, 8)).toBe('equal-last');
  expect(findActiveSegmentId(timeline, 9)).toBe('long');
  expect(findActiveSegmentId(timeline, 20)).toBeNull();
});

test('invalid and unknown times are excluded; missing final end may continue', () => {
  const timeline = buildPlaybackTimeline([
    { id: 'negative', start: -1, end: 2 }, { id: 'infinite', start: Infinity, end: null },
    { id: 'bad-end', start: 1, end: NaN }, { id: 'last', start: 3, end: null },
  ]);
  expect(findActiveSegmentId(timeline, 1)).toBeNull();
  expect(findActiveSegmentId(timeline, 2)).toBeNull();
  expect(findActiveSegmentId(timeline, 100)).toBe('last');
  expect(findActiveSegmentId(timeline, NaN)).toBeNull();
  expect(findActiveSegmentId(timeline, -1)).toBeNull();
  expect(formatPlaybackTime(3661.9)).toBe('1:01:01');
});

test('binary search handles a complete long meeting time table', () => {
  const timeline = buildPlaybackTimeline(Array.from({ length: 10000 }, (_, index) => ({ id: String(index), start: index * 2, end: index * 2 + 1 })));
  expect(findActiveSegmentId(timeline, 18998.5)).toBe('9499');
  expect(findActiveSegmentId(timeline, 18999)).toBeNull();
});
