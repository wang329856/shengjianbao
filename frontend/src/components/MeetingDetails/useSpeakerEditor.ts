'use client';
import { useEffect, useRef, useState } from 'react';
import { invokeSpeakerCommand as invoke } from './speaker-api';
import { toast } from 'sonner';
export interface Speaker { name: string; segments: number }
interface MutationResult { updated: number; exportWarning: string | null }

// Each mounted editor owns a request generation, so an old meeting cannot update its successor.
export function useSpeakerEditor(meetingId: string, onComplete?: () => Promise<void>) {
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);
  const currentId = useRef(meetingId);
  if (currentId.current !== meetingId) { currentId.current = meetingId; generation.current++; }
  const locked = useRef(false);
  useEffect(() => { setSpeakers([]); setLoaded(false); setBusy(false); locked.current = false; return () => { generation.current++; }; }, [meetingId]);
  const load = async () => {
    if (locked.current) return;
    const token = generation.current;
    locked.current = true; setBusy(true); setLoaded(false);
    try {
      const result = await invoke<Speaker[]>('get_meeting_speakers', { meetingId });
      if (token !== generation.current) return;
      setSpeakers(result); setLoaded(true);
    } catch (error) { if (token === generation.current) toast.error('读取说话人失败', { description: String(error) }); }
    finally { if (token === generation.current) { locked.current = false; setBusy(false); } }
  };
  const mutate = async (command: string, args: Record<string, unknown>, onSuccess?: () => void) => {
    if (locked.current) return;
    const token = generation.current;
    locked.current = true; setBusy(true);
    try {
      const result = await invoke<MutationResult>(command, { meetingId, ...args });
      if (token !== generation.current) return;
      // Refresh even when export failed: the database mutation has already succeeded.
      if (result.exportWarning) toast.warning(result.exportWarning);
      else toast.success('说话人已更新', { description: '发言原文已保留；已有纪要如受影响，请重新生成。' });
      // Close at commit, before refetch temporarily removes this editor's segment.
      // Refresh must still run if closing intentionally unmounts the editor.
      onSuccess?.();
      try { await onComplete?.(); } catch (error) {
        // A committed assignment intentionally closes/unmounts before refreshing. Report refresh
        // failures independently of editor lifetime, without writing stale component state.
        toast.error('说话人已保存，但刷新失败，请重新打开该会议', { description: String(error) });
      }
      if (token !== generation.current) return;
      try {
        const resultSpeakers = await invoke<Speaker[]>('get_meeting_speakers', { meetingId });
        if (token === generation.current) { setSpeakers(resultSpeakers); setLoaded(true); }
      } catch (error) { if (token === generation.current) { setLoaded(false); toast.error('已保存，但说话人列表刷新失败，请关闭后重试', { description: String(error) }); } }
    } catch (error) { if (token === generation.current) toast.error('更新说话人失败', { description: String(error) }); }
    finally { if (token === generation.current) { locked.current = false; setBusy(false); } }
  };
  return { speakers, busy, loaded, load, mutate };
}
