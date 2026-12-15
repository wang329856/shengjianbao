'use client';
import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { canSplitAt, estimateSplitTime, displayTranscriptText, rawCursorOffset, preserveTranscriptLineEndings, invokeTranscriptEdit as invoke, type TranscriptEditContext, type TranscriptEditResult } from './transcript-edit-api';

export function TranscriptEditDialog({ meetingId, transcriptId, disabled, playbackTime, onClose, onComplete, onEdited }: {
  meetingId: string; transcriptId: string; disabled: boolean; playbackTime: number | null;
  onClose: () => void; onComplete: () => Promise<void>;
  onEdited?: (original:string,text:string)=>void;
}) {
  const [context, setContext] = useState<TranscriptEditContext | null>(null);
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const [splitTime, setSplitTime] = useState('');
  const [manualTime, setManualTime] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [discard, setDiscard] = useState(false);
  const [merge, setMerge] = useState(false);
  const [mergeSpeaker, setMergeSpeaker] = useState('');
  const live = useRef(true), lock = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    live.current = true;
    let disposed = false;
    invoke<TranscriptEditContext>('get_transcript_edit_context', { meetingId, transcriptId }).then(value => {
      if (disposed) return;
      setContext(value); setText(value.segment.text);
      setMergeSpeaker(value.segment.speaker === value.next?.speaker ? value.segment.speaker ? `speaker:${value.segment.speaker}` : '' : 'choose');
    }).catch(error => { if (!disposed) setLoadError(String(error)); });
    return () => { disposed = true; live.current = false; };
  }, [meetingId, transcriptId]);
  const dirty = !!context && text !== context.segment.text;
  const close = () => { if (lock.current) return; if (dirty) setDiscard(true); else onClose(); };
  const updateCursor = (value: string, position: number) => {
    const rawPosition = rawCursorOffset(value, position);
    setCursor(rawPosition);
    if (!manualTime && context) setSplitTime(estimateSplitTime(value, rawPosition, context.segment));
  };
  const mutate = async (command: string, args: Record<string, unknown>) => {
    if (disabled || lock.current || !context) return;
    lock.current = true; setBusy(true);
    try {
      const result = await invoke<TranscriptEditResult>(command, { meetingId, ...args });
      if (!live.current) return;
      if (result.updated && command==='edit_meeting_transcript') onEdited?.(context.segment.text,text);
      if (result.exportWarning) toast.warning(result.exportWarning);
      else toast.success('转写已保存', { description: result.updated ? '修改已保存；如需同步纪要，请重新生成。' : '内容没有变化。' });
      // Close before refetch can temporarily remove/recreate the edited row.
      onClose();
      try { await onComplete(); } catch (error) { toast.error('转写已保存，但刷新失败，请重新打开该会议', { description: String(error) }); }
    } catch (error) { if (live.current) toast.error('保存转写失败，修改仍保留在编辑框中', { description: String(error) }); }
    finally { lock.current = false; if (live.current) setBusy(false); }
  };
  const save = () => context && void mutate('edit_meeting_transcript', { transcriptId, expectedText: context.segment.text, text });
  const split = () => {
    if (!context || !canSplitAt(text, cursor)) return;
    const time = splitTime.trim() ? Number(splitTime) : null;
    if (time !== null && (!Number.isFinite(time) || time < 0)) { toast.error('分界时间须为有效的非负秒数'); return; }
    void mutate('split_meeting_transcript', { transcriptId, expectedText: context.segment.text, text, splitAt: cursor, splitTime: time });
  };
  const canUseTime = playbackTime !== null && Number.isFinite(playbackTime) && playbackTime >= 0 && !!context
    && (context.segment.audioStartTime === null || playbackTime > context.segment.audioStartTime)
    && (context.segment.audioEndTime === null || playbackTime < context.segment.audioEndTime);
  const names = [...new Set([context?.segment.speaker, context?.next?.speaker].filter((value): value is string => !!value))];
  return <Dialog open onOpenChange={open => { if (!open) close(); }}><DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto"><DialogHeader>
    <DialogTitle>编辑转写与分段</DialogTitle><DialogDescription>修改后点击保存。分段保留全部文字，合并仅作用于相邻段落；原录音保持不变。</DialogDescription>
  </DialogHeader>
    {loadError && <p role="alert" className="text-sm text-red-600">读取失败：{loadError}。请关闭后重新打开。</p>}
    {!context && !loadError && <p>正在读取转写…</p>}
    {context && <fieldset disabled={busy || disabled} className="space-y-4">
      <label className="block text-sm font-medium">转写文字<textarea ref={textarea} aria-label="转写文字" className="mt-1 w-full min-h-40 rounded border p-3 text-base leading-relaxed" value={displayTranscriptText(text)}
        onChange={event => { const raw = preserveTranscriptLineEndings(text, event.target.value); setText(raw); updateCursor(raw, event.target.selectionStart); }}
        onSelect={event => updateCursor(text, event.currentTarget.selectionStart)}
        onClick={event => updateCursor(text, event.currentTarget.selectionStart)}
        onKeyUp={event => updateCursor(text, event.currentTarget.selectionStart)} /></label>
      <div className="flex gap-2"><Button onClick={save} disabled={!text.trim()}>保存文字</Button><Button variant="outline" onClick={close}>取消</Button></div>
      <section className="border-t pt-3 space-y-2">
        <h3 className="font-semibold">手动分段</h3>
        <p className="text-sm text-gray-600">在上方文字中点击分段位置，再确认音频分界时间。</p>
        <label className="block text-sm">分界时间（秒，相对录音起点）<input aria-label="分段时间（秒）" type="number" min="0" step="0.001" value={splitTime} className="ml-2 w-32 rounded border p-1"
          onChange={event => { setSplitTime(event.target.value); setManualTime(true); }} /></label>
        <p className="text-xs text-gray-500">{!manualTime && splitTime ? '优先使用匹配的词时间，缺失时按文字比例估算，可在回听后调整。' : !splitTime ? '未填写时间时会保留已知的外侧时间，新增分界的时间保持未知。' : '当前使用手动指定的分界时间。'}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!canSplitAt(text, cursor)} onClick={() => { setManualTime(false); setSplitTime(estimateSplitTime(text, cursor, context.segment)); }}>按光标位置估算</Button>
          <Button variant="outline" disabled={!canUseTime} onClick={() => { setManualTime(true); setSplitTime(playbackTime!.toFixed(3)); }}>使用当前播放位置</Button>
          <Button disabled={!canSplitAt(text, cursor)} onClick={split}>在光标处分段并保存</Button>
        </div>
      </section>
      <section className="border-t pt-3 space-y-2">
        <h3 className="font-semibold">合并段落</h3>
        {!context.next ? <p className="text-sm text-gray-500">已经是最后一段。</p> : <>
          <Button variant="outline" disabled={dirty} onClick={() => setMerge(!merge)}>与下一段合并…</Button>
          {dirty && <p className="text-xs text-gray-500">请先保存文字修改，再合并段落。</p>}
          {merge && <div className="rounded border p-3 space-y-2">
            <p className="text-sm">下一段（说话人：{context.next.speaker || '未分配'}）</p>
            <p className="max-h-28 overflow-y-auto whitespace-pre-wrap text-sm text-gray-600">{context.next.text}</p>
            <label className="block text-sm">合并后的说话人<select aria-label="合并后的说话人" className="ml-2 rounded border p-1" value={mergeSpeaker} onChange={event => setMergeSpeaker(event.target.value)}>
              <option disabled value="choose">两段说话人不同，请选择</option><option value="">未分配</option>{names.map(name => <option key={name} value={`speaker:${name}`}>{name}</option>)}
            </select></label>
            <p className="text-xs text-gray-500">两段之间保留一个换行，录音时间范围覆盖两段。</p>
            <Button disabled={mergeSpeaker === 'choose' || dirty} onClick={() => void mutate('merge_meeting_transcripts', { firstId: transcriptId, secondId: context.next!.id, expectedFirstText: context.segment.text, expectedSecondText: context.next!.text, speakerName: mergeSpeaker.startsWith('speaker:') ? mergeSpeaker.slice(8) : null })}>确认合并</Button>
          </div>}
        </>}
      </section>
      {disabled && <p role="status" className="text-sm text-amber-700">录音期间暂停编辑，请结束录音后保存。</p>}
    </fieldset>}
    {discard && <div className="rounded border border-amber-300 p-3 space-y-2"><p>文字尚未保存，要放弃本次修改吗？</p><div className="flex gap-2"><Button disabled={busy} variant="outline" onClick={() => setDiscard(false)}>继续编辑</Button><Button disabled={busy} onClick={() => { if (!lock.current) onClose(); }}>放弃修改</Button></div></div>}
  </DialogContent></Dialog>;
}
