import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { MeetingTimelineSegment } from './meeting-playback';

export interface MeetingAudioFile { path: string; fileName: string }
// This small boundary lets media lifecycle tests avoid changing shared Tauri mocks.
export const meetingPlaybackApi = {
  resolveAudio: (meetingId: string) => invoke<MeetingAudioFile | null>('resolve_meeting_audio', { meetingId }),
  getTimeline: (meetingId: string) => invoke<MeetingTimelineSegment[]>('get_meeting_transcript_timeline', { meetingId }),
  fileSource: (path: string) => convertFileSrc(path),
};
