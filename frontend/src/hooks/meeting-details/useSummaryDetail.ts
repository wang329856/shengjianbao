import { useCallback, useEffect, useState } from 'react';
import { readSummaryDetail, saveSummaryDetail, type SummaryDetailLevel } from '@/lib/summary-detail-preferences';
import { toast } from 'sonner';
export function useSummaryDetail(meetingId: string) {
  const [selection, setSelection] = useState<{ meetingId: string; detail: SummaryDetailLevel } | null>(null);
  useEffect(() => { setSelection({ meetingId, detail: readSummaryDetail(meetingId) }); }, [meetingId]);
  const detailLevel = selection?.meetingId === meetingId ? selection.detail : 'normal';
  const setDetailLevel = useCallback((detail: SummaryDetailLevel) => {
    setSelection({ meetingId, detail });
    if (!saveSummaryDetail(meetingId, detail)) toast.warning('篇幅已应用，但无法保存为下次默认值。');
  }, [meetingId]);
  return { detailLevel, setDetailLevel, detailReady: selection?.meetingId === meetingId };
}
