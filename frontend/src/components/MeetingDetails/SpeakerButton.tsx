'use client';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Users } from 'lucide-react';
import { useRefinement } from './Refinement';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export function SpeakerButton({ meetingId, onComplete }: { meetingId: string; onComplete?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const refinement = useRefinement(open);
  const [canUndo, setCanUndo] = useState(false);
  const [confirmUndoOpen, setConfirmUndoOpen] = useState(false);
  useEffect(() => {
    let active = true;
    setCanUndo(false);
    invoke<boolean>('has_diarization_undo', { meetingId }).then(value => {
      if (active) setCanUndo(value);
    }).catch(console.error);
    return () => { active = false; };
  }, [meetingId, busy]);
  const undo = async () => {
    setBusy(true);
    try {
      const count = await invoke<number>('undo_diarization', { meetingId });
      toast.success(`已还原 ${count} 段发言的说话人标注`);
      await onComplete?.();
    } catch (error) {
      toast.error('撤销精校失败', { description: String(error) });
    } finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true);
    const id = toast.loading('正在使用本机声纹模型对全场录音聚类区分说话人…');
    try {
      setOpen(false);
      const count = await invoke<number>('diarize_meeting', { meetingId, options: refinement.options });
      toast.success(`已完成 ${count} 段发言的说话人全局精校`, {
        id,
        description: '已保留原文文字并备份原说话人标注；如需更新纪要可重新生成。',
      });
      await onComplete?.();
    } catch (error) {
      toast.error('说话人识别未完成', { id, description: String(error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <><Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => setOpen(true)}
      title="使用本机所选声纹模型对完整录音进行全局聚类区分说话人（不修改原文文字，原记录会自动备份）"
    >
      <Users size={16} />
      <span>{busy ? '识别中…' : '区分说话人'}</span>
    </Button>
    {canUndo && <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirmUndoOpen(true)}>撤销上次精校</Button>}
    <Dialog open={open} onOpenChange={setOpen}><DialogContent>
      <DialogHeader><DialogTitle>区分说话人</DialogTitle><DialogDescription>根据完整录音进行本机声纹精校，保留原文。</DialogDescription></DialogHeader>
      {refinement.fields}
      <DialogFooter><Button onClick={run} disabled={!refinement.valid || busy}>开始精校</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={confirmUndoOpen} onOpenChange={setConfirmUndoOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>确认撤销上次说话人精校？</DialogTitle>
          <DialogDescription>
            此操作将把本次会议的说话人标注还原到上次精校前的状态。撤销操作本身无法再次撤销，如需恢复精校结果需重新点击「区分说话人」。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={() => setConfirmUndoOpen(false)}>
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              setConfirmUndoOpen(false);
              void undo();
            }}
          >
            确认撤销
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog></>
  );
}
