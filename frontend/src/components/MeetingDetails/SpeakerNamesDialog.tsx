'use client';
import { useState } from 'react';
import { PencilLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useSpeakerEditor } from './useSpeakerEditor';

export function SpeakerNamesDialog({ meetingId, onComplete, disabled = false }: { meetingId: string; onComplete?: () => Promise<void>; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [replacement, setReplacement] = useState('');
  const { speakers, busy, loaded, load, mutate } = useSpeakerEditor(meetingId, onComplete);
  const blocked = busy || disabled;
  const duplicate = (name: string) => speakers.some(s => s.name === name.trim());
  const show = () => { setNames({}); setDeleting(null); setNewName(''); setOpen(true); void load(); };
  return <>
    <Button variant="outline" size="sm" disabled={blocked} onClick={show} title="维护本场会议的说话人"><PencilLine size={16} /><span className="hidden @[32rem]:inline">说话人名称</span></Button>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <DialogContent className="max-w-xl"><DialogHeader><DialogTitle>管理说话人</DialogTitle><DialogDescription>新增、重命名或删除本场会议的说话人。删除只改变归属，始终保留发言原文。</DialogDescription></DialogHeader>
        <div className="space-y-4 max-h-[55vh] overflow-y-auto py-2">
          {!loaded && <p className="text-sm text-gray-500">{busy ? '正在读取…' : '读取失败，请关闭后重试。'}</p>}
          {loaded && <div className="flex gap-2"><Input aria-label="新增说话人名称" value={newName} maxLength={64} disabled={blocked} onChange={e => setNewName(e.target.value)} placeholder="姓名或角色" /><Button disabled={blocked || !newName.trim() || duplicate(newName)} onClick={() => void mutate('add_meeting_speaker', { name: newName.trim() }, () => setNewName(''))}>新增</Button></div>}
          {loaded && speakers.length === 0 && <p className="text-sm text-gray-600">尚无说话人，可新增后在发言标签中分配。</p>}
          {speakers.map(speaker => {
            const value = names[speaker.name] ?? speaker.name;
            return <div key={speaker.name} className="space-y-2 rounded-lg border p-3">
              <label htmlFor={`speaker-name-${speaker.name}`} className="text-sm font-medium">{speaker.name}（{speaker.segments} 段发言）</label>
              <div className="flex gap-2"><Input id={`speaker-name-${speaker.name}`} value={value} maxLength={64} disabled={blocked} onChange={e => setNames(current => ({ ...current, [speaker.name]: e.target.value }))} />
                <Button disabled={blocked || !value.trim() || value.trim() === speaker.name || duplicate(value)} onClick={() => void mutate('rename_meeting_speaker', { oldName: speaker.name, newName: value.trim() })}>保存</Button>
                <Button variant="outline" disabled={blocked} onClick={() => { setDeleting(speaker.name); setReplacement(''); }}>删除</Button></div>
              {deleting === speaker.name && <div className="space-y-2 text-sm"><p>删除“{speaker.name}”后，将其 {speaker.segments} 段发言改为：</p>
                <select aria-label="删除后的发言归属" className="w-full rounded border p-2" value={replacement} disabled={blocked} onChange={e => setReplacement(e.target.value)}><option value="">未分配</option>{speakers.filter(s => s.name !== speaker.name).map(s => <option key={s.name} value={s.name}>{s.name}</option>)}</select>
                <p className="text-gray-500">发言文字不会被删除。</p><Button disabled={blocked} onClick={() => void mutate('delete_meeting_speaker', { name: speaker.name, replacement: replacement || null }, () => setDeleting(null))}>确认删除</Button> <Button variant="outline" disabled={blocked} onClick={() => setDeleting(null)}>取消</Button></div>}
            </div>;
          })}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
