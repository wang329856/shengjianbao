'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { meetingPlaybackApi } from '../lib/meeting-playback-api';
import { buildPlaybackTimeline, findActiveSegmentId, isKnownPlaybackTime, type MeetingTimelineSegment } from '../lib/meeting-playback';

export interface MeetingPlaybackController {
  audioRef: RefObject<HTMLAudioElement>;
  src: string | null;
  isLoading: boolean;
  error: string | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  rate: number;
  disabled: boolean;
  timeline: MeetingTimelineSegment[];
  activeSegmentId: string | null;
  play(): Promise<void>;
  pause(): void;
  seekTo(seconds: number, autoplay?: boolean): Promise<void>;
  seekSegment(id: string): Promise<void>;
  setRate(rate: number): void;
  reloadTimeline(): Promise<void>;
}

const EMPTY_TIMELINE: MeetingTimelineSegment[] = [];
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useMeetingPlayback(meetingId: string, disabled: boolean): MeetingPlaybackController {
  const audioRef = useRef<HTMLAudioElement>(null);
  const owner = useRef({ meetingId, disabled });
  owner.current = { meetingId, disabled };
  const session = useRef(0);
  const operation = useRef(0);
  const timelineRequest = useRef(0);
  const desiredPlaying = useRef(false);
  const pendingSeek = useRef<{ seconds: number; session: number } | null>(null);
  const [source, setSource] = useState<{ meetingId: string; src: string | null }>({ meetingId, src: null });
  const [timing, setTiming] = useState<{ meetingId: string; rows: MeetingTimelineSegment[] }>({ meetingId, rows: [] });
  const [isLoading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setPlaying] = useState(false);
  const [rate, setRateState] = useState(1);
  const rateRef = useRef(rate);
  const src = source.meetingId === meetingId ? source.src : null;
  const timeline = timing.meetingId === meetingId ? timing.rows : EMPTY_TIMELINE;
  const live = useRef({ src, timeline });
  live.current = { src, timeline };

  const pause = useCallback(() => {
    operation.current++;
    desiredPlaying.current = false;
    audioRef.current?.pause();
    setPlaying(false);
  }, []);

  const reloadTimeline = useCallback(async () => {
    const id = owner.current.meetingId;
    const epoch = session.current;
    const request = ++timelineRequest.current;
    if (!id) return;
    try {
      const rows = await meetingPlaybackApi.getTimeline(id);
      if (epoch === session.current && id === owner.current.meetingId && request === timelineRequest.current) {
        setTiming({ meetingId: id, rows });
        setError(previous => previous?.startsWith('无法读取录音时间信息：') ? null : previous);
      }
    } catch (e) {
      if (epoch === session.current && id === owner.current.meetingId && request === timelineRequest.current) {
        setError(`无法读取录音时间信息：${message(e)}`);
      }
    }
  }, []);

  useEffect(() => {
    const epoch = ++session.current;
    const audio = audioRef.current;
    pause();
    pendingSeek.current = null;
    setSource({ meetingId, src: null });
    setTiming({ meetingId, rows: [] });
    setCurrentTime(0);
    setDuration(0);
    setError(null);
    setLoading(Boolean(meetingId));
    if (meetingId) {
      void reloadTimeline();
      void meetingPlaybackApi.resolveAudio(meetingId).then(file => {
        if (session.current !== epoch || owner.current.meetingId !== meetingId) return;
        setSource({ meetingId, src: file ? meetingPlaybackApi.fileSource(file.path) : null });
      }).catch(e => {
        if (session.current === epoch && owner.current.meetingId === meetingId) setError(`无法打开会议录音：${message(e)}`);
      }).finally(() => {
        if (session.current === epoch && owner.current.meetingId === meetingId) setLoading(false);
      });
    }
    return () => {
      session.current++;
      operation.current++;
      desiredPlaying.current = false;
      pendingSeek.current = null;
      audio?.pause();
      audio?.removeAttribute('src');
      audio?.load();
    };
  }, [meetingId, pause, reloadTimeline]);

  useEffect(() => { if (disabled) pause(); }, [disabled, pause]);

  const play = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !live.current.src || owner.current.disabled) return;
    const epoch = session.current;
    const request = ++operation.current;
    desiredPlaying.current = true;
    setError(null);
    try {
      await audio.play();
      if (epoch !== session.current || request !== operation.current || owner.current.disabled) {
        // A newer play on the same DOM element owns it now; do not pause that play.
        if (!desiredPlaying.current || audio !== audioRef.current) audio.pause();
        return;
      }
      setPlaying(!audio.paused);
    } catch (e) {
      if (epoch !== session.current || request !== operation.current) return;
      desiredPlaying.current = false;
      setPlaying(false);
      if (!(e instanceof Error && e.name === 'AbortError')) setError(`播放录音失败：${message(e)}`);
    }
  }, []);

  const seekTo = useCallback(async (seconds: number, autoplay?: boolean) => {
    const audio = audioRef.current;
    if (!audio || !live.current.src || owner.current.disabled || !isKnownPlaybackTime(seconds)) return;
    const target = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(seconds, audio.duration) : seconds;
    operation.current++;
    pendingSeek.current = { seconds: target, session: session.current };
    setCurrentTime(target);
    if (audio.readyState >= 1) {
      try { audio.currentTime = target; pendingSeek.current = null; }
      catch (e) {
        pendingSeek.current = null;
        setCurrentTime(isKnownPlaybackTime(audio.currentTime) ? audio.currentTime : 0);
        setError(`无法跳转录音：${message(e)}`);
      }
    }
    if (autoplay === false) pause();
    else if (autoplay === true || desiredPlaying.current) await play();
  }, [pause, play]);

  const seekSegment = useCallback(async (id: string) => {
    const segment = live.current.timeline.find(item => item.id === id);
    if (segment && isKnownPlaybackTime(segment.start)) await seekTo(segment.start, true);
  }, [seekTo]);

  const setRate = useCallback((value: number) => {
    if (!Number.isFinite(value) || value < 0.25 || value > 4) return;
    rateRef.current = value;
    setRateState(value);
    if (audioRef.current) audioRef.current.playbackRate = value;
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    const epoch = session.current;
    const id = meetingId;
    const valid = () => session.current === epoch && owner.current.meetingId === id;
    const syncTime = () => {
      if (valid() && !pendingSeek.current && isKnownPlaybackTime(audio.currentTime)) setCurrentTime(audio.currentTime);
    };
    const metadata = () => {
      if (!valid()) return;
      setDuration(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0);
      const pending = pendingSeek.current;
      if (pending && pending.session === epoch) {
        try {
          audio.currentTime = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(pending.seconds, audio.duration) : pending.seconds;
          pendingSeek.current = null;
        } catch (e) { pendingSeek.current = null; setError(`无法跳转录音：${message(e)}`); }
      }
      syncTime();
    };
    const playing = () => {
      if (!valid()) return;
      if (owner.current.disabled || !desiredPlaying.current) { audio.pause(); return; }
      setPlaying(true);
      syncTime();
    };
    const paused = () => { if (valid()) { setPlaying(false); syncTime(); } };
    const ended = () => { if (valid()) { desiredPlaying.current = false; setPlaying(false); syncTime(); } };
    const failed = () => {
      if (!valid() || audio.error?.code === 1) return;
      desiredPlaying.current = false;
      setPlaying(false);
      setError(audio.error?.code === 3 ? '录音解码失败，请检查音频文件是否完整' :
        audio.error?.code === 4 ? '无法播放此录音格式，或录音文件已被移动或删除' : '无法读取录音文件，可能已被移动或删除，请重新打开会议');
    };
    const listeners: [string, () => void][] = [
      ['loadedmetadata', metadata], ['durationchange', metadata], ['timeupdate', syncTime],
      ['seeked', syncTime], ['play', playing], ['playing', playing], ['pause', paused], ['ended', ended], ['error', failed],
    ];
    for (const [event, listener] of listeners) audio.addEventListener(event, listener);
    audio.playbackRate = rateRef.current;
    if (audio.readyState >= 1) metadata();
    // timeupdate can be throttled to ~250ms; sample the media clock for lyric following.
    const interval = setInterval(() => { if (!audio.paused) syncTime(); }, 100);
    return () => {
      clearInterval(interval);
      for (const [event, listener] of listeners) audio.removeEventListener(event, listener);
      audio.pause();
    };
  }, [src, meetingId]);

  const index = useMemo(() => buildPlaybackTimeline(timeline), [timeline]);
  const activeSegmentId = src ? findActiveSegmentId(index, currentTime) : null;
  return { audioRef, src, isLoading, error, currentTime, duration, isPlaying, rate, disabled,
    timeline, activeSegmentId, play, pause, seekTo, seekSegment, setRate, reloadTimeline };
}
