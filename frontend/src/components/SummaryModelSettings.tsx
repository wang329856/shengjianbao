'use client';

import { saveSummarySettings } from '@/lib/summary-settings-api';
import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Sparkles, Wand2 } from 'lucide-react';
import { ModelConfig, ModelSettingsModal } from '@/components/ModelSettingsModal';
import { SummaryLanguageSettings } from '@/components/SummaryLanguageSettings';
import { TemplateManager } from '@/components/TemplateManager';
import { Switch } from './ui/switch';
import { useConfig } from '@/contexts/ConfigContext';
import { BentoCard } from '@/components/design-system/BentoGrid';

interface SummaryModelSettingsProps {
  refetchTrigger?: number;
}

export function SummaryModelSettings({ refetchTrigger }: SummaryModelSettingsProps) {
  const [modelConfig, setModelConfig] = useState<ModelConfig>({
    provider: 'ollama',
    model: 'qwen3:8b',
    whisperModel: 'large-v3',
    apiKey: null,
    ollamaEndpoint: null,
  });

  const { isAutoSummary, toggleIsAutoSummary } = useConfig();

  const fetchModelConfig = useCallback(async () => {
    try {
      const data = (await invoke('api_get_model_config')) as any;
      if (data && data.provider !== null) {
        if (data.provider !== 'ollama' && data.provider !== 'builtin-ai' && data.provider !== 'local-agent' && !data.apiKey) {
          try {
            const apiKeyData = (await invoke('api_get_api_key', {
              provider: data.provider,
            })) as string;
            data.apiKey = apiKeyData;
          } catch (err) {
            console.error('Failed to fetch API key:', err);
          }
        }
        if (data.provider === 'custom-openai') {
          try {
            const customConfig = (await invoke('api_get_custom_openai_config')) as any;
            if (customConfig) {
              data.customOpenAIDisplayName = customConfig.displayName || null;
              data.customOpenAIEndpoint = customConfig.endpoint || null;
              data.customOpenAIModel = customConfig.model || null;
              data.customOpenAIApiKey = customConfig.apiKey || null;
              data.maxTokens = customConfig.maxTokens || null;
              data.temperature = customConfig.temperature || null;
              data.topP = customConfig.topP || null;
              data.model = customConfig.model || data.model;
            }
          } catch (err) {
            console.error('Failed to fetch custom OpenAI config:', err);
          }
        }
        setModelConfig(data);
      }
    } catch (error) {
      console.error('Failed to fetch model config:', error);
      toast.error('加载模型设置失败');
    }
  }, []);

  useEffect(() => {
    void fetchModelConfig();
  }, [fetchModelConfig]);

  useEffect(() => {
    if (refetchTrigger !== undefined && refetchTrigger > 0) {
      void fetchModelConfig();
    }
  }, [refetchTrigger, fetchModelConfig]);

  useEffect(() => {
    const setupListener = async () => {
      const { listen } = await import('@tauri-apps/api/event');
      return listen<ModelConfig>('model-config-updated', (event) => {
        setModelConfig(event.payload);
      });
    };

    let cleanup: (() => void) | undefined;
    void setupListener().then((fn) => {
      cleanup = fn;
    });

    return () => {
      cleanup?.();
    };
  }, []);

  const handleSaveModelConfig = async (config: ModelConfig) => {
    try {
      await saveSummarySettings(config);
      setModelConfig(config);
      const { emit } = await import('@tauri-apps/api/event');
      await emit('model-config-updated', config);
    } catch (error) {
      console.error('Error saving model config:', error);
      throw error;
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Summary Model Configuration */}
      <BentoCard className="p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-base font-semibold text-foreground">纪要模型</h3>
        </div>
        <ModelSettingsModal
          modelConfig={modelConfig}
          setModelConfig={setModelConfig}
          onSave={handleSaveModelConfig}
          skipInitialFetch={true}
        />
      </BentoCard>

      {/* 2. Auto Summary Toggle */}
      <BentoCard className="p-5 sm:p-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-foreground">会后自动生成纪要</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                会议录音结束并保存后，自动提炼会议要点、决议与待办
              </p>
            </div>
          </div>
          <Switch
            aria-label="会后自动生成纪要"
            checked={isAutoSummary}
            onCheckedChange={toggleIsAutoSummary}
          />
        </div>
      </BentoCard>

      {/* 3. Custom Summary Templates (Edit / Import / Export) */}
      <TemplateManager />

      {/* 4. Summary Output Language */}
      <SummaryLanguageSettings />
    </div>
  );
}
