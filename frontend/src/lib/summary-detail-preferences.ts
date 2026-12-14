export type SummaryDetailLevel = 'detailed' | 'normal' | 'concise';
export const SUMMARY_DETAIL_LABELS: Record<SummaryDetailLevel, string> = { detailed: '详细', normal: '正常', concise: '精简' };
const defaultKey = 'meetily.summary.detail.default';
const meetingKey = (id: string) => `meetily.summary.detail.meeting.${id}`;
export function normalizeSummaryDetail(value: unknown): SummaryDetailLevel {
  return value === 'detailed' || value === 'concise' ? value : 'normal';
}
export function readSummaryDetail(meetingId: string): SummaryDetailLevel {
  try {
    if (typeof window === 'undefined') return 'normal';
    return normalizeSummaryDetail(window.localStorage.getItem(meetingKey(meetingId)) ?? window.localStorage.getItem(defaultKey));
  } catch { return 'normal'; }
}
export function saveSummaryDetail(meetingId: string, detail: SummaryDetailLevel): boolean {
  try {
    if (typeof window === 'undefined') return false;
    window.localStorage.setItem(meetingKey(meetingId), detail);
    window.localStorage.setItem(defaultKey, detail);
    return true;
  } catch { return false; }
}
