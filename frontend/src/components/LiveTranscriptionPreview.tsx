'use client';
import { useEffect, useReducer, useRef } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { toast } from 'sonner';

export interface PreviewState { sessionId: string | null; revision: number; text: string; fixed?:string; }
export const EMPTY_PREVIEW: PreviewState = { sessionId: null, revision: 0, text: '' };
export function reducePreview(state: PreviewState, event: unknown): PreviewState {
  if (event === null) return EMPTY_PREVIEW;
  if (!event || typeof event !== 'object') return state;
  const value = event as Record<string, unknown>;
  if (typeof value.sessionId !== 'string' || !value.sessionId || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1 || typeof value.text !== 'string' || value.text.length > 100_000 || typeof value.kind !== 'string' || !['start', 'clear', 'partial'].includes(value.kind)) return state;
  if (state.sessionId === value.sessionId && value.revision <= state.revision) return state;
  if (state.sessionId && state.sessionId !== value.sessionId && value.kind !== 'start') return state;
  // Empty token packets are transport progress, not an instruction to remove
  // the visible paragraph. Only explicit lifecycle events clear the preview.
  const fixed = typeof value.fixed==='string' && value.fixed && value.kind==='partial' && value.text.startsWith(value.fixed) ? value.fixed : '';
  return { sessionId: value.sessionId, revision: value.revision, text: value.kind === 'partial' ? value.text || state.text : '', ...(fixed ? {fixed} : {}) };
}

/** Ephemeral only: never feeds saved transcripts, clipboard or summaries. */
export function LiveTranscriptionPreview({ active, paused, suspendScroll = false }: { active: boolean; paused: boolean; suspendScroll?: boolean }) {
  const [preview, dispatch] = useReducer(reducePreview, EMPTY_PREVIEW);
  const enabled = useRef(active && !paused);
  enabled.current = active && !paused;
  const element = useRef<HTMLDivElement>(null);
  const sticky = useRef(true);
  useEffect(() => { if (!active || paused) dispatch(null); }, [active, paused]);
  useEffect(() => {
    let disposed = false;
    const listeners: UnlistenFn[] = [];
    const add = async (event: string, callback: (payload: unknown) => void) => {
      const unlisten = await listen(event, event => callback(event.payload));
      if (disposed) unlisten(); else listeners.push(unlisten);
    };
    void Promise.all([
      add('transcription-preview', payload => { if (enabled.current) dispatch(payload); }),
      add('transcription-preview-warning', () => { if (enabled.current) toast.warning('增量预览暂不可用，正式转写仍会继续。'); }),
    ]).catch(() => { /* A browser-only render has no desktop event transport. */ });
    return () => { disposed = true; listeners.forEach(unlisten => unlisten()); };
  }, []);
  useEffect(() => {
    const container = element.current?.closest('[data-transcript-scroll]');
    if (!(container instanceof HTMLElement)) return;
    const onScroll = () => { sticky.current = container.scrollHeight - container.scrollTop - container.clientHeight < 160; };
    container.addEventListener('scroll', onScroll, { passive: true });
    if (!suspendScroll && sticky.current && preview.text && container.scrollHeight - container.scrollTop - container.clientHeight < Math.max(160, element.current?.offsetHeight ?? 0)) container.scrollTop = container.scrollHeight;
    return () => container.removeEventListener('scroll', onScroll);
  }, [preview.text, suspendScroll]);
  if (!active || paused || !preview.text) return null;
  return <div ref={element} data-testid="live-transcription-preview" className="my-3 rounded-2xl border border-primary/35 bg-accent/55 p-3.5 shadow-sm backdrop-blur-md">
    <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-primary">
      <span className="h-2 w-2 rounded-full bg-primary animate-pulse" aria-hidden="true" />
      增量预览 · 识别中，文字可能修订
    </p>
    <p className="whitespace-pre-wrap text-base leading-relaxed text-foreground" aria-live="polite">{preview.fixed ? <><strong>{preview.fixed}</strong>{preview.text.slice(preview.fixed.length)}</> : preview.text}</p>
  </div>;
}
