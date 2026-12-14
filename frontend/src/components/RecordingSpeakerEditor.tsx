'use client';

import { useState } from 'react';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { toast } from 'sonner';

export function RecordingSpeakerEditor({ transcriptId, onClose, disabled }: { transcriptId: string; onClose: () => void; disabled?: boolean }) {
  const { transcripts, editRecordingTranscript } = useTranscripts();
  const segment = transcripts.find(segment => segment.id === transcriptId);
  const [name, setName] = useState(segment?.speaker ?? '');
  const [expectedSpeaker] = useState(segment?.speaker ?? null);
  const [busy, setBusy] = useState(false);
  const speakers = [...new Set(transcripts.flatMap(segment => segment.speaker ? [segment.speaker] : []))];
  const save = async (action: 'speaker' | 'rename') => {
    if (!segment || busy || disabled) return;
    setBusy(true);
    try {
      await editRecordingTranscript({ transcriptId, expectedText: segment.text, text: segment.text, action, expectedSpeaker, speakerName: name.trim() || null });
      onClose();
    } catch (error) { toast.error('说话人修改失败', { description: String(error) }); }
    finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent><DialogHeader>
    <DialogTitle>修改说话人</DialogTitle><DialogDescription>可更改此段归属，或重命名该说话人的全部已定稿发言。后续匹配到的声纹会使用新名称。</DialogDescription>
  </DialogHeader>
    <label className="text-sm">说话人名称<input autoFocus aria-label="说话人名称" maxLength={64} list="recording-speakers" value={name} disabled={busy || disabled} onChange={event => setName(event.target.value)} className="mt-1 w-full rounded border p-2" placeholder="留空表示未分配" /></label>
    <datalist id="recording-speakers">{speakers.map(name => <option key={name} value={name} />)}</datalist>
    <div className="flex gap-2">
      <button type="button" disabled={busy || disabled} className="rounded bg-blue-600 p-2 text-white disabled:opacity-50" onClick={() => void save('speaker')}>仅修改此段归属</button>
      <button type="button" disabled={busy || disabled || !segment?.speaker || !name.trim()} className="rounded border p-2 disabled:opacity-50" onClick={() => void save('rename')}>重命名此说话人</button>
    </div>
  </DialogContent></Dialog>;
}
