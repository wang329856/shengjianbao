'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import { Check, Cpu, Download, FlaskConical, Loader2, RefreshCw, Sparkles, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import {
  getLocalHardwareGuidance,
  QWEN_MODEL_RECOMMENDATIONS,
} from '@/lib/model-recommendations';
import { saveLocalProfile } from '@/lib/transcription-profiles';
import type { ModelTestReport } from '@/lib/model-diagnostics';
import { ModelRecommendationBadges } from './ModelRecommendationBadges';
import { ModelTestPanel } from './ModelTestPanel';
import { CudaRuntimeCard } from './CudaRuntimeCard';

interface QwenModelStatus {
  type: 'not_downloaded' | 'partial' | 'downloading' | 'available';
  downloaded_bytes?: number;
}

interface QwenModelInfo {
  name: string;
  display_name: string;
  description: string;
  size_mb: number;
  size_bytes: number;
  downloaded_bytes: number;
  status: QwenModelStatus;
  directory: string;
  execution_provider: 'cuda' | 'cpu';
}

interface QwenDownloadEvent {
  model: string;
  progress: number;
  downloaded_mb: number;
  total_mb: number;
  speed_mbps: number;
  status: 'downloading' | 'preparing' | 'completed' | 'cancelled' | 'error';
  error?: string | null;
}

interface QwenModelManagerProps {
  selectedModel?: string;
  onModelSelect?: (model: string) => void;
  autoSave?: boolean;
  onGpuStatusChange?: (status: { available: boolean; error?: string }) => void;
}

function formatSize(mb: number) {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
}

