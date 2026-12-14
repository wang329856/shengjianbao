'use client';

import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import type { MeetingApiConfig } from '@/lib/meeting-api';
import { formatActiveTranscriptionLabel } from '@/lib/model-recommendations';
import {
  getActiveTranscriptionMode,
  isOnlineConfigReady,
  loadStoredLocalServiceDraft,
  loadStoredOnlineDraft,
  pickBestAvailableLocalModel,
  readSavedLocalProfile,
  saveLocalProfile,
  type TranscriptionMode,
} from '@/lib/transcription-profiles';

interface QwenListedModel {
  name: string;
  status?: { type?: string };
}

interface RawLocalModel {
  name: string;
  status?: unknown;
}

export interface ModeSwitchResult {
  switched: boolean;
  needsSetup?: TranscriptionMode;
  reason?: string;
}

export function useTranscriptionModeSwitch() {
  const { transcriptModelConfig, setTranscriptModelConfig } = useConfig();
  const { isRecording, isStartingRecording, isStopping, isProcessing } = useRecordingState();
  const [meetingApiConfig, setMeetingApiConfig] = useState<MeetingApiConfig | null>(null);
  const [isSwitching, setIsSwitching] = useState(false);

  const loadMeetingApi = useCallback(async () => {
    try {
      const value = await invoke<MeetingApiConfig>('get_meeting_api_config');
      setMeetingApiConfig(value);
      return value;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void invoke<MeetingApiConfig>('get_meeting_api_config')
        .then((value) => {
          if (active) setMeetingApiConfig(value);
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener('meeting-api-config-updated', refresh);
    return () => {
      active = false;
      window.removeEventListener('meeting-api-config-updated', refresh);
    };
  }, [transcriptModelConfig.provider, transcriptModelConfig.model]);

  // Remember the active local model whenever a local built-in provider is active.
  useEffect(() => {
    if (
      (transcriptModelConfig.provider === 'qwen' ||
        transcriptModelConfig.provider === 'localWhisper' ||
        transcriptModelConfig.provider === 'parakeet') &&
      transcriptModelConfig.model
    ) {
      saveLocalProfile({
        provider: transcriptModelConfig.provider,
        model: transcriptModelConfig.model,
      });
    }
  }, [transcriptModelConfig.provider, transcriptModelConfig.model]);

  const activeMode = getActiveTranscriptionMode(transcriptModelConfig, meetingApiConfig);
  const activeModelLabel = formatActiveTranscriptionLabel(
    transcriptModelConfig.provider,
    transcriptModelConfig.model,
    meetingApiConfig
  );
  const isLocked = isRecording || isStartingRecording || isStopping || isProcessing;

  const switchMode = useCallback(
    async (
      targetMode: TranscriptionMode,
      onNeedsSetup?: (mode: TranscriptionMode, reason: string) => void
    ): Promise<ModeSwitchResult> => {
      if (isLocked) {
        toast.info('录音或处理期间无法切换转写模式');
        return { switched: false, reason: '录音期间锁定' };
      }
      if (isSwitching || targetMode === activeMode) {
        return { switched: false };
      }

      setIsSwitching(true);
      try {
        if (targetMode === 'online') {
          const currentApi = (await loadMeetingApi()) ?? meetingApiConfig;
          let candidate = currentApi?.mode === 'online' ? currentApi : await loadStoredOnlineDraft();
          if (!candidate && currentApi?.mode === 'online') {
            candidate = currentApi;
          }
          const check = isOnlineConfigReady(candidate);
          if (!check.ready || !candidate) {
            const reason = check.reason || '请先完成联网转写配置';
            toast.info('需要先配置联网转写', { description: reason });
            onNeedsSetup?.('online', reason);
            return { switched: false, needsSetup: 'online', reason };
          }

          if (currentApi?.mode !== 'online') {
            await invoke('save_meeting_api_config', { config: candidate });
          }
          await invoke('api_save_transcript_config', {
            provider: 'meeting-api',
            model: candidate.model,
            apiKey: null,
          });
          setMeetingApiConfig(candidate);
          setTranscriptModelConfig({
            provider: 'meeting-api',
            model: candidate.model,
            apiKey: null,
          });
          window.dispatchEvent(new Event('meeting-api-config-updated'));
          toast.success(
            `已切换至联网转写 · ${formatActiveTranscriptionLabel('meeting-api', candidate.model, candidate)}`
          );
          return { switched: true };
        }

        // Switching to local mode
        const savedLocal = readSavedLocalProfile();
        if (savedLocal?.provider === 'meeting-api') {
          const localDraft = await loadStoredLocalServiceDraft();
          if (localDraft) {
            await invoke('save_meeting_api_config', { config: localDraft });
            await invoke('api_save_transcript_config', {
              provider: 'meeting-api',
              model: localDraft.model,
              apiKey: null,
            });
            setMeetingApiConfig(localDraft);
            setTranscriptModelConfig({
              provider: 'meeting-api',
              model: localDraft.model,
              apiKey: null,
            });
            window.dispatchEvent(new Event('meeting-api-config-updated'));
            toast.success(
              `已切换至本地转写 · ${formatActiveTranscriptionLabel('meeting-api', localDraft.model, localDraft)}`
            );
            return { switched: true };
          }
        }

        const [qwenList, whisperList, parakeetList] = await Promise.all([
          invoke<QwenListedModel[]>('qwen_asr_list_models').catch(() => []),
          invoke<RawLocalModel[]>('whisper_get_available_models').catch(() => []),
          invoke<RawLocalModel[]>('parakeet_get_available_models').catch(() => []),
        ]);

        const available = {
          qwen: qwenList.filter((m) => m.status?.type === 'available').map((m) => m.name),
          whisper: whisperList.filter((m) => m.status === 'Available').map((m) => m.name),
          parakeet: parakeetList.filter((m) => m.status === 'Available').map((m) => m.name),
        };

        const picked = pickBestAvailableLocalModel(available, savedLocal);
        if (!picked) {
          const reason = '本地暂未下载转写模型，请先选择一个适合设备的模型下载';
          toast.info('需要先下载本地转写模型', { description: reason });
          onNeedsSetup?.('local', reason);
          return { switched: false, needsSetup: 'local', reason };
        }

        await invoke('api_save_transcript_config', {
          provider: picked.provider,
          model: picked.model,
          apiKey: null,
        });
        saveLocalProfile(picked);
        setTranscriptModelConfig({
          provider: picked.provider,
          model: picked.model,
          apiKey: null,
        });
        window.dispatchEvent(new Event('meeting-api-config-updated'));
        toast.success(
          `已切换至本地转写 · ${formatActiveTranscriptionLabel(picked.provider, picked.model)}`
        );
        return { switched: true };
      } catch (error) {
        toast.error('切换转写模式失败', { description: String(error) });
        return { switched: false, reason: String(error) };
      } finally {
        setIsSwitching(false);
      }
    },
    [activeMode, isLocked, isSwitching, loadMeetingApi, meetingApiConfig, setTranscriptModelConfig]
  );

  return {
    activeMode,
    activeModelLabel,
    meetingApiConfig,
    isSwitching,
    isLocked,
    switchMode,
  };
}
