'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { PaginatedTranscriptsResponse, TranscriptSegmentData } from '../types';

const EMPTY: TranscriptSegmentData[] = [];

/** Load all pages only when the user opens Find. Requests belong to one meeting and revision. */
export function useTranscriptExplorer(meetingId: string, enabled: boolean) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ meetingId: '', segments: EMPTY, total: 0, loading: false, error: '' });
  const owner = useRef({ meetingId, enabled });
  owner.current = { meetingId, enabled };
  const reload = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!enabled || !meetingId) return;
    let cancelled = false;
    const valid = () => !cancelled && owner.current.meetingId === meetingId && owner.current.enabled;
    setState(previous => ({ meetingId, segments: previous.meetingId === meetingId ? previous.segments : [], total: previous.meetingId === meetingId ? previous.total : 0, loading: true, error: '' }));
    void (async () => {
      let offset = 0;
      let segments: TranscriptSegmentData[] = [];
      try {
        for (;;) {
          const page = await invoke<PaginatedTranscriptsResponse>('api_get_meeting_transcripts', { meetingId, limit: 500, offset });
          if (!valid()) return;
          if (page.has_more && page.transcripts.length === 0) throw new Error('读取未完成，请重试');
          segments = [...segments, ...page.transcripts.map(row => ({
            id: row.id, text: row.text, speaker: row.speaker,
            sourceId: (row.recognition as {sourceId?:string}|null)?.sourceId,
            timestamp: row.audio_start_time ?? 0, endTime: row.audio_end_time, confidence: row.confidence,
          }))];
          const loaded = segments;
          setState(previous => ({ meetingId, segments: page.has_more && previous.segments.length > loaded.length ? previous.segments : loaded, total: page.total_count, loading: page.has_more, error: '' }));
          if (!page.has_more) break;
          offset += page.transcripts.length;
        }
      } catch (error) {
        if (valid()) setState(previous => ({ ...previous, loading: false, error: String(error) }));
      }
    })();
    return () => { cancelled = true; };
  }, [meetingId, enabled, revision]);

  const current = state.meetingId === meetingId && enabled;
  return {
    segments: current ? state.segments : EMPTY,
    total: current ? state.total : 0,
    loading: enabled && (!current || state.loading),
    error: current ? state.error : '',
    reload,
  };
}