export function QwenModelManager({
  selectedModel,
  onModelSelect,
  autoSave = false,
  onGpuStatusChange,
}: QwenModelManagerProps) {
  const [models, setModels] = useState<QwenModelInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<Record<string, QwenDownloadEvent>>({});
  const [gpu, setGpu] = useState<{ available: boolean; error?: string } | null>(null);
  const [testingModel, setTestingModel] = useState<string | null>(null);
  const [testReports, setTestReports] = useState<Record<string, ModelTestReport>>({});

  const fetchModels = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = (await invoke('qwen_asr_list_models')) as QwenModelInfo[];
      setModels(data);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchModels();
    void invoke<{ available: boolean; error?: string }>('qwen_asr_gpu_status')
      .then((status) => {
        setGpu(status);
        onGpuStatusChange?.(status);
      })
      .catch((err) => {
        const fallback = { available: false, error: String(err) };
        setGpu(fallback);
        onGpuStatusChange?.(fallback);
      });
  }, []);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    let active = true;

    const setup = async () => {
      const unlisten = await listen<QwenDownloadEvent>('qwen-asr-download-progress', (event) => {
        if (!active) return;
        const payload = event.payload;
        setProgress((prev) => ({ ...prev, [payload.model]: payload }));

        if (payload.status === 'downloading' || payload.status === 'preparing') {
          setDownloading((prev) => new Set(prev).add(payload.model));
          return;
        }

        setDownloading((prev) => {
          const next = new Set(prev);
          next.delete(payload.model);
          return next;
        });

        if (payload.status === 'completed') {
          const friendly = QWEN_MODEL_RECOMMENDATIONS[payload.model]?.displayName ?? payload.model;
          toast.success(`${friendly} 已下载完成`);
          void fetchModels();
        } else if (payload.status === 'cancelled') {
          toast.info('已取消下载，断点已保留');
          void fetchModels();
        } else if (payload.status === 'error') {
          toast.error('Qwen 模型下载失败', {
            description: payload.error ?? '请检查网络后重试',
            duration: 6000,
          });
          void fetchModels();
        }
      });
      if (active) dispose = unlisten;
      else unlisten();
    };

    void setup();
    return () => {
      active = false;
      dispose?.();
    };
  }, []);

  const download = async (modelName: string) => {
    setDownloading((prev) => new Set(prev).add(modelName));
    try {
      await invoke('qwen_asr_download_model', { modelName });
    } catch (err) {
      const message = String(err);
      setDownloading((prev) => {
        const next = new Set(prev);
        next.delete(modelName);
        return next;
      });
      if (!message.startsWith('CANCELLED:')) {
        toast.error('下载失败', { description: message, duration: 6000 });
      }
      void fetchModels();
    }
  };

  const cancel = async (modelName: string) => {
    try {
      await invoke('qwen_asr_cancel_download', { modelName });
    } catch (err) {
      toast.error('取消下载失败', { description: String(err) });
    }
  };

  const remove = async (modelName: string) => {
    try {
      await invoke('qwen_asr_delete_model', { modelName });
      toast.success('模型已删除，磁盘空间已释放');
      void fetchModels();
    } catch (err) {
      toast.error('删除模型失败', { description: String(err) });
    }
  };

  const select = async (modelName: string) => {
    saveLocalProfile({ provider: 'qwen', model: modelName });
    onModelSelect?.(modelName);
    if (autoSave) {
      try {
        await invoke('api_save_transcript_config', {
          provider: 'qwen',
          model: modelName,
          apiKey: null,
        });
        window.dispatchEvent(new Event('meeting-api-config-updated'));
        const friendly = QWEN_MODEL_RECOMMENDATIONS[modelName]?.shortName ?? modelName;
        toast.success(`已启用本地模型：${friendly}`);
      } catch (err) {
        toast.error('保存模型选择失败', { description: String(err) });
      }
    }
  };

  const testModel = async (modelName: string) => {
    setTestingModel(modelName);
    const friendly = QWEN_MODEL_RECOMMENDATIONS[modelName]?.shortName ?? modelName;
    try {
      const report = await invoke<ModelTestReport>('test_local_transcription_model', {
        provider: 'qwen',
        model: modelName,
      });
      setTestReports((prev) => ({ ...prev, [modelName]: report }));
      if (report.ok) {
        toast.success(`${friendly} 自检通过`, {
          description: `${report.backend} · 耗时 ${report.elapsedMs} ms`,
        });
      } else {
        toast.error(`${friendly} 自检未通过`, {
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
      <div className="py-6 text-center text-sm text-muted-foreground">
        <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin text-primary" />
        正在检测本机 Qwen3-ASR 模型…
      </div>
    );
  }

  if (error) {
    return (
      <Alert className="border-destructive/30 bg-destructive/10">
        <AlertDescription>
          <p className="font-medium text-destructive">无法读取 Qwen 模型目录</p>
          <p className="mt-1 break-all text-xs text-muted-foreground">{error}</p>
          <Button className="mt-3" size="sm" variant="outline" onClick={() => void fetchModels()}>
            重试
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const gpuAvailable = gpu?.available === true;
  const guidance = getLocalHardwareGuidance(gpuAvailable);

  // Order models so the best picks for this device appear first
  const orderedModels = [...models].sort((a, b) => {
    const score = (item: QwenModelInfo) => {
      if (item.name === guidance.recommendedModelId) return 100;
      if (item.name === guidance.alternativeModelId) return 80;
      if (item.execution_provider === 'cuda' && !gpuAvailable) return -10;
      return 40;
    };
    return score(b) - score(a);
  });

  return (
    <div className="space-y-3.5">
      {/* Unified on-demand CUDA 12 runtime card */}
      <CudaRuntimeCard
        onStatusChange={(rt) => {
          const nextGpu = {
            available: rt.probeOk,
            error: rt.probeError ?? undefined,
          };
          setGpu(nextGpu);
          onGpuStatusChange?.(nextGpu);
        }}
      />

      {/* Device-aware recommendation banner */}
      <div className="flex items-start justify-between gap-3 rounded-2xl border border-primary/25 bg-accent/55 p-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            {gpuAvailable ? <Zap className="h-4 w-4" /> : <Cpu className="h-4 w-4" />}
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">{guidance.headline}</p>
            <p className="text-xs leading-relaxed text-muted-foreground">{guidance.detail}</p>
            {gpu && !gpu.available && gpu.error && (
              <p className="text-[11px] text-muted-foreground/80">
                显卡加速状态：{gpu.error}（不影响 CPU 版正常使用）
              </p>
            )}
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void fetchModels()}
          aria-label="刷新 Qwen 模型"
          className="shrink-0"
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      <div className="space-y-3">
        {orderedModels.map((model) => {
          const rec = QWEN_MODEL_RECOMMENDATIONS[model.name];
          const isDownloading = downloading.has(model.name) || model.status.type === 'downloading';
          const current = progress[model.name];
          const available = model.status.type === 'available';
          const partial = model.status.type === 'partial';
          const isSelected = selectedModel === model.name;
          const isRecommendedForDevice = model.name === guidance.recommendedModelId;
          const isGpuUnavailable = model.execution_provider === 'cuda' && !gpuAvailable;
          const percent =
            current?.model === model.name
              ? current.progress
              : model.size_bytes > 0
                ? Math.round((model.downloaded_bytes / model.size_bytes) * 100)
                : 0;

          return (
            <div
              key={model.name}
              className={cn(
                'relative rounded-2xl border p-4 transition-all',
                isSelected
                  ? 'border-primary bg-accent/65 ring-1 ring-primary/30 shadow-sm'
                  : available && !isDownloading
                    ? 'cursor-pointer border-border/75 bg-card/65 hover:border-primary/45 hover:bg-card/90'
                    : 'border-border/60 bg-card/40',
                isGpuUnavailable && !available && 'opacity-70'
              )}
              onClick={() => {
                if (available && !isDownloading) void select(model.name);
              }}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {rec?.displayName ?? model.display_name}
                    </span>
                    {isRecommendedForDevice && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        本机推荐
                      </span>
                    )}
                    {rec?.supportsLivePreview && (
                      <span className="rounded-full border border-primary/25 bg-accent/80 px-2 py-0.5 text-[11px] font-medium text-primary">
                        支持实时预览
                      </span>
                    )}
                    {available && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                        <span className="h-1.5 w-1.5 rounded-full bg-success" />
                        已下载
                      </span>
                    )}
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">
                        <Check className="h-3 w-3" />
                        当前选中
                      </span>
                    )}
                    {partial && !isDownloading && (
                      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">
                        可断点续传
                      </span>
                    )}
                  </div>

                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    {rec?.summary ?? model.description}
                  </p>

                  {rec && (
                    <ModelRecommendationBadges
                      chineseCapability={rec.chineseCapability}
                      deviceLoad={rec.deviceLoad}
                    />
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                    <span>下载体积：{formatSize(model.size_mb)}</span>
                    <span>运行方式：{model.execution_provider === 'cuda' ? 'NVIDIA CUDA 显卡' : '通用 CPU'}</span>
                    {isGpuUnavailable && !available && (
                      <span className="text-warning">当前设备未检测到可用 NVIDIA CUDA 环境</span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 self-end sm:self-start">
                  {available && !isDownloading && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={testingModel === model.name}
                      onClick={(event) => {
                        event.stopPropagation();
                        void testModel(model.name);
                      }}
                    >
                      {testingModel === model.name ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FlaskConical className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {testingModel === model.name ? '测试中…' : '测试'}
                    </Button>
                  )}
                  {available && !isDownloading && !isSelected && (
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      onClick={(event) => {
                        event.stopPropagation();
                        void select(model.name);
                      }}
                    >
                      使用此模型
                    </Button>
                  )}
                  {!available && !isDownloading && (
                    <Button
                      type="button"
                      size="sm"
                      variant={isRecommendedForDevice ? 'default' : 'outline'}
                      disabled={isGpuUnavailable}
                      onClick={(event) => {
                        event.stopPropagation();
                        void download(model.name);
                      }}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      {partial ? '继续下载' : '下载'}
                    </Button>
                  )}
                  {isDownloading && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={(event) => {
                        event.stopPropagation();
                        void cancel(model.name);
                      }}
                    >
                      取消
                    </Button>
                  )}
                  {available && !isSelected && (
                    <button
                      type="button"
                      className="focus-ring rounded-lg p-2 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                      title="删除模型以释放磁盘空间"
                      aria-label={`删除 ${rec?.displayName ?? model.display_name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void remove(model.name);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              {isDownloading && (
                <div className="mt-3 border-t border-border/60 pt-3">
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">
                      {current?.status === 'preparing' ? '正在准备 GPU 模型…' : '正在下载模型…'}
                    </span>
                    <span className="font-semibold text-primary">{Math.round(percent)}%</span>
                  </div>
                  <div className="mb-2 text-[11px] text-muted-foreground">
                    {current && current.model === model.name
                      ? `${current.downloaded_mb.toFixed(1)} / ${current.total_mb.toFixed(1)} MB`
                      : `${(model.downloaded_bytes / 1048576).toFixed(1)} / ${(model.size_bytes / 1048576).toFixed(1)} MB`}
                    {current && current.model === model.name && current.speed_mbps > 0 && (
                      <span className="ml-2">({current.speed_mbps.toFixed(1)} MB/s)</span>
                    )}
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
                    />
                  </div>
                </div>
              )}

              {testReports[model.name] && (
                <ModelTestPanel
                  compact
                  report={testReports[model.name]}
                  onDismiss={() =>
                    setTestReports((prev) => {
                      const next = { ...prev };
                      delete next[model.name];
                      return next;
                    })
                  }
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
