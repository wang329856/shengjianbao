'use client';

import React, { useState, useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { AlertCircle, Check, Download, Trash2 } from 'lucide-react';
import {
  ModelStatus,
  ParakeetAPI,
  ParakeetDownloadProgressEvent,
  ParakeetModelInfo,
  formatFileSize,
  getModelDisplayInfo,
  getModelDisplayName,
} from '../lib/parakeet';
import { saveLocalProfile } from '@/lib/transcription-profiles';
import { Button } from '@/components/ui/button';
import { ModelRecommendationBadges } from './ModelRecommendationBadges';

interface ParakeetModelManagerProps {
  selectedModel?: string;
  onModelSelect?: (modelName: string) => void;
  className?: string;
  autoSave?: boolean;
}

export function ParakeetModelManager({
  selectedModel,
  onModelSelect,
  className = '',
  autoSave = false,
}: ParakeetModelManagerProps) {
  const [models, setModels] = useState<ParakeetModelInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [listenersReady, setListenersReady] = useState(false);
  const [downloadingModels, setDownloadingModels] = useState<Set<string>>(new Set());
  const [cancellingModels, setCancellingModels] = useState<Set<string>>(new Set());

  const onModelSelectRef = useRef(onModelSelect);
  const autoSaveRef = useRef(autoSave);

  useEffect(() => {
    onModelSelectRef.current = onModelSelect;
    autoSaveRef.current = autoSave;
  }, [onModelSelect, autoSave]);

  const progressThrottleRef = useRef<Map<string, { progress: number; timestamp: number }>>(new Map());
  const latestStatusByModelRef = useRef<Map<string, ModelStatus>>(new Map());

  const clearCancellingModel = (modelName: string) => {
    setCancellingModels((prev) => {
      const next = new Set(prev);
      next.delete(modelName);
      return next;
    });
  };

  useEffect(() => {
    if (initialized || !listenersReady) return;

    const initializeModels = async () => {
      try {
        setLoading(true);
        await ParakeetAPI.init();
        const modelList = await ParakeetAPI.getAvailableModels();
        setModels(
          modelList.map((model) => ({
            ...model,
            status: latestStatusByModelRef.current.get(model.name) ?? model.status,
          }))
        );
        setInitialized(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载模型失败');
        toast.error('加载 Parakeet 模型失败', {
          description: err instanceof Error ? err.message : '未知错误',
          duration: 5000,
        });
      } finally {
        setLoading(false);
      }
    };

    void initializeModels();
  }, [initialized, listenersReady]);

  useEffect(() => {
    let disposed = false;
    let registeredUnlisteners: Array<() => void> = [];

    const setupListeners = async () => {
      const registrations = await Promise.allSettled([
        listen<ParakeetDownloadProgressEvent>('parakeet-model-download-progress', (event) => {
          const { modelName, progress, status } = event.payload;
          if (status === 'cancelled') {
            latestStatusByModelRef.current.set(modelName, 'Missing');
            progressThrottleRef.current.delete(modelName);
            clearCancellingModel(modelName);
            setDownloadingModels((prev) => {
              const next = new Set(prev);
              next.delete(modelName);
              return next;
            });
            setModels((prevModels) =>
              prevModels.map((model) =>
                model.name === modelName ? { ...model, status: 'Missing' as ModelStatus } : model
              )
            );
            toast.info(`已取消下载 ${getModelDisplayName(modelName)}`, { duration: 3000 });
            return;
          }

          const modelStatus: ModelStatus =
            status === 'completed' ? 'Available' : { Downloading: { progress } };
          latestStatusByModelRef.current.set(modelName, modelStatus);

          const now = Date.now();
          const throttleData = progressThrottleRef.current.get(modelName);
          const shouldUpdate =
            !throttleData ||
            now - throttleData.timestamp > 300 ||
            Math.abs(progress - throttleData.progress) >= 5;

          if (shouldUpdate) {
            progressThrottleRef.current.set(modelName, { progress, timestamp: now });
            setModels((prevModels) =>
              prevModels.map((model) =>
                model.name === modelName ? { ...model, status: modelStatus } : model
              )
            );
          }
        }),
        listen<{ modelName: string }>('parakeet-model-download-complete', (event) => {
          const { modelName } = event.payload;
          const displayName = getModelDisplayInfo(modelName)?.friendlyName || modelName;
          latestStatusByModelRef.current.set(modelName, 'Available');
          clearCancellingModel(modelName);

          setModels((prevModels) =>
            prevModels.map((model) =>
              model.name === modelName ? { ...model, status: 'Available' as ModelStatus } : model
            )
          );
          setDownloadingModels((prev) => {
            const newSet = new Set(prev);
            newSet.delete(modelName);
            return newSet;
          });
          progressThrottleRef.current.delete(modelName);

          toast.success(`${displayName} 已就绪`, { duration: 4000 });

          if (onModelSelectRef.current) {
            saveLocalProfile({ provider: 'parakeet', model: modelName });
            onModelSelectRef.current(modelName);
            if (autoSaveRef.current) {
              void saveModelSelection(modelName);
            }
          }
        }),
        listen<{ modelName: string; error: string }>('parakeet-model-download-error', (event) => {
          const { modelName, error: errMsg } = event.payload;
          const displayName = getModelDisplayInfo(modelName)?.friendlyName || modelName;
          latestStatusByModelRef.current.set(modelName, { Error: errMsg });
          clearCancellingModel(modelName);

          setModels((prevModels) =>
            prevModels.map((model) =>
              model.name === modelName
                ? { ...model, status: { Error: errMsg } as ModelStatus }
                : model
            )
          );
          setDownloadingModels((prev) => {
            const newSet = new Set(prev);
            newSet.delete(modelName);
            return newSet;
          });
          progressThrottleRef.current.delete(modelName);

          toast.error(`下载 ${displayName} 失败`, {
            description: errMsg,
            duration: 6000,
          });
        }),
      ]);

      const unlisteners = registrations.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : []
      );
      const failedRegistration = registrations.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
      );

      if (disposed || failedRegistration) {
        unlisteners.forEach((unlisten) => unlisten());
        if (!disposed && failedRegistration) {
          setError(String(failedRegistration.reason ?? '无法监听 Parakeet 模型更新'));
          setLoading(false);
        }
        return;
      }

      registeredUnlisteners = unlisteners;
      setListenersReady(true);
    };

    void setupListeners();

    return () => {
      disposed = true;
      registeredUnlisteners.forEach((unlisten) => unlisten());
    };
  }, []);

  const saveModelSelection = async (modelName: string) => {
    try {
      await invoke('api_save_transcript_config', {
        provider: 'parakeet',
        model: modelName,
        apiKey: null,
      });
      window.dispatchEvent(new Event('meeting-api-config-updated'));
    } catch (err) {
      console.error('Failed to save model selection:', err);
    }
  };

  const cancelDownload = async (modelName: string) => {
    setCancellingModels((prev) => new Set([...prev, modelName]));
    try {
      await ParakeetAPI.cancelDownload(modelName);
    } catch (err) {
      clearCancellingModel(modelName);
      toast.error('取消下载失败', { description: String(err) });
    }
  };

  const downloadModel = async (modelName: string) => {
    if (downloadingModels.has(modelName) || cancellingModels.has(modelName)) return;
    clearCancellingModel(modelName);
    try {
      setDownloadingModels((prev) => new Set([...prev, modelName]));
      setModels((prevModels) =>
        prevModels.map((model) =>
          model.name === modelName
            ? { ...model, status: { Downloading: { progress: 0 } } as ModelStatus }
            : model
        )
      );
      await ParakeetAPI.downloadModel(modelName);
    } catch (err) {
      setDownloadingModels((prev) => {
        const newSet = new Set(prev);
        newSet.delete(modelName);
        return newSet;
      });
      setModels((prev) =>
        prev.map((model) =>
          model.name === modelName ? { ...model, status: { Error: String(err) } } : model
        )
      );
    }
  };

  const selectModel = async (modelName: string) => {
    saveLocalProfile({ provider: 'parakeet', model: modelName });
    onModelSelect?.(modelName);
    if (autoSave) {
      await saveModelSelection(modelName);
    }
    toast.success(`已切换到 Parakeet · ${getModelDisplayName(modelName)}`, { duration: 3000 });
  };

  const deleteModel = async (modelName: string) => {
    try {
      await ParakeetAPI.deleteCorruptedModel(modelName);
      const modelList = await ParakeetAPI.getAvailableModels();
      setModels(modelList);
      toast.success('模型已删除');
      if (selectedModel === modelName && onModelSelect) {
        onModelSelect('');
      }
    } catch (err) {
      toast.error('删除失败', { description: String(err) });
    }
  };

  if (loading) {
    return (
      <div className={`space-y-3 ${className}`}>
        <div className="animate-pulse space-y-3">
          <div className="h-20 rounded-2xl bg-secondary/70" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={`rounded-2xl border border-destructive/30 bg-destructive/10 p-4 ${className}`}>
        <p className="text-sm font-medium text-destructive">加载 Parakeet 模型失败</p>
        <p className="mt-1 text-xs text-muted-foreground">{error}</p>
      </div>
    );
  }

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="flex items-start gap-2.5 rounded-2xl border border-warning/35 bg-warning/10 p-3.5 text-xs text-warning">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-semibold">不建议用于中文会议</p>
          <p className="mt-0.5 text-foreground/80">
            Parakeet 主要面向英语及部分欧洲语言，中文会议请优先使用 Qwen3-ASR 或 Whisper。
          </p>
        </div>
      </div>

      {models.map((model) => {
        const displayInfo = getModelDisplayInfo(model.name);
        const displayName = displayInfo?.friendlyName || model.name;
        const isAvailable = model.status === 'Available';
        const isMissing = model.status === 'Missing';
        const isError = typeof model.status === 'object' && 'Error' in model.status;
        const isCorrupted = typeof model.status === 'object' && 'Corrupted' in model.status;
        const downloadProgress =
          typeof model.status === 'object' && 'Downloading' in model.status
            ? model.status.Downloading.progress
            : null;
        const isCancelling = cancellingModels.has(model.name);
        const isSelected = selectedModel === model.name;

        return (
          <div
            key={model.name}
            className={`rounded-2xl border p-4 transition-all ${
              isSelected && isAvailable
                ? 'border-primary bg-accent/65 ring-1 ring-primary/30'
                : isAvailable
                  ? 'cursor-pointer border-border/75 bg-card/65 hover:border-primary/40'
                  : 'border-border/60 bg-card/40'
            }`}
            onClick={() => {
              if (isAvailable) void selectModel(model.name);
            }}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-semibold text-foreground">
                    Parakeet {displayName}
                  </h4>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-secondary-foreground">
                    {formatFileSize(model.size_mb)}
                  </span>
                  {isAvailable && (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                      已下载
                    </span>
                  )}
                  {isSelected && isAvailable && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                      <Check className="h-3 w-3" />
                      当前选中
                    </span>
                  )}
                </div>

                <ModelRecommendationBadges
                  compact
                  chineseCapability={{
                    level: 1,
                    label: '偏英文',
                    detail: '主要适用于英语及欧洲语言',
                  }}
                  deviceLoad={{
                    level: model.quantization === 'Int8' ? 'low' : 'medium',
                    label: model.quantization === 'Int8' ? '低负载' : '中等负载',
                    requirement: 'CPU 可运行',
                  }}
                />
              </div>

              <div className="flex shrink-0 items-center gap-2 self-end sm:self-start">
                {isAvailable && !isCancelling && !isSelected && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        void selectModel(model.name);
                      }}
                    >
                      使用此模型
                    </Button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteModel(model.name);
                      }}
                      className="focus-ring rounded-lg p-2 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                      title="删除模型"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                )}
                {isMissing && !isCancelling && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      void downloadModel(model.name);
                    }}
                  >
                    <Download className="mr-1.5 h-3.5 w-3.5" />
                    下载
                  </Button>
                )}
                {(isError || isCorrupted) && !isCancelling && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      void downloadModel(model.name);
                    }}
                  >
                    重新下载
                  </Button>
                )}
              </div>
            </div>

            {(downloadProgress !== null || isCancelling) && (
              <div className="mt-3 border-t border-border/60 pt-3">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">
                    {isCancelling ? '正在取消…' : `正在下载… ${Math.round(downloadProgress ?? 0)}%`}
                  </span>
                  {!isCancelling && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void cancelDownload(model.name);
                      }}
                      className="text-xs font-medium text-muted-foreground hover:text-destructive"
                    >
                      取消
                    </button>
                  )}
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, downloadProgress ?? 0))}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
