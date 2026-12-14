'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';

export interface LiveRecordingControls {
  source: 'microphone' | 'system' | 'both';
  speakerCount: number | null;
}

export function RecordingQuickSettings({ disabled = false }: { disabled?: boolean }) {
  const [controls, setControls] = useState<LiveRecordingControls | null>(null);
  const [count, setCount] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(Promise.resolve());
  const latest = useRef(0);
  const confirmed = useRef<LiveRecordingControls | null>(null);

  useEffect(() => {
    let disposed = false;
    invoke<LiveRecordingControls>('get_recording_controls')
      .then((value) => {
        if (!disposed) {
          confirmed.current = value;
          setControls(value);
          setCount(value.speakerCount?.toString() ?? '');
        }
      })
      .catch((reason) => {
        if (!disposed) setError(String(reason));
      });
    return () => {
      disposed = true;
    };
  }, []);

  const save = (change: Partial<LiveRecordingControls>) => {
    if (!controls || disabled) return;
    const nextCount = change.speakerCount;
    if (nextCount != null && (!Number.isInteger(nextCount) || nextCount < 1 || nextCount > 50)) {
      setError('人数须为 1–50，留空自动识别');
      return;
    }
    const revision = ++latest.current;
    setControls((previous) => previous && { ...previous, ...change });
    setError('');
    pending.current = pending.current.then(async () => {
      try {
        confirmed.current = await invoke<LiveRecordingControls>('set_recording_controls', {
          controls: { ...confirmed.current, ...change },
        });
        if (revision === latest.current) toast.success('录音设置已生效');
      } catch (reason) {
        setError(String(reason));
        if ('speakerCount' in change) setCount(confirmed.current?.speakerCount?.toString() ?? '');
      }
      if (revision === latest.current) setControls(confirmed.current);
    });
  };

  return (
    <fieldset
      disabled={disabled || !controls}
      className="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground"
      aria-label="实时录音设置"
    >
      <label className="flex items-center gap-1.5">
        <span className="font-medium text-foreground/80">收音</span>
        <select
          aria-label="收音来源"
          value={controls?.source ?? 'both'}
          className="focus-ring h-8 max-w-28 rounded-xl border border-border/80 bg-card/80 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40"
          onChange={(event) =>
            save({ source: event.target.value as LiveRecordingControls['source'] })
          }
        >
          <option value="microphone">麦克风</option>
          <option value="system">电脑音频</option>
          <option value="both">同时采集</option>
        </select>
      </label>

      <label className="flex items-center gap-1.5">
        <span className="font-medium text-foreground/80">人数</span>
        <input
          aria-label="说话人数"
          type="number"
          min={1}
          max={50}
          step={1}
          placeholder="自动"
          value={count}
          className="focus-ring h-8 w-16 rounded-xl border border-border/80 bg-card/80 px-2.5 text-xs font-medium text-foreground placeholder:text-muted-foreground transition-colors hover:border-primary/40"
          onChange={(event) => setCount(event.target.value)}
          onBlur={() => {
            if (controls && count !== (controls.speakerCount?.toString() ?? '')) {
              save({ speakerCount: count.trim() ? Number(count) : null });
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </label>

      <span className="sr-only">
        录音中也可更改。人数是后续声纹分组上限，不会改写已有说话人。
      </span>
      {error && (
        <span role="alert" className="max-w-64 font-medium text-destructive">
          {error}
        </span>
      )}
    </fieldset>
  );
}
