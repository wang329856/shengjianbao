'use client';

import { Cloud, Cpu, Loader2 } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useTranscriptionModeSwitch } from '@/hooks/useTranscriptionModeSwitch';
import type { TranscriptionMode } from '@/lib/transcription-profiles';

interface TranscriptionModeToggleProps {
  onNeedsSetup?: (mode: TranscriptionMode, reason: string) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  showModelHint?: boolean;
}

export function TranscriptionModeToggle({
  onNeedsSetup,
  disabled = false,
  size = 'sm',
  showModelHint = false,
}: TranscriptionModeToggleProps) {
  const { activeMode, activeModelLabel, isSwitching, isLocked, switchMode } =
    useTranscriptionModeSwitch();

  const isOnline = activeMode === 'online';
  const nextMode: TranscriptionMode = isOnline ? 'local' : 'online';
  const isDisabled = disabled || isLocked || isSwitching;

  const handleToggle = () => {
    if (isDisabled) return;
    return switchMode(nextMode, onNeedsSetup);
  };

  const pillHeight = size === 'md' ? 'h-9 text-xs' : 'h-8 text-xs';

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            role="switch"
            aria-checked={isOnline}
            aria-label={`切换转写模式，当前为${isOnline ? '联网' : '本地'}模式（${activeModelLabel}），点击切换至${nextMode === 'online' ? '联网' : '本地'}模式`}
            disabled={isDisabled}
            onClick={handleToggle}
            className={`focus-ring group inline-flex items-center gap-1 rounded-full border border-border/80 bg-secondary/70 p-0.5 font-medium transition-all hover:border-primary/45 disabled:cursor-not-allowed disabled:opacity-60 ${pillHeight}`}
          >
            <span
              className={`inline-flex h-full items-center gap-1 rounded-full px-2.5 transition-all ${
                !isOnline
                  ? 'bg-card text-success shadow-sm ring-1 ring-border/60'
                  : 'text-muted-foreground group-hover:text-foreground'
              }`}
            >
              {isSwitching && nextMode === 'local' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>本地</span>
            </span>
            <span
              className={`inline-flex h-full items-center gap-1 rounded-full px-2.5 transition-all ${
                isOnline
                  ? 'bg-card text-primary shadow-sm ring-1 ring-border/60'
                  : 'text-muted-foreground group-hover:text-foreground'
              }`}
            >
              {isSwitching && nextMode === 'online' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>联网</span>
            </span>
            {showModelHint && (
              <span className="hidden max-w-[120px] truncate pr-2 text-[11px] text-muted-foreground sm:inline">
                {activeModelLabel}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent>
          <p className="font-medium">
            当前：{isOnline ? '联网转写' : '本地转写'}（{activeModelLabel}）
          </p>
          <p className="text-[11px] opacity-80">
            {isLocked
              ? '录音或处理期间不可切换'
              : `点击一键切换至${nextMode === 'online' ? '联网' : '本地'}转写`}
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
