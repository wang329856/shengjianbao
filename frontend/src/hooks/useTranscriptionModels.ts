import { useState, useCallback, useRef, useEffect } from 'react';
import { BAILIAN_FILETRANS_MODEL, MeetingApiConfig } from '@/lib/meeting-api';
import { invoke } from '@tauri-apps/api/core';

export interface RawModelInfo {
  name: string;
  size_mb: number;
  status: 'Available' | 'Missing' | { Downloading: { progress: number } } | { Error: string };
}

interface RawQwenModelInfo {
  name: string;
  display_name?: string;
  size_mb: number;
  status: { type?: string } | string;
}

export interface ModelOption {
  provider: 'qwen' | 'whisper' | 'parakeet' | 'meeting-api' | 'bailian-filetrans';
  name: string;
  displayName: string;
  size_mb: number;
}

interface TranscriptModelConfig {
  provider?: string;
  model?: string;
}

/**
 * Custom hook for fetching and managing transcription models (Whisper and Parakeet).
 *
 * This hook centralizes the model fetching logic that was previously duplicated
 * in ImportAudioDialog and RetranscribeDialog components.
 *
 * @param transcriptModelConfig - User's saved model configuration from context
 * @returns Object containing available models, selected model key, loading state, and fetch function
 */
export function useTranscriptionModels(transcriptModelConfig: TranscriptModelConfig | undefined, purpose: 'import' | 'retranscription' = 'import') {
  const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState<string>('');
  const [loadingModels, setLoadingModels] = useState(false);
  // Track whether the user has manually changed the model selection
  const userSelectedRef = useRef(false);
  const requestRef = useRef(0);

  // Wrap setSelectedModelKey to track user-initiated changes
  const setSelectedModelKeyWithTracking = useCallback((key: string) => {
    userSelectedRef.current = true;
    setSelectedModelKey(key);
  }, []);

  const fetchModels = useCallback(async () => {
    const request = ++requestRef.current;
    setLoadingModels(true);
    const allModels: ModelOption[] = [];

    // Fetch built-in Qwen3-ASR models
    try {
      const qwenModels = await invoke<RawQwenModelInfo[]>('qwen_asr_list_models');
      const availableQwen = (Array.isArray(qwenModels) ? qwenModels : [])
        .filter((m) => typeof m.status === 'object' && m.status !== null && m.status.type === 'available')
        .map((m) => ({
          provider: 'qwen' as const,
          name: m.name,
          displayName: `🎙️ 本地 Qwen3-ASR：${m.display_name || m.name}`,
          size_mb: m.size_mb,
        }));
      allModels.push(...availableQwen);
    } catch (err) {
      console.error('Failed to fetch Qwen3-ASR models:', err);
    }

    // Fetch Whisper models
    try {
      const whisperModels = await invoke<RawModelInfo[]>('whisper_get_available_models');
      const availableWhisper = whisperModels
        .filter((m) => m.status === 'Available')
        .map((m) => ({
          provider: 'whisper' as const,
          name: m.name,
          displayName: `🏠 本地 Whisper：${m.name}`,
          size_mb: m.size_mb,
        }));
      allModels.push(...availableWhisper);
    } catch (err) {
      console.error('Failed to fetch Whisper models:', err);
    }

    // Fetch Parakeet models
    try {
      const parakeetModels = await invoke<RawModelInfo[]>('parakeet_get_available_models');
      const availableParakeet = parakeetModels
        .filter((m) => m.status === 'Available')
        .map((m) => ({
          provider: 'parakeet' as const,
          name: m.name,
          displayName: `⚡ 本地 Parakeet：${m.name}`,
          size_mb: m.size_mb,
        }));
      allModels.push(...availableParakeet);
    } catch (err) {
      console.error('Failed to fetch Parakeet models:', err);
    }

    let meetingConfig: MeetingApiConfig | undefined;
    if (purpose === 'retranscription') {
      try { meetingConfig = await invoke<MeetingApiConfig>('get_meeting_api_config'); } catch { /* Local models remain available. */ }
      if (meetingConfig?.filetrans?.cloudConsent && meetingConfig.filetrans.apiKey.trim() && meetingConfig.filetrans.endpoint.trim()) {
        allModels.unshift({ provider: 'bailian-filetrans', name: BAILIAN_FILETRANS_MODEL, displayName: `百炼云端：${BAILIAN_FILETRANS_MODEL}`, size_mb: 0 });
      }
    }
    if (transcriptModelConfig?.provider === 'meeting-api' && meetingConfig?.protocol !== 'bailian-streaming' && !transcriptModelConfig.model?.endsWith('-streaming') && transcriptModelConfig.model) {
      allModels.unshift({ provider: 'meeting-api', name: transcriptModelConfig.model,
        displayName: `中文会议 API：${transcriptModelConfig.model}`, size_mb: 0 });
    }
    if (request !== requestRef.current) return;
    setAvailableModels(allModels);

    // Set default model based on user's saved configuration
    const configuredProvider = transcriptModelConfig?.provider || '';
    const configuredModel = transcriptModelConfig?.model || '';

    // Try to match the configured model
    // Note: 'localWhisper' in config maps to 'whisper' provider in model list
    const preferredFiletrans = purpose === 'retranscription' && transcriptModelConfig?.provider === 'meeting-api' && meetingConfig?.protocol === 'bailian-streaming' ? allModels.find(m => m.provider === 'bailian-filetrans') : undefined;
    const configuredMatch = preferredFiletrans ?? allModels.find(
      (m) =>
        (configuredProvider === 'qwen' && m.provider === 'qwen' && m.name === configuredModel) ||
        (configuredProvider === 'localWhisper' && m.provider === 'whisper' && m.name === configuredModel) ||
        (configuredProvider === 'parakeet' && m.provider === 'parakeet' && m.name === configuredModel) ||
        (configuredProvider === 'meeting-api' && m.provider === 'meeting-api' && m.name === configuredModel)
    );

    setSelectedModelKey(previous => {
      if (userSelectedRef.current && allModels.some(model => `${model.provider}:${model.name}` === previous)) return previous;
      const fallback = configuredMatch ?? allModels[0];
      return fallback ? `${fallback.provider}:${fallback.name}` : '';
    });

    setLoadingModels(false);
  }, [transcriptModelConfig, purpose]);

  useEffect(() => {
    if (purpose !== 'retranscription' || typeof window === 'undefined') return;
    const refresh = () => { void fetchModels(); };
    window.addEventListener('meeting-api-config-updated', refresh);
    return () => { window.removeEventListener('meeting-api-config-updated', refresh); };
  }, [fetchModels, purpose]);

  // Reset user selection tracking (call when dialog opens fresh)
  const resetSelection = useCallback(() => {
    userSelectedRef.current = false;
  }, []);

  return {
    availableModels,
    selectedModelKey,
    setSelectedModelKey: setSelectedModelKeyWithTracking,
    loadingModels,
    fetchModels,
    resetSelection,
  };
}
