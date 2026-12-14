export interface MeetingTimelineSegment {
  id: string;
  start: number | null;
  end: number | null;
}

export interface PlaybackInterval {
  id: string;
  start: number;
  end: number;
  maxEnd: number;
}

export function isKnownPlaybackTime(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Keep unknown timestamps unknown; only a missing end inherits the next known start. */
export function buildPlaybackTimeline(segments: MeetingTimelineSegment[]): PlaybackInterval[] {
  const known = segments.filter((s): s is MeetingTimelineSegment & { start: number } => isKnownPlaybackTime(s.start))
    .map((s, order) => ({ ...s, order })).sort((a, b) => a.start - b.start || a.order - b.order);
  let maxEnd = -Infinity;
  return known.map((segment, index) => {
    const end = segment.end === null ? (known[index + 1]?.start ?? Infinity)
      : isKnownPlaybackTime(segment.end) ? segment.end : segment.start;
    maxEnd = Math.max(maxEnd, end);
    return { id: segment.id, start: segment.start, end, maxEnd };
  });
}

/** Latest matching start wins, including overlaps; explicit ends are exclusive. */
export function findActiveSegmentId(timeline: PlaybackInterval[], seconds: number): string | null {
  if (!isKnownPlaybackTime(seconds)) return null;
  let low = 0;
  let high = timeline.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (timeline[middle].start <= seconds) low = middle + 1;
    else high = middle;
  }
  for (let i = low - 1; i >= 0 && timeline[i].maxEnd > seconds; i--) {
    if (seconds < timeline[i].end) return timeline[i].id;
  }
  return null;
}

export function formatPlaybackTime(seconds: number): string {
  if (!isKnownPlaybackTime(seconds)) return '--:--';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const remainder = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
}
