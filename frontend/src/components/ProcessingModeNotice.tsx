'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Cloud, Cpu, Settings2, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useConfig } from '@/contexts/ConfigContext';
import type { MeetingApiConfig } from '@/lib/meeting-api';
import { summaryLocation } from '@/lib/model-settings';
import { formatActiveTranscriptionLabel } from '@/lib/model-recommendations';
import { getActiveTranscriptionMode } from '@/lib/transcription-profiles';

export function ProcessingModeNotice() {
  const router = useRouter();
  const { transcriptModelConfig, modelConfig } = useConfig();
  const [api, setApi] = useState<MeetingApiConfig | null>(null);

  useEffect(() => {
    let active = true;
    let request = 0;
    const load = () => {
      const version = ++request;
      invoke<MeetingApiConfig>('get_meeting_api_config')
        .then((value) => {
          if (active && version === request) setApi(value);
        })
        .catch(() => {});
    };
    load();
    window.addEventListener('meeting-api-config-updated', load);
    return () => {
      active = false;
      window.removeEventListener('meeting-api-config-updated', load);
    };
  }, [transcriptModelConfig.provider, transcriptModelConfig.model]);

  const asrMode = getActiveTranscriptionMode(transcriptModelConfig, api);
  const asrIsRemote = asrMode === 'online';
  const asrLabel = formatActiveTranscriptionLabel(
    transcriptModelConfig.provider,
    transcriptModelConfig.model,
    api
  );
  const llmLocation = summaryLocation(modelConfig);
  const llmIsRemote = llmLocation === '远程';

  return (
    <div
      role="status"
      aria-label="当前处理模式"
      className="glass-header flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => router.push('/settings?tab=transcription')}
          title={
            asrIsRemote
              ? '当前为联网转写，音频发送至所选云端服务（点击前往语音转写设置）'
              : '当前为本地转写，音频在本机离线处理（点击前往语音转写设置）'
          }
          className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/75 px-2.5 py-1 text-foreground transition-colors hover:border-primary/40 hover:bg-accent/60"
        >
          {asrIsRemote ? (
            <Cloud className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          ) : (
            <Cpu className="h-3.5 w-3.5 text-success" aria-hidden="true" />
          )}
          <span className="font-medium text-muted-foreground">转写</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
              asrIsRemote ? 'bg-primary/15 text-primary' : 'bg-success/15 text-success'
            }`}
          >
            {asrIsRemote ? '联网' : '本地'}
          </span>
          <span className="max-w-[180px] truncate font-medium text-foreground">{asrLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => router.push('/settings?tab=summary')}
          title={
            llmIsRemote
              ? '纪要会将文字发送给所选云端模型（点击前往智能纪要设置）'
              : '纪要在本机模型完成（点击前往智能纪要设置）'
          }
          className="focus-ring inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/75 px-2.5 py-1 text-foreground transition-colors hover:border-primary/40 hover:bg-accent/60"
        >
          {llmIsRemote ? (
            <Cloud className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          )}
          <span className="font-medium text-muted-foreground">纪要</span>
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
              llmIsRemote ? 'bg-warning/15 text-warning' : 'bg-success/15 text-success'
            }`}
          >
            {llmIsRemote ? '联网' : llmLocation === '本机' ? '本地' : llmLocation}
          </span>
          <span className="max-w-[180px] truncate font-medium text-foreground">
            {modelConfig.model || '未选择模型'}
          </span>
        </button>
      </div>

      <button
        type="button"
        onClick={() => router.push('/settings')}
        className="focus-ring hidden items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:inline-flex"
      >
        <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>全部设置</span>
      </button>
    </div>
  );
}
