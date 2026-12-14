'use client';

import { useEffect } from 'react';
import { X } from 'lucide-react';
import { ModelConfig } from '@/components/ModelSettingsModal';
import { PreferenceSettings } from '@/components/PreferenceSettings';
import { DeviceSelection } from '@/components/DeviceSelection';
import { LanguageSelection } from '@/components/LanguageSelection';
import { TranscriptSettings } from '@/components/TranscriptSettings';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';

type modalType =
  | 'modelSettings'
  | 'deviceSettings'
  | 'languageSettings'
  | 'modelSelector'
  | 'errorAlert'
  | 'chunkDropWarning';

import type { TranscriptionMode } from '@/lib/transcription-profiles';

interface SettingsModalsProps {
  modals: {
    modelSettings: boolean;
    deviceSettings: boolean;
    languageSettings: boolean;
    modelSelector: boolean;
    errorAlert: boolean;
    chunkDropWarning: boolean;
  };
  messages: {
    errorAlert: string;
    chunkDropWarning: string;
    modelSelector: string;
  };
  modelSelectorTab?: TranscriptionMode;
  onClose: (name: modalType) => void;
}

export function SettingsModals({ modals, messages, modelSelectorTab, onClose }: SettingsModalsProps) {
  const {
    modelConfig,
    setModelConfig,
    models,
    modelOptions,
    error,
    selectedDevices,
    setSelectedDevices,
    selectedLanguage,
    setSelectedLanguage,
    transcriptModelConfig,
    setTranscriptModelConfig,
  } = useConfig();

  const { isRecording } = useRecordingState();

  useEffect(() => {
    const anyOpen = Object.values(modals).some(Boolean);
    if (!anyOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      (Object.keys(modals) as modalType[]).forEach((key) => {
        if (modals[key]) onClose(key);
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modals, onClose]);

  return (
    <>
      {/* Legacy Settings Modal */}
      {modals.modelSettings && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="偏好设置"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => onClose('modelSettings')}
        >
          <div
            className="glass-dock flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
              <h3 className="text-lg font-semibold text-foreground">偏好设置</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => onClose('modelSettings')}
                className="focus-ring rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="custom-scrollbar flex-1 space-y-8 overflow-y-auto p-6">
              <PreferenceSettings />

              <div className="border-t border-border/60 pt-8">
                <h4 className="mb-4 text-base font-semibold text-foreground">AI 模型配置</h4>
                <div className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-foreground">
                      纪要模型
                    </label>
                    <div className="flex gap-2">
                      <select
                        className="focus-ring rounded-xl border border-input bg-card/85 px-3 py-2 text-sm text-foreground"
                        value={modelConfig.provider}
                        onChange={(e) => {
                          const provider = e.target.value as ModelConfig['provider'];
                          setModelConfig({
                            ...modelConfig,
                            provider,
                            model: modelOptions[provider][0],
                          });
                        }}
                      >
                        <option value="builtin-ai">内置 AI</option>
                        <option value="local-agent">本地 Agent CLI</option>
                        <option value="claude">Claude</option>
                        <option value="groq">Groq</option>
                        <option value="ollama">Ollama</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="openai">OpenAI</option>
                      </select>

                      <select
                        className="focus-ring flex-1 rounded-xl border border-input bg-card/85 px-3 py-2 text-sm text-foreground"
                        value={modelConfig.model}
                        onChange={(e) =>
                          setModelConfig((prev: ModelConfig) => ({
                            ...prev,
                            model: e.target.value,
                          }))
                        }
                      >
                        {modelOptions[modelConfig.provider].map((model: string) => (
                          <option key={model} value={model}>
                            {model}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {modelConfig.provider === 'ollama' && (
                    <div>
                      <h4 className="mb-3 text-sm font-semibold text-foreground">
                        可用的 Ollama 模型
                      </h4>
                      {error && (
                        <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                          {error}
                        </div>
                      )}
                      <div className="custom-scrollbar grid max-h-[360px] gap-3 overflow-y-auto pr-1">
                        {models.map((model) => (
                          <button
                            type="button"
                            key={model.id}
                            className={`focus-ring rounded-xl border p-4 text-left transition-all ${
                              modelConfig.model === model.name
                                ? 'border-primary bg-accent/70 ring-1 ring-primary/30'
                                : 'border-border/70 bg-card/60 hover:border-primary/40'
                            }`}
                            onClick={() =>
                              setModelConfig((prev: ModelConfig) => ({
                                ...prev,
                                model: model.name,
                              }))
                            }
                          >
                            <h3 className="font-semibold text-foreground">{model.name}</h3>
                            <p className="mt-1 text-xs text-muted-foreground">大小：{model.size}</p>
                            <p className="text-xs text-muted-foreground">
                              更新时间：{model.modified}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-border/60 px-6 py-4">
              <Button type="button" onClick={() => onClose('modelSettings')}>
                完成
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Device Settings Modal */}
      {modals.deviceSettings && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="音频设备设置"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => onClose('deviceSettings')}
        >
          <div
            className="glass-dock w-full max-w-md rounded-2xl p-6 text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-foreground">音频设备设置</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => onClose('deviceSettings')}
                className="focus-ring rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <DeviceSelection
              selectedDevices={selectedDevices}
              onDeviceChange={setSelectedDevices}
              disabled={isRecording}
            />

            <div className="mt-6 flex justify-end">
              <Button
                type="button"
                onClick={() => {
                  const micDevice = selectedDevices.micDevice || 'Default';
                  const systemDevice = selectedDevices.systemDevice || 'Default';
                  toast.success('已选择设备', {
                    description: `麦克风：${micDevice}，系统声音：${systemDevice}`,
                  });
                  onClose('deviceSettings');
                }}
              >
                完成
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Language Settings Modal */}
      {modals.languageSettings && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="语言设置"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => onClose('languageSettings')}
        >
          <div
            className="glass-dock w-full max-w-md rounded-2xl p-6 text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-foreground">语言设置</h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => onClose('languageSettings')}
                className="focus-ring rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <LanguageSelection
              selectedLanguage={selectedLanguage}
              onLanguageChange={setSelectedLanguage}
              disabled={isRecording}
              provider={transcriptModelConfig.provider}
            />

            <div className="mt-6 flex justify-end">
              <Button type="button" onClick={() => onClose('languageSettings')}>
                完成
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Model Selection Modal */}
      {modals.modelSelector && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="转写模型设置"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => onClose('modelSelector')}
        >
          <div
            className="glass-dock flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
              <h3 className="text-lg font-semibold text-foreground">
                {messages.modelSelector ? '请先配置语音识别' : '转写模型设置'}
              </h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => onClose('modelSelector')}
                className="focus-ring rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="custom-scrollbar flex-1 overflow-y-auto p-6">
              {messages.modelSelector && (
                <div className="mb-4 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-foreground">
                  {messages.modelSelector}
                </div>
              )}
              <TranscriptSettings
                transcriptModelConfig={transcriptModelConfig}
                setTranscriptModelConfig={setTranscriptModelConfig}
                initialMode={modelSelectorTab}
                onModelSelect={() => onClose('modelSelector')}
              />
            </div>

            <div className="flex items-center justify-end border-t border-border/60 bg-card/45 px-6 py-3.5">
              <Button type="button" variant="outline" onClick={() => onClose('modelSelector')}>
                {messages.modelSelector ? '关闭' : '完成'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Error Alert Modal */}
      {modals.errorAlert && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="录音已停止"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => onClose('errorAlert')}
        >
          <Alert
            variant="destructive"
            className="glass-dock mx-4 max-w-md border-destructive/40"
            onClick={(e) => e.stopPropagation()}
          >
            <AlertTitle className="font-semibold text-destructive">录音已停止</AlertTitle>
            <AlertDescription className="mt-1 text-foreground/85">
              {messages.errorAlert}
              <button
                type="button"
                onClick={() => onClose('errorAlert')}
                className="ml-2 font-medium text-destructive underline"
              >
                关闭
              </button>
            </AlertDescription>
          </Alert>
        </div>
      )}

      {/* Chunk Drop Warning Modal */}
      {modals.chunkDropWarning && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="转写性能提示"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm animate-fade-in"
          onClick={() => onClose('chunkDropWarning')}
        >
          <Alert
            className="glass-dock mx-4 max-w-lg border-warning/40"
            onClick={(e) => e.stopPropagation()}
          >
            <AlertTitle className="font-semibold text-warning">转写性能提示</AlertTitle>
            <AlertDescription className="mt-1 text-foreground/85">
              {messages.chunkDropWarning}
              <button
                type="button"
                onClick={() => onClose('chunkDropWarning')}
                className="ml-2 font-medium text-warning underline"
              >
                关闭
              </button>
            </AlertDescription>
          </Alert>
        </div>
      )}
    </>
  );
}
