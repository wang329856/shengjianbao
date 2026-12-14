'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useSpeakerEditor } from './useSpeakerEditor';
export function SpeakerAssignmentDialog({ meetingId, transcriptId, speaker, onClose, onComplete, disabled = false }: { meetingId: string; transcriptId: string; speaker?: string | null; onClose: () => void; onComplete?: () => Promise<void>; disabled?: boolean }) {
  const { speakers, busy, loaded, load, mutate } = useSpeakerEditor(meetingId, onComplete);
  const [choice, setChoice] = useState(speaker ?? '');
  const [createNew, setCreateNew] = useState(false);
  const [newName, setNewName] = useState('');
  useEffect(() => { void load(); }, []);
  const name = createNew ? newName.trim() : choice || null;
  const duplicate = speakers.some(s => s.name === newName.trim());
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent><DialogHeader><DialogTitle>修改这段发言的说话人</DialogTitle><DialogDescription>仅修改当前一段的归属，保留发言原文。新增名称会同时加入本场会议的说话人列表。</DialogDescription></DialogHeader>
    {!loaded && <p>{busy ? '正在读取…' : '读取失败，请关闭后重试。'}</p>}
    {loaded && <><label className="text-sm">发言归属<select aria-label="发言归属" className="w-full rounded border p-2 mt-1" disabled={busy || disabled} value={createNew ? 'new' : choice ? `speaker:${choice}` : ''} onChange={e => { setCreateNew(e.target.value === 'new'); if (e.target.value !== 'new') setChoice(e.target.value.replace(/^speaker:/, '')); }}><option value="">未分配</option>{speakers.map(s => <option key={s.name} value={`speaker:${s.name}`}>{s.name}</option>)}<option value="new">新增说话人…</option></select></label>
    {createNew && <Input aria-label="新说话人名称" placeholder="输入姓名或角色" maxLength={64} disabled={busy || disabled} value={newName} onChange={e => setNewName(e.target.value)} />}
    {createNew && duplicate && <p className="text-sm text-red-600">名称已存在，请直接选择该说话人。</p>}
    <Button disabled={busy || disabled || (createNew && (!name || duplicate))} onClick={() => void mutate('assign_transcript_speaker', { transcriptId, speakerName: name }, onClose)}>保存归属</Button></>}
  </DialogContent></Dialog>;
}
