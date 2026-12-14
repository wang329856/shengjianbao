import { invoke } from '@tauri-apps/api/core';
import type { ModelConfig } from '../components/ModelSettingsModal';

export async function saveSummarySettings(config: ModelConfig) {
  return invoke('api_save_model_config', {
    provider: config.provider, model: config.model, whisperModel: config.whisperModel,
    apiKey: config.apiKey ?? null, ollamaEndpoint: config.ollamaEndpoint ?? null,
    customConfig: config.provider === 'custom-openai' ? {
      endpoint: config.customOpenAIEndpoint, model: config.customOpenAIModel,
      apiKey: config.customOpenAIApiKey ?? null, maxTokens: config.maxTokens ?? null,
      temperature: config.temperature ?? null, topP: config.topP ?? null,
      reasoningProtocol: config.reasoningProtocol ?? null, reasoningEffort: config.reasoningEffort ?? null,
    } : null,
  });
}
