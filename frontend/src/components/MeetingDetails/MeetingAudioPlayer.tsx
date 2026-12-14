'use client';

import { Pause, Play } from 'lucide-react';
import type { MeetingPlaybackController } from '../../hooks/useMeetingPlayback';
import { formatPlaybackTime } from '../../lib/meeting-playback';

interface MeetingAudioPlayerProps {
  playback: MeetingPlaybackController;
  follow: boolean;
  onFollowChange(value: boolean): void;
}

export function MeetingAudioPlayer({
  playback,
  follow,
  onFollowChange,
}: MeetingAudioPlayerProps) {
  const unavailable = playback.disabled || !playback.src || playback.isLoading;
  return (
    <section
      aria-label="会议录音播放器"
      className="mx-3 mt-3 space-y-2 rounded-2xl border border-border/70 bg-card/70 px-3.5 py-2.5 shadow-sm backdrop-blur-md"
    >
      <audio
        ref={playback.audioRef}
        src={playback.src ?? undefined}
        preload="metadata"
        data-meeting-audio
      />
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          aria-label={playback.isPlaying ? '暂停录音' : '播放录音'}
          disabled={unavailable}
          className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm transition-all hover:bg-primary/90 active:scale-95 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground disabled:opacity-50"
          onClick={() => (playback.isPlaying ? playback.pause() : void playback.play())}
        >
          {playback.isPlaying ? <Pause size={15} /> : <Play size={15} className="translate-x-[1px]" />}
        </button>

        <span
          className="rounded-md bg-secondary/75 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-foreground whitespace-nowrap"
          aria-live="off"
        >
          {formatPlaybackTime(playback.currentTime)} /{' '}
          {playback.duration > 0 ? formatPlaybackTime(playback.duration) : '--:--'}
        </span>

        <input
          type="range"
          aria-label="录音播放进度"
          min={0}
          max={playback.duration || 0}
          step={0.05}
          value={Math.min(playback.currentTime, playback.duration || 0)}
          disabled={unavailable || !playback.duration}
          className="h-1.5 min-w-24 flex-1 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-40"
          onChange={(event) => {
            void playback.seekTo(Number(event.target.value));
          }}
        />

        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          <span>倍速</span>
          <select
            aria-label="录音播放倍速"
            value={playback.rate}
            disabled={unavailable}
            className="focus-ring h-7 rounded-lg border border-border/80 bg-card/85 px-1.5 text-xs font-medium text-foreground"
            onChange={(event) => playback.setRate(Number(event.target.value))}
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
              <option key={rate} value={rate}>
                {rate}×
              </option>
            ))}
          </select>
        </label>

        <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-1.5 py-1 text-xs text-foreground/85 hover:bg-secondary/60">
          <input
            type="checkbox"
            checked={follow}
            className="accent-primary"
            onChange={(event) => onFollowChange(event.target.checked)}
          />
          <span>跟随播放</span>
        </label>
      </div>

      {playback.disabled ? (
        <p className="text-xs text-muted-foreground">录音进行中，播放已暂停</p>
      ) : playback.isLoading ? (
        <p className="text-xs text-muted-foreground" role="status">
          正在查找会议录音…
        </p>
      ) : !playback.src && !playback.error ? (
        <p className="text-xs text-muted-foreground">
          本场会议暂无录音文件，仍可编辑转写文本
        </p>
      ) : null}

      {playback.error && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {playback.error}
        </p>
      )}
    </section>
  );
}
