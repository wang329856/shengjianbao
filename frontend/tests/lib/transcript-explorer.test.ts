import { expect, test } from 'bun:test';
import { filterTranscriptSegments, highlightTranscriptText, transcriptSpeakers } from '../../src/lib/transcript-explorer';

const segments = [
  { id: '1', timestamp: 0, text: '预算 [A+B]，预算需要复核。', speaker: '张老师' },
  { id: '2', timestamp: 4, text: 'Qwen 与 qwen 的测试', speaker: '李同学' },
  { id: '3', timestamp: 8, text: '预算待定', speaker: null },
];
test('search combines literal, case-insensitive text with speaker and unassigned filters', () => {
  expect(filterTranscriptSegments(segments, ' 预算 ', null).map(s => s.id)).toEqual(['1', '3']);
  expect(filterTranscriptSegments(segments, 'qWEN', '李同学').map(s => s.id)).toEqual(['2']);
  expect(filterTranscriptSegments(segments, '预算', '').map(s => s.id)).toEqual(['3']);
  expect(filterTranscriptSegments(segments, '[A+B]', null).map(s => s.id)).toEqual(['1']);
  expect(filterTranscriptSegments(segments, '预算', '李同学')).toEqual([]);
  expect(transcriptSpeakers(segments)).toEqual([{ name: '张老师', count: 1 }, { name: '李同学', count: 1 }, { name: '', count: 1 }]);
});
test('highlights all literal occurrences without changing text or treating markup as HTML', () => {
  for (const [text, query] of [['预算 [A+B]，预算', '预算'], ['<b>[A+B]</b>', '[A+B]'], ['Qwen qwen', 'qWEN'], ['a\\b', '\\'], ['原文', '']]) {
    const parts = highlightTranscriptText(text, query);
    expect(parts.map(p => p.text).join('')).toBe(text);
  }
  expect(highlightTranscriptText('Qwen qwen', 'qWEN').filter(p => p.match).length).toBe(2);
  expect(highlightTranscriptText('预算 [A+B]，预算', '[A+B]').filter(p => p.match).map(p => p.text)).toEqual(['[A+B]']);
});
