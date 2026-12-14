'use client';

import React, { useState, useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Check, Download, FlaskConical, Globe, Loader2, Trash2 } from 'lucide-react';
import {
  ModelInfo,
  ModelStatus,
  formatFileSize,
  WhisperAPI,
} from '../lib/whisper';
import {
  getWhisperRecommendation,
  WHISPER_PRIMARY_MODEL_IDS,
} from '@/lib/model-recommendations';
import { saveLocalProfile } from '@/lib/transcription-profiles';
import type { ModelTestReport } from '@/lib/model-diagnostics';
import { Button } from '@/components/ui/button';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { ModelRecommendationBadges } from './ModelRecommendationBadges';
import { ModelTestPanel } from './ModelTestPanel';

interface ModelManagerProps {
  selectedModel?: string;
  onModelSelect?: (modelName: string) => void;
  className?: string;
  autoSave?: boolean;
}

export function ModelManager({
  selectedModel,
  onModelSelect,
  className = '',
  autoSave = false,
}: ModelManagerProps) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [downloadingModels, setDownloadingModels] = useState<Set<string>>(new Set());
  const [cancellingModels, setCancellingModels] = useState<Set<string>>(new Set());
  const [testingModel, setTestingModel] = useState<string | null>(null);
  const [testReports, setTestReports] = useState<Record<string, ModelTestReport>>({});

  const onModelSelectRef = useRef(onModelSelect);
  const autoSaveRef = useRef(autoSave);

  const progressThrottleRef = useRef<Map<string, { progress: number; timestamp: number }>>(new Map());
  const cancellationReconciliationModelsRef = useRef<Set<string>>(new Set());
  const cancellationReconcileTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    onModelSelectRef.current = onModelSelect;
    autoSaveRef.current = autoSave;
  }, [onModelSelect, autoSave]);

  const getPersistedDownloadingModels = (): Set<string> => {
    try {
      const saved = localStorage.getItem('downloading-models');
      return saved ? new Set<string>(JSON.parse(saved) as string[]) : new Set<string>();
    } catch {
      return new Set<string>();
    }
  };

  const updateDownloadingModels = (updater: (prev: Set<string>) => Set<string>) => {
    setDownloadingModels((prev) => {
      const newSet = updater(prev);
      try {
        localStorage.setItem('downloading-models', JSON.stringify(Array.from(newSet)));
      } catch {
        // Ignore storage quota errors
      }
      return newSet;
    });
  };

  const clearCancellationReconciliation = (modelName: string) => {
    cancellationReconciliationModelsRef.current.delete(modelName);
    const timer = cancellationReconcileTimersRef.current.get(modelName);
    if (timer !== undefined) {
      clearTimeout(timer);
      cancellationReconcileTimersRef.current.delete(modelName);
    }
    setCancellingModels((prev) => {
      const next = new Set(prev);
      next.delete(modelName);
      return next;
    });
  };

  const reconcileCancellation = (modelName: string) => {
    if (cancellationReconciliationModelsRef.current.has(modelName)) return;

    cancellationReconciliationModelsRef.current.add(modelName);
    setCancellingModels((prev) => new Set([...prev, modelName]));

    const scheduleNextCheck = () => {
      if (!cancellationReconciliationModelsRef.current.has(modelName)) return;
      const timer = setTimeout(() => {
        cancellationReconcileTimersRef.current.delete(modelName);
        void reconcile();
      }, 1000);
      cancellationReconcileTimersRef.current.set(modelName, timer);
    };

    const reconcile = async () => {
      try {
        const modelList = await WhisperAPI.getAvailableModels();
        if (!cancellationReconciliationModelsRef.current.has(modelName)) return;

        const model = modelList.find((candidate) => candidate.name === modelName);
        const isStillDownloading =
          typeof model?.status === 'object' && 'Downloading' in model.status;
        if (model && !isStillDownloading) {
          clearCancellationReconciliation(modelName);
          updateDownloadingModels((prev) => {
            const next = new Set(prev);
            next.delete(modelName);
            return next;
          });
          setModels(modelList);
          progressThrottleRef.current.delete(modelName);
          const displayName = getWhisperRecommendation(modelName).displayName;
          toast.info(
            model.status === 'Available'
              ? `${displayName} 已在取消前下载完成`
              : `已取消下载 ${displayName}`,
            { duration: 3000 }
          );
          return;
        }
      } catch (err) {
        console.warn('Failed to reconcile pending download cancellation:', err);
      }

      scheduleNextCheck();
    };

    void reconcile();
  };

  useEffect(() => {
    if (initialized) return;

    const initializeModels = async () => {
      try {
        setLoading(true);
        await WhisperAPI.init();
        const modelList = await WhisperAPI.getAvailableModels();

        const persistedDownloading = getPersistedDownloadingModels();
        const modelsWithDownloadState = modelList.map((model) => {
          if (persistedDownloading.has(model.name) && model.status !== 'Available') {
            if (
              (typeof model.status === 'object' && 'Corrupted' in model.status) ||
              model.status === 'Missing'
            ) {
              updateDownloadingModels((prev) => {
                const newSet = new Set(prev);
                newSet.delete(model.name);
                return newSet;
              });
              return model;
            }
            return { ...model, status: { Downloading: { progress: 0 } } as ModelStatus };
          }
          return model;
        });

        setModels(modelsWithDownloadState);
        setInitialized(true);
      } catch (err) {
        console.error('Failed to initialize Whisper:', err);
        setError(err instanceof Error ? err.message : '加载模型失败');
        toast.error('加载 Whisper 模型失败', {
          description: err instanceof Error ? err.message : '未知错误',
          duration: 5000,
        });
      } finally {
        setLoading(false);
      }
    };

    void initializeModels();
  }, [initialized]);

  useEffect(() => {
    let unlistenProgress: (() => void) | null = null;
    let unlistenComplete: (() => void) | null = null;
    let unlistenError: (() => void) | null = null;

    const setupListeners = async () => {
      unlistenProgress = await listen<{ modelName: string; progress: number }>(
        'model-download-progress',
        (event) => {
          const { modelName, progress } = event.payload;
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
                model.name === modelName
                  ? { ...model, status: { Downloading: { progress } } as ModelStatus }
                  : model
              )
            );
          }
        }
      );

      unlistenComplete = await listen<{ modelName: string }>(
        'model-download-complete',
        (event) => {
          const { modelName } = event.payload;
          const displayName = getWhisperRecommendation(modelName).displayName;

          clearCancellationReconciliation(modelName);
          setModels((prevModels) =>
            prevModels.map((model) =>
              model.name === modelName ? { ...model, status: 'Available' as ModelStatus } : model
            )
          );
          updateDownloadingModels((prev) => {
            const newSet = new Set(prev);
            newSet.delete(modelName);
            return newSet;
          });
          progressThrottleRef.current.delete(modelName);

          toast.success(`${displayName} 已下载完成`, {
            description: '模型已就绪，可立即用于会议转写',
            duration: 4000,
          });

          if (onModelSelectRef.current) {
            saveLocalProfile({ provider: 'localWhisper', model: modelName });
            onModelSelectRef.current(modelName);
            if (autoSaveRef.current) {
              void saveModelSelection(modelName);
            }
          }
        }
      );

      unlistenError = await listen<{ modelName: string; error: string }>(
        'model-download-error',
        (event) => {
          const { modelName, error: downloadErr } = event.payload;
          const displayName = getWhisperRecommendation(modelName).displayName;

          clearCancellationReconciliation(modelName);
          setModels((prevModels) =>
            prevModels.map((model) =>
              model.name === modelName
                ? { ...model, status: { Error: downloadErr } as ModelStatus }
                : model
            )
          );
          updateDownloadingModels((prev) => {
            const newSet = new Set(prev);
            newSet.delete(modelName);
            return newSet;
          });
          progressThrottleRef.current.delete(modelName);

          toast.error(`下载 ${displayName} 失败`, {
            description: downloadErr,
            duration: 6000,
            action: {
              label: '重试',
              onClick: () => void downloadModel(modelName),
            },
          });
        }
      );
    };

    void setupListeners();

    return () => {
      if (unlistenProgress) unlistenProgress();
      if (unlistenComplete) unlistenComplete();
      if (unlistenError) unlistenError();
      for (const timer of cancellationReconcileTimersRef.current.values()) {
        clearTimeout(timer);
      }
      cancellationReconcileTimersRef.current.clear();
      cancellationReconciliationModelsRef.current.clear();
    };
  }, []);

  const saveModelSelection = async (modelName: string) => {
    try {
      await invoke('api_save_transcript_config', {
        provider: 'localWhisper',
        model: modelName,
        apiKey: null,
      });
      window.dispatchEvent(new Event('meeting-api-config-updated'));
    } catch (err) {
      console.error('Failed to save model selection:', err);
    }
  };

  const cancelDownload = async (modelName: string) => {
    const displayName = getWhisperRecommendation(modelName).displayName;
    try {
      const outcome = await WhisperAPI.cancelDownload(modelName);
      reconcileCancellation(modelName);
      if (outcome === 'pending') {
        toast.info(`正在取消 ${displayName}…`, {
          description: '下载正在结束清理，请稍后重试。',
          duration: 4000,
        });
      }
    } catch (err) {
      toast.error('取消下载失败', {
        description: err instanceof Error ? err.message : '未知错误',
        duration: 4000,
      });
    }
  };

  const downloadModel = async (modelName: string) => {
    if (downloadingModels.has(modelName)) return;
    clearCancellationReconciliation(modelName);
    const displayName = getWhisperRecommendation(modelName).displayName;

    try {
      updateDownloadingModels((prev) => new Set([...prev, modelName]));
      setModels((prevModels) =>
        prevModels.map((model) =>
          model.name === modelName
            ? { ...model, status: { Downloading: { progress: 0 } } as ModelStatus }
            : model
        )
      );

      toast.info(`正在下载 ${displayName}…`, {
        description: '优先通过国内镜像加速下载，请耐心等待',
        duration: 4000,
      });

      await WhisperAPI.downloadModel(modelName);
    } catch (err) {
      updateDownloadingModels((prev) => {
        const newSet = new Set(prev);
        newSet.delete(modelName);
        return newSet;
      });
      const errorMessage = err instanceof Error ? err.message : '下载失败';
      setModels((prev) =>
        prev.map((model) =>
          model.name === modelName ? { ...model, status: { Error: errorMessage } } : model
        )
      );
    }
  };

  const selectModel = async (modelName: string) => {
    saveLocalProfile({ provider: 'localWhisper', model: modelName });
    onModelSelect?.(modelName);
    if (autoSave) {
      await saveModelSelection(modelName);
    }
    const rec = getWhisperRecommendation(modelName);
    toast.success(`已启用本地模型：${rec.shortName}`, { duration: 3000 });
  };

  const deleteModel = async (modelName: string) => {
    const displayName = getWhisperRecommendation(modelName).displayName;
    try {
      await WhisperAPI.deleteCorruptedModel(modelName);
      const modelList = await WhisperAPI.getAvailableModels();
      setModels(modelList);
      toast.success(`${displayName} 已删除`, {
        description: '磁盘空间已释放',
        duration: 3000,
      });
      if (selectedModel === modelName && onModelSelect) {
        onModelSelect('');
      }
    } catch (err) {
      toast.error(`删除 ${displayName} 失败`, {
        description: err instanceof Error ? err.message : '删除失败',
        duration: 4000,
      });
    }
  };

  const testModel = async (modelName: string) => {
    setTestingModel(modelName);
    const displayName = getWhisperRecommendation(modelName).shortName;
    try {
      const report = await invoke<ModelTestReport>('test_local_transcription_model', {
        provider: 'localWhisper',
        model: modelName,
      });
      setTestReports((prev) => ({ ...prev, [modelName]: report }));
      if (report.ok) {
        toast.success(`${displayName} 自检通过`, {
          description: `${report.backend} · 耗时 ${report.elapsedMs} ms`,
        });
      } else {
        toast.error(`${displayName} 自检未通过`, {
          description: report.summary,
        });
      }
    } catch (err) {
      toast.error('模型测试执行失败', { description: String(err) });
    } finally {
      setTestingModel(null);
    }
  };

  if (loading) {
    return (
      <div className={`space-y-3 ${className}`}>
        <div className="animate-pulse space-y-3">
          <div className="h-24 rounded-2xl bg-secondary/70" />
          <div className="h-24 rounded-2xl bg-secondary/70" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={`rounded-2xl border border-destructive/30 bg-destructive/10 p-4 ${className}`}>
        <p className="text-sm font-medium text-destructive">加载 Whisper 模型失败</p>
        <p className="mt-1 text-xs text-muted-foreground">{error}</p>
      </div>
    );
  }

  const primaryIds = WHISPER_PRIMARY_MODEL_IDS as readonly string[];
  const primaryModels = models
    .filter((m) => primaryIds.includes(m.name))
    .sort((a, b) => primaryIds.indexOf(a.name) - primaryIds.indexOf(b.name));
  const secondaryModels = models.filter((m) => !primaryIds.includes(m.name));
  const selectedIsSecondary = !!selectedModel && secondaryModels.some((m) => m.name === selectedModel);

  return (
    <div className={`space-y-3.5 ${className}`}>
      <div className="flex items-start gap-3 rounded-2xl border border-border/70 bg-secondary/45 p-3.5 text-xs text-muted-foreground">
        <Globe className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <div>
          <p className="font-semibold text-foreground">多语种通用备选（Whisper）</p>
          <p className="mt-0.5 leading-relaxed">
            纯中文或中英混合会议优先推荐 <strong>Qwen3-ASR</strong>；若会议涉及日语、韩语、欧洲语言或需要手动指定语言，可选用以下精选 Whisper 版本。
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {primaryModels.map((model) => (
          <WhisperModelCard
            key={model.name}
            model={model}
            isSelected={selectedModel === model.name}
            isRecommended={model.name === 'large-v3-turbo'}
            onSelect={() => {
              if (model.status === 'Available') void selectModel(model.name);
            }}
            onDownload={() => void downloadModel(model.name)}
            onCancel={() => void cancelDownload(model.name)}
            onDelete={() => void deleteModel(model.name)}
            onTest={() => void testModel(model.name)}
            isTesting={testingModel === model.name}
            testReport={testReports[model.name]}
            onDismissReport={() =>
              setTestReports((prev) => {
                const next = { ...prev };
                delete next[model.name];
                return next;
              })
            }
            isCancelling={cancellingModels.has(model.name)}
          />
        ))}
      </div>

      {secondaryModels.length > 0 && (
        <Accordion
          type="single"
          collapsible
          defaultValue={selectedIsSecondary ? 'more-whisper' : undefined}
          className="rounded-2xl border border-border/65 bg-card/45 px-4"
        >
          <AccordionItem value="more-whisper" className="border-none">
            <AccordionTrigger className="py-3 text-xs font-semibold text-muted-foreground hover:text-foreground hover:no-underline">
              展开更多 Whisper 版本（{secondaryModels.length} 个量化/轻量版）
            </AccordionTrigger>
            <AccordionContent>
              <div className="space-y-2.5 pb-2 pt-1">
                {secondaryModels.map((model) => (
                  <WhisperModelCard
                    key={model.name}
                    model={model}
                    isSelected={selectedModel === model.name}
                    isRecommended={false}
                    onSelect={() => {
                      if (model.status === 'Available') void selectModel(model.name);
                    }}
                    onDownload={() => void downloadModel(model.name)}
                    onCancel={() => void cancelDownload(model.name)}
                    onDelete={() => void deleteModel(model.name)}
                    onTest={() => void testModel(model.name)}
                    isTesting={testingModel === model.name}
                    testReport={testReports[model.name]}
                    onDismissReport={() =>
                      setTestReports((prev) => {
                        const next = { ...prev };
                        delete next[model.name];
                        return next;
                      })
                    }
                    isCancelling={cancellingModels.has(model.name)}
                    compact
                  />
                ))}
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  );
}

interface WhisperModelCardProps {
  model: ModelInfo;
  isSelected: boolean;
  isRecommended: boolean;
  onSelect: () => void;
  onDownload: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onTest: () => void;
  isTesting: boolean;
  testReport?: ModelTestReport;
  onDismissReport: () => void;
  isCancelling: boolean;
  compact?: boolean;
}

function WhisperModelCard({
  model,
  isSelected,
  isRecommended,
  onSelect,
  onDownload,
  onCancel,
  onDelete,
  onTest,
  isTesting,
  testReport,
  onDismissReport,
  isCancelling,
  compact = false,
}: WhisperModelCardProps) {
  const rec = getWhisperRecommendation(model.name);
  const isAvailable = model.status === 'Available';
  const isMissing = model.status === 'Missing';
  const isError = typeof model.status === 'object' && 'Error' in model.status;
  const isCorrupted = typeof model.status === 'object' && 'Corrupted' in model.status;
  const downloadProgress =
    typeof model.status === 'object' && 'Downloading' in model.status
      ? model.status.Downloading.progress
      : null;

  return (
    <div
      className={`rounded-2xl border p-4 transition-all ${
        isSelected && isAvailable
          ? 'border-primary bg-accent/65 ring-1 ring-primary/30 shadow-sm'
          : isAvailable
            ? 'cursor-pointer border-border/75 bg-card/65 hover:border-primary/45 hover:bg-card/90'
            : 'border-border/60 bg-card/40'
      }`}
      onClick={() => {
        if (isAvailable) onSelect();
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-foreground">{rec.displayName}</h4>
            {isRecommended && (
              <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">
                多语种推荐
              </span>
            )}
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-secondary-foreground">
              {formatFileSize(model.size_mb)}
            </span>
            {isAvailable && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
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

          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{rec.summary}</p>

          <ModelRecommendationBadges
            chineseCapability={rec.chineseCapability}
            deviceLoad={rec.deviceLoad}
            compact={compact}
          />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 self-end sm:self-start">
          {isAvailable && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isTesting}
              onClick={(e) => {
                e.stopPropagation();
                onTest();
              }}
            >
              {isTesting ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <FlaskConical className="mr-1.5 h-3.5 w-3.5" />
              )}
              {isTesting ? '测试中…' : '测试'}
            </Button>
          )}
          {isAvailable && !isSelected && (
            <Button
              type="button"
              size="sm"
              variant="default"
              onClick={(e) => {
                e.stopPropagation();
                onSelect();
              }}
            >
              使用此模型
            </Button>
          )}
          {isAvailable && !isSelected && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              className="focus-ring rounded-lg p-2 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
              title="删除模型以释放空间"
              aria-label={`删除 ${rec.displayName}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          {isMissing && (
            <Button
              type="button"
              size="sm"
              variant={isRecommended ? 'default' : 'outline'}
              onClick={(e) => {
                e.stopPropagation();
                onDownload();
              }}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              下载
            </Button>
          )}
          {downloadProgress === null && isError && (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={(e) => {
                e.stopPropagation();
                onDownload();
              }}
            >
              重试
            </Button>
          )}
          {isCorrupted && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
              >
                删除
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  onDownload();
                }}
              >
                重新下载
              </Button>
            </>
          )}
        </div>
      </div>

      {downloadProgress !== null && (
        <div className="mt-3 border-t border-border/60 pt-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">
              {isCancelling ? '正在取消…' : `正在下载… ${Math.round(downloadProgress)}%`}
            </span>
            {!isCancelling && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancel();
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
              style={{ width: `${Math.min(100, Math.max(0, downloadProgress))}%` }}
            />
          </div>
          {model.size_mb > 0 && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              {formatFileSize((model.size_mb * downloadProgress) / 100)} / {formatFileSize(model.size_mb)}
            </p>
          )}
        </div>
      )}

      {testReport && (
        <ModelTestPanel compact report={testReport} onDismiss={onDismissReport} />
      )}
    </div>
  );
}
