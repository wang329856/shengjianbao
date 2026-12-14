import { describe, expect, test } from 'bun:test';
import {
  formatMeetingFullTime,
  formatMeetingShortTime,
  groupMeetingsByTime,
} from './meeting-time';

describe('meeting-time', () => {
  const now = new Date(2026, 11, 8, 18, 30, 0); // 2026-12-08 18:30 local

  test('formats today, yesterday, this-year, and prior-year labels', () => {
    const todayIso = new Date(2026, 11, 8, 14, 5, 0).toISOString();
    const yesterdayIso = new Date(2026, 11, 7, 9, 15, 0).toISOString();
    const earlierThisYearIso = new Date(2026, 10, 20, 16, 45, 0).toISOString();
    const lastYearIso = new Date(2025, 9, 3, 8, 0, 0).toISOString();

    expect(formatMeetingShortTime(todayIso, now)).toBe('今天 14:05');
    expect(formatMeetingShortTime(yesterdayIso, now)).toBe('昨天 09:15');
    expect(formatMeetingShortTime(earlierThisYearIso, now)).toBe('11月20日 16:45');
    expect(formatMeetingShortTime(lastYearIso, now)).toBe('2025/10/03 08:00');
    expect(formatMeetingFullTime(todayIso)).toBe('2026年12月8日 14:05');
  });

  test('groups meetings into today / yesterday / last7days / earlier buckets', () => {
    const items = [
      { id: '1', title: '今日评审', created_at: new Date(2026, 11, 8, 10, 0).toISOString() },
      { id: '2', title: '昨日站会', created_at: new Date(2026, 11, 7, 11, 0).toISOString() },
      { id: '3', title: '上周复盘', created_at: new Date(2026, 11, 3, 15, 0).toISOString() },
      { id: '4', title: '旧归档', created_at: new Date(2026, 10, 1, 9, 0).toISOString() },
    ];
    const groups = groupMeetingsByTime(items, now);
    expect(groups.map((g) => g.key)).toEqual(['today', 'yesterday', 'last7days', 'earlier']);
    expect(groups[0].items[0].title).toBe('今日评审');
    expect(groups[3].items[0].title).toBe('旧归档');
  });
});
