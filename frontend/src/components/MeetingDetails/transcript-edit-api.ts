import { invoke } from '@tauri-apps/api/core';
export const invokeTranscriptEdit = <T,>(command: string, args: Record<string, unknown>) => invoke<T>(command, args);

export interface EditableTranscript {
  recognition?: string | null;
  id: string;
  text: string;
  speaker: string | null;
  audioStartTime: number | null;
  audioEndTime: number | null;
}
export interface TranscriptEditContext { segment: EditableTranscript; next: EditableTranscript | null }
export interface TranscriptEditResult { updated: number; exportWarning: string | null }

export const displayTranscriptText = (text: string) => text.replace(/\r\n?/g, '\n');
export function rawCursorOffset(text: string, displayOffset: number): number {
  let raw = 0, displayed = 0;
  while (raw < text.length && displayed < displayOffset) {
    raw += text[raw] === '\r' && text[raw + 1] === '\n' ? 2 : 1;
    displayed++;
  }
  return raw;
}
/** Preserve untouched line separators when textarea normalizes them for display. */
export function preserveTranscriptLineEndings(previous: string, nextDisplay: string): string {
  const displayed = displayTranscriptText(previous);
  if (displayed === nextDisplay) return previous;
  let prefix = 0, suffix = 0;
  while (prefix < displayed.length && prefix < nextDisplay.length && displayed[prefix] === nextDisplay[prefix]) prefix++;
  while (suffix < displayed.length - prefix && suffix < nextDisplay.length - prefix && displayed[displayed.length - 1 - suffix] === nextDisplay[nextDisplay.length - 1 - suffix]) suffix++;
  const newline = previous.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  return previous.slice(0, rawCursorOffset(previous, prefix))
    + nextDisplay.slice(prefix, nextDisplay.length - suffix).replace(/\n/g, newline)
    + previous.slice(rawCursorOffset(previous, displayed.length - suffix));
}

export function canSplitAt(text: string, cursor: number): boolean {
  if (!Number.isInteger(cursor) || cursor <= 0 || cursor >= text.length) return false;
  const before = text.charCodeAt(cursor - 1), after = text.charCodeAt(cursor);
  if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) return false;
  return !!text.slice(0, cursor).trim() && !!text.slice(cursor).trim();
}
export function estimateSplitTime(text: string, cursor: number, segment: EditableTranscript): string {
  const { audioStartTime: start, audioEndTime: end } = segment;
  if (!canSplitAt(text, cursor) || start === null || end === null || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) return '';
  if (segment.recognition && segment.text===text) {
    try {
      const data=JSON.parse(segment.recognition);
      if (Array.isArray(data?.words) && typeof data.raw==='string') {
        const words=data.words.filter((word:{start:number;end:number})=>word.start>=start && word.end<=end);
        if (words.map((word:{text:string})=>word.text).join('')===text) {
          let position=0;
          for (const word of words) {
            position+=word.text.length;
            if (position===cursor && Number.isFinite(word.end) && word.end>start && word.end<end) return word.end.toFixed(3);
          }
        }
      }
    } catch {}
  }
  return (start + (end - start) * cursor / text.length).toFixed(3);
}
