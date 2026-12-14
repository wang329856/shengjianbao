import { expect, test } from 'bun:test';
import {
  canSplitAt, displayTranscriptText, estimateSplitTime, preserveTranscriptLineEndings, rawCursorOffset,
  type EditableTranscript,
} from '../../src/components/MeetingDetails/transcript-edit-api';

const segment: EditableTranscript = { id: 'stored-1', text: '甲😀乙', speaker: null, audioStartTime: 10, audioEndTime: 18 };

test('textarea display normalizes only line separators and retains whitespace and emoji', () => {
  expect(displayTranscriptText(' \t甲\r\n😀\r乙\n  ')).toBe(' \t甲\n😀\n乙\n  ');
});

test('raw cursor maps CRLF display offsets in UTF16 units without rounding emoji boundaries', () => {
  const text = 'A\r\n😀\r\nB';
  expect(Array.from({ length: 7 }, (_, offset) => rawCursorOffset(text, offset))).toEqual([0, 1, 3, 4, 5, 7, 8]);
  expect(canSplitAt(text, rawCursorOffset(text, 3))).toBe(false); // Inside the emoji surrogate pair.
  expect(canSplitAt(text, rawCursorOffset(text, 4))).toBe(true);
  const offset = rawCursorOffset(text, 4);
  expect(text.slice(0, offset)).toBe('A\r\n😀');
  expect(text.slice(0, offset) + text.slice(offset)).toBe(text);
});

test('unchanged display and local edits preserve original mixed line endings and outer whitespace', () => {
  const original = ' \t甲\r\n乙\r丙\n丁  ';
  expect(preserveTranscriptLineEndings(original, displayTranscriptText(original))).toBe(original);
  expect(preserveTranscriptLineEndings(original, ' \t甲\n乙改\n丙\n丁  ')).toBe(' \t甲\r\n乙改\r丙\n丁  ');
  expect(preserveTranscriptLineEndings('甲\r\n乙\r\n丙', '甲\n丙')).toBe('甲\r\n丙');
  expect(preserveTranscriptLineEndings('甲\r\n乙', '甲\n新增\n乙')).toBe('甲\r\n新增\r\n乙');
  expect(preserveTranscriptLineEndings('甲😀乙', '甲😀\n乙')).toBe('甲😀\n乙');
});

test('split validation rejects empty sides, invalid offsets and surrogate boundaries', () => {
  for (const cursor of [0, 4, -1, 1.5, NaN, 2]) expect(canSplitAt('甲😀乙', cursor)).toBe(false);
  expect(canSplitAt('甲😀乙', 1)).toBe(true);
  expect(canSplitAt('甲😀乙', 3)).toBe(true);
  expect(canSplitAt('  \n甲', 2)).toBe(false);
  expect(canSplitAt('甲\n  ', 2)).toBe(false);
});

test('estimated times use raw UTF16 offset and remain unknown without valid outer bounds', () => {
  expect(estimateSplitTime(segment.text, 3, segment)).toBe('16.000');
  expect(estimateSplitTime(segment.text, 2, segment)).toBe('');
  for (const bounds of [
    { audioStartTime: null, audioEndTime: 18 }, { audioStartTime: 10, audioEndTime: null },
    { audioStartTime: -1, audioEndTime: 18 }, { audioStartTime: 10, audioEndTime: 10 },
    { audioStartTime: 10, audioEndTime: Infinity }, { audioStartTime: NaN, audioEndTime: 18 },
  ]) expect(estimateSplitTime(segment.text, 3, { ...segment, ...bounds })).toBe('');
});
