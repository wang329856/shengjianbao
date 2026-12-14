import type { Transcript } from '@/types';

export interface RecordingTranscript {
  id: string;
  text: string;
  speaker?: string | null;
  display_time: string;
  sequence_id: number;
  audio_start_time: number;
  audio_end_time: number;
  duration: number;
  confidence: number;
}

export function mergeRecordingSnapshot(current: Transcript[], snapshot: RecordingTranscript[]): Transcript[] {
  const sequences = new Set(snapshot.map(segment => segment.sequence_id));
  return [...snapshot.map(segment => ({
    ...segment, timestamp: segment.display_time, chunk_start_time: segment.audio_start_time, is_partial: false,
  })), ...current.filter(segment => !sequences.has(segment.sequence_id!))];
}

let pendingEdit: Promise<void> = Promise.resolve();

export function queueRecordingEdit(edit: () => Promise<void>): Promise<void> {
  const next = pendingEdit.catch(() => undefined).then(edit);
  pendingEdit = next;
  return next;
}

export async function waitForRecordingEdit() {
  const edit = pendingEdit;
  try { await edit; }
  finally { if (edit === pendingEdit) pendingEdit = Promise.resolve(); }
}
