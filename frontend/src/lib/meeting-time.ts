export type MeetingTimeGroupKey = 'today' | 'yesterday' | 'last7days' | 'earlier';

export interface MeetingTimeGroup<T> {
  key: MeetingTimeGroupKey;
  label: string;
  items: T[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseMeetingDate(raw?: string | null): Date | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed) && !trimmed.includes('T')
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function formatMeetingShortTime(raw?: string | null, now: Date = new Date()): string {
  const date = parseMeetingDate(raw);
  if (!date) return '';

  const timePart = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const dayDiff = Math.round((startOfLocalDay(now) - startOfLocalDay(date)) / 86_400_000);

  if (dayDiff === 0) return `今天 ${timePart}`;
  if (dayDiff === 1) return `昨天 ${timePart}`;
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${timePart}`;
  }
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${timePart}`;
}

export function formatMeetingFullTime(raw?: string | null): string {
  const date = parseMeetingDate(raw);
  if (!date) return '';
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}`;
}

export function getMeetingTimeGroupKey(
  raw?: string | null,
  now: Date = new Date()
): MeetingTimeGroupKey {
  const date = parseMeetingDate(raw);
  if (!date) return 'earlier';
  const dayDiff = Math.round((startOfLocalDay(now) - startOfLocalDay(date)) / 86_400_000);
  if (dayDiff <= 0) return 'today';
  if (dayDiff === 1) return 'yesterday';
  if (dayDiff <= 7) return 'last7days';
  return 'earlier';
}

const GROUP_LABELS: Record<MeetingTimeGroupKey, string> = {
  today: '今天',
  yesterday: '昨天',
  last7days: '近 7 天',
  earlier: '更早',
};

const GROUP_ORDER: MeetingTimeGroupKey[] = ['today', 'yesterday', 'last7days', 'earlier'];

export function groupMeetingsByTime<T extends { created_at?: string | null }>(
  items: T[],
  now: Date = new Date()
): MeetingTimeGroup<T>[] {
  const buckets: Record<MeetingTimeGroupKey, T[]> = {
    today: [],
    yesterday: [],
    last7days: [],
    earlier: [],
  };

  for (const item of items) {
    buckets[getMeetingTimeGroupKey(item.created_at, now)].push(item);
  }

  return GROUP_ORDER.filter((key) => buckets[key].length > 0).map((key) => ({
    key,
    label: GROUP_LABELS[key],
    items: buckets[key],
  }));
}
