'use client';

import { motion } from 'framer-motion';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useEffect, useState } from 'react';

interface RecordingStatusBarProps {
  isPaused?: boolean;
}

export const RecordingStatusBar: React.FC<RecordingStatusBarProps> = ({ isPaused = false }) => {
  const { activeDuration } = useRecordingState();
  const [displaySeconds, setDisplaySeconds] = useState(0);

  useEffect(() => {
    if (activeDuration !== null) {
      setDisplaySeconds(Math.floor(activeDuration));
    }
  }, [activeDuration]);

  const formatDuration = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.2 }}
      className="glass-surface mb-2 flex items-center justify-between gap-3 rounded-xl px-3.5 py-2"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className={`h-2.5 w-2.5 rounded-full ${
            isPaused ? 'bg-warning' : 'bg-destructive animate-pulse'
          }`}
        />
        <span
          className={`text-sm font-medium ${
            isPaused ? 'text-warning' : 'text-foreground'
          }`}
        >
          {isPaused ? '录音已暂停' : '正在录音'}
        </span>
      </div>
      <span className="rounded-md bg-secondary/80 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-secondary-foreground">
        {formatDuration(displaySeconds)}
      </span>
    </motion.div>
  );
};
