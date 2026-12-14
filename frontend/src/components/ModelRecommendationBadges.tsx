'use client';

import { Cloud, Cpu, Gauge, Sparkles } from 'lucide-react';
import {
  renderCapabilityStars,
  type ChineseCapabilityLevel,
  type DeviceLoadLevel,
} from '@/lib/model-recommendations';

interface ModelRecommendationBadgesProps {
  chineseCapability: {
    level: ChineseCapabilityLevel;
    label: string;
    detail?: string;
  };
  deviceLoad: {
    level: DeviceLoadLevel;
    label: string;
    requirement?: string;
  };
  compact?: boolean;
}

const LOAD_STYLES: Record<DeviceLoadLevel, string> = {
  minimal: 'border-success/30 bg-success/10 text-success',
  low: 'border-success/30 bg-success/10 text-success',
  medium: 'border-primary/30 bg-accent/70 text-primary',
  high: 'border-warning/35 bg-warning/10 text-warning',
};

const CAPABILITY_STYLES: Record<ChineseCapabilityLevel, string> = {
  5: 'border-primary/30 bg-accent/80 text-primary',
  4: 'border-primary/25 bg-accent/55 text-foreground',
  3: 'border-border/70 bg-secondary/70 text-foreground',
  2: 'border-warning/30 bg-warning/10 text-warning',
  1: 'border-destructive/30 bg-destructive/10 text-destructive',
};

export function ModelRecommendationBadges({
  chineseCapability,
  deviceLoad,
  compact = false,
}: ModelRecommendationBadgesProps) {
  const LoadIcon = deviceLoad.level === 'minimal' ? Cloud : deviceLoad.level === 'high' ? Gauge : Cpu;

  if (compact) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${CAPABILITY_STYLES[chineseCapability.level]}`}
          title={chineseCapability.detail}
        >
          <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>中文识别：{chineseCapability.label}</span>
          <span className="tracking-tight opacity-85" aria-hidden="true">
            {renderCapabilityStars(chineseCapability.level)}
          </span>
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${LOAD_STYLES[deviceLoad.level]}`}
          title={deviceLoad.requirement}
        >
          <LoadIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{deviceLoad.label}</span>
        </span>
      </div>
    );
  }

  return (
    <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div
        className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${CAPABILITY_STYLES[chineseCapability.level]}`}
      >
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 font-semibold">
            <span>中文会议：{chineseCapability.label}</span>
            <span className="tracking-tight" aria-label={`中文识别评分 ${chineseCapability.level} 星（满分 5 星）`}>
              {renderCapabilityStars(chineseCapability.level)}
            </span>
          </div>
          {chineseCapability.detail && (
            <p className="mt-0.5 text-[11px] opacity-80">{chineseCapability.detail}</p>
          )}
        </div>
      </div>

      <div
        className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${LOAD_STYLES[deviceLoad.level]}`}
      >
        <LoadIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <div className="font-semibold">设备负载：{deviceLoad.label}</div>
          {deviceLoad.requirement && (
            <p className="mt-0.5 text-[11px] opacity-80">{deviceLoad.requirement}</p>
          )}
        </div>
      </div>
    </div>
  );
}
