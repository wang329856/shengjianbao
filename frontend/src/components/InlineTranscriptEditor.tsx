'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { canSplitAt, displayTranscriptText, preserveTranscriptLineEndings, rawCursorOffset } from './MeetingDetails/transcript-edit-api';

export interface InlineTranscriptChange {
  id: string;
  expectedText: string;
  text: string;
  splitAt?: number;
}

export function InlineTranscriptEditor({ id, text, disabled, onSave, onEditingChange, highlight }: {
  id: string;
  text: string;
  disabled?: boolean;
  onSave: (change: InlineTranscriptChange) => Promise<void>;
  onEditingChange?: (editing: boolean) => void;
  highlight?: ReactNode;
}) {
  const [draft, setDraft] = useState(text);
  const [base, setBase] = useState(text);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textarea = useRef<HTMLTextAreaElement>(null);
  const lock = useRef(false);
  const cancelling = useRef(false);
  const editingChangeRef = useRef(onEditingChange);
  const owner = useRef(id);
  const alive = useRef(true);
  const focused = useRef(false);
  owner.current = id;
  editingChangeRef.current = onEditingChange;
  const active = editing || busy;
  useLayoutEffect(() => {
    const input = textarea.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
  }, [draft, active]);
  useLayoutEffect(() => {
    if (!active) { setDraft(text); setBase(text); }
  }, [text, active]);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; editingChangeRef.current?.(false); }; }, []);
  const begin = () => {
    if (disabled) return;
    setEditing(true);
    setError('');
    onEditingChange?.(true);
  };
  const finish = () => { setEditing(false); onEditingChange?.(false); };
  const save = async (split = false) => {
    if (lock.current || disabled) return;
    const input = textarea.current;
    if (!input) return;
    const splitAt = split ? rawCursorOffset(draft, input.selectionStart) : undefined;
    if (split && (!canSplitAt(draft, splitAt!) || input.selectionStart !== input.selectionEnd)) {
      setError('请将光标放在段落中间，两侧都须有文字。');
      return;
    }
    if (!draft.trim()) { setError('段落不能为空。'); return; }
    if (!split && draft === base) { finish(); return; }
    lock.current = true;
    setBusy(true);
    setError('');
    const selection = { start: input.selectionStart, end: input.selectionEnd };
    try {
      await onSave({ id, expectedText: base, text: draft, splitAt });
      if (!alive.current || owner.current !== id) return;
      setBase(draft);
      if (split) {
        setDraft(draft.slice(0, splitAt));
        setBase(draft.slice(0, splitAt));
      }
      if (input.isConnected && focused.current) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(selection.start, selection.end);
      } else finish();
    } catch (reason) {
      if (!alive.current) return;
      const message = String(reason);
      setError(message);
      toast.error('保存失败，修改仍保留在原处', { description: message });
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  return <div className="min-w-0">
    {highlight && !active && <button type="button" disabled={disabled} className="w-full whitespace-pre-wrap break-words text-left text-base leading-relaxed text-foreground" onClick={() => { begin(); requestAnimationFrame(() => textarea.current?.focus({ preventScroll: true })); }}>{highlight}</button>}
    <textarea ref={textarea} aria-label="直接编辑转写" aria-busy={busy} data-transcript-editing={active} readOnly={disabled || busy}
      hidden={!!highlight && !active}
      rows={1} value={displayTranscriptText(active ? draft : text)}
      className={`${highlight && !active ? 'hidden' : 'block'} w-full resize-none overflow-hidden rounded-xl border p-1.5 text-base leading-relaxed text-foreground whitespace-pre-wrap break-words bg-transparent transition-colors ${active ? 'border-primary/60 bg-card/85 focus:outline-none focus:ring-2 focus:ring-ring/50' : 'border-transparent hover:border-border/80'}`}
      onFocus={() => { focused.current = true; cancelling.current = false; begin(); }}
      onChange={event => setDraft(preserveTranscriptLineEndings(draft, event.target.value))}
      onBlur={event => { focused.current = false; if (!cancelling.current && !event.currentTarget.parentElement?.contains(event.relatedTarget as Node)) void save(); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter' && event.altKey) { event.preventDefault(); void save(true); }
        else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save(); }
        else if (event.key === 'Escape' && !busy) { event.preventDefault(); cancelling.current = true; setDraft(text); setBase(text); finish(); textarea.current?.blur(); }
      }} />
    {active && <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>{busy ? '正在保存…' : 'Alt+Enter 分段 · Ctrl+S 保存 · Esc 取消'}</span>
      <button type="button" disabled={disabled || busy} onMouseDown={event => event.preventDefault()} onClick={() => void save()} className="rounded-md bg-primary/12 px-2 py-0.5 font-medium text-primary hover:bg-primary/20 disabled:opacity-50">保存</button>
      <button type="button" disabled={disabled || busy} onMouseDown={event => event.preventDefault()} onClick={() => void save(true)} className="rounded-md bg-secondary px-2 py-0.5 font-medium text-secondary-foreground hover:bg-secondary/80 disabled:opacity-50">光标处分段</button>
      <span title="快捷分段使用文字比例估算音频分界，不代表逐字对齐">分段时间为估算</span>
    </div>}
    {error && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}
  </div>;
}
