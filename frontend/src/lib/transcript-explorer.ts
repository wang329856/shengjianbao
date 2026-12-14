import type { TranscriptSegmentData } from '../types';

/** Literal matching: punctuation and regular-expression characters are ordinary text. */
export function filterTranscriptSegments(segments: TranscriptSegmentData[], query: string, speaker: string | null) {
  const needle = query.trim().toLocaleLowerCase();
  return segments.filter(segment =>
    (speaker === null || (segment.speaker || '') === speaker)
    && (!needle || segment.text.toLocaleLowerCase().includes(needle)));
}

export function transcriptSpeakers(segments: TranscriptSegmentData[]) {
  const counts = new Map<string, number>();
  for (const segment of segments) {
    const name = segment.speaker || '';
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count }));
}

export function highlightTranscriptText(text: string, query: string): { text: string; match: boolean }[] {
  const needle = query.trim();
  if (!needle) return [{ text, match: false }];
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const pieces: { text: string; match: boolean }[] = [];
  let cursor = 0;
  for (const found of text.matchAll(pattern)) {
    const index = found.index!;
    if (index > cursor) pieces.push({ text: text.slice(cursor, index), match: false });
    pieces.push({ text: found[0], match: true });
    cursor = index + found[0].length;
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor), match: false });
  return pieces;
}
