'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Check,
  Download,
  FlaskConical,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { ChineseCapabilityLevel, DeviceLoadLevel } from '@/lib/model-recommendations';
import type { ModelTestReport } from '@/lib/model-diagnostics';
import { ModelRecommendationBadges } from './ModelRecommendationBadges';
import { ModelTestPanel } from './ModelTestPanel';

interface SpeakerModelStatus {
  type: 'available' | 'not_downloaded' | 'partial' | 'downloading';
  downloaded_bytes?: number;
  progress?: number;
}

interface SpeakerModelInfo {
  id: string;
  displayName: string;
  description: string;
  sizeMb: number;
  sizeBytes: number;
  downloadedBytes: number;
  bundled: boolean;
  chineseRating: number;
  chineseLabel: string;
  loadLevel: string;
  loadLabel: string;
  loadRequirement: string;
  status: SpeakerModelStatus;
}

interface SpeakerDownloadProgressEvent {
  modelId: string;
  progress: number;
  downloadedMb: number;
  totalMb: number;
  speedMbps: number;
  status: 'downloading' | 'completed' | 'cancelled' | 'error';
  error?: string | null;
}

export interface SpeakerModelManagerProps {
  liveDiarize: boolean;
  autoDiarize: boolean;
  speakerModel: string;
  numSpeakers: number | null;
  disabled?: boolean;
  onUpdatePrefs: (patch: {
    liveDiarize?: boolean;
    autoDiarize?: boolean;
    speakerModel?: string;
    numSpeakers?: number | null;
  }) => Promise<void> | void;
}

function clampCapability(level: number): ChineseCapabilityLevel {
  if (level <= 1) return 1;
  if (level >= 5) return 5;
  return level as ChineseCapabilityLevel;
}

function normalizeLoadLevel(level: string): DeviceLoadLevel {
  if (level === 'minimal' || level === 'low' || level === 'medium' || level === 'high') {
    return level;
  }
  return 'low';
}

export function SpeakerModelManager({
  liveDiarize,
  autoDiarize,
  speakerModel,
  numSpeakers,
  disabled = false,
  onUpdatePrefs,
}: SpeakerModelManagerProps) {
  const [models, setModels] = useState<SpeakerModelInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [downloading, setDownloading] = useState<Set<string>>(new Set());
  const [progressMap, setProgressMap] = useState<Record<string, SpeakerDownloadProgressEvent>>({});
  const [testingModelId, setTestingModelId] = useState<string | null>(null);
  const [testReports, setTestReports] = useState<Record<string, ModelTestReport>>({});
  const [speakerCountDraft, setSpeakerCountDraft] = useState<string>(
    numSpeakers !== null ? String(numSpeakers) : ''
  );

  useEffect(() => {
    setSpeakerCountDraft(numSpeakers !== null ? String(numSpeakers) : '');
  }, [numSpeakers]);

  const fetchModels = async () => {
    try {
      setLoading(true);
      setLoadError('');
      const list = await invoke<SpeakerModelInfo[]>('speaker_list_models');
      setModels(list);
    } catch (error) {
      setLoadError(String(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchModels();
  }, []);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;

    const setup = async () => {
      try {
        const unlisten = await listen<SpeakerDownloadProgressEvent>(
          'speaker-model-download-progress',
          (event) => {
            if (!active) return;
            const payload = event.payload;
            setProgressMap((prev) => ({ ...prev, [payload.modelId]: payload }));

            if (payload.status === 'downloading') {
              setDownloading((prev) => new Set(prev).add(payload.modelId));
              return;
            }

            setDownloading((prev) => {
              const next = new Set(prev);
              next.delete(payload.modelId);
              return next;
            });

            if (payload.status === 'completed') {
              toast.success('说话人声纹模型下载完成');
              void fetchModels();
            } else if (payload.status === 'cancelled') {
              toast.info('已取消下载，断点已保留');
              void fetchModels();
            } else if (payload.status === 'error') {
              toast.error('说话人模型下载失败', {
                description: payload.error || '请检查网络后重试',
              });
              void fetchModels();
            }
          }
        );
        if (active) dispose = unlisten;
        else unlisten();
      } catch {
        // Ignore in non-Tauri unit test environments
      }
    };

    void setup();
    return () => {
      active = false;
      dispose?.();
    };
  }, []);

  const handleDownload = async (modelId: string) => {
    setDownloading((prev) => new Set(prev).add(modelId));
    try {
      await invoke('speaker_download_model', { modelId });
    } catch (error) {
      const msg = String(error);
      setDownloading((prev) => {
        const next = new Set(prev);
        next.delete(modelId);
        return next;
      });
      if (!msg.startsWith('CANCELLED:')) {
        toast.error('下载说话人模型失败', { description: msg });
      }
      void fetchModels();
    }
  };

  const handleCancel = async (modelId: string) => {
    try {
      await invoke('speaker_cancel_download', { modelId });
    } catch (error) {
      toast.error('取消下载失败', { description: String(error) });
    }
  };

  const handleDelete = async (model: SpeakerModelInfo) => {
    try {
      await invoke('speaker_delete_model', { modelId: model.id });
      toast.success(`已删除 ${model.displayName}`);
      if (speakerModel === model.id) {
        await onUpdatePrefs({ speakerModel: 'campplus-zh' });
      }
      void fetchModels();
    } catch (error) {
      toast.error('删除失败', { description: String(error) });
    }
  };

  const handleSelect = async (model: SpeakerModelInfo) => {
    if (disabled || model.status.type !== 'available') return;
    await onUpdatePrefs({ speakerModel: model.id });
    toast.success(`已切换说话人模型：${model.displayName}`);
  };

  const handleTestModel = async (model: SpeakerModelInfo) => {
    setTestingModelId(model.id);
    try {
      const report = await invoke<ModelTestReport>('speaker_test_model', { modelId: model.id });
      setTestReports((prev) => ({ ...prev, [model.id]: report }));
      if (report.ok) {
        toast.success(`${model.displayName} 测试通过`, {
          description: `耗时 ${report.elapsedMs} ms`,
        });
      } else {
        toast.error(`${model.displayName} 测试未通过`, {
          description: report.summary,
        });
      }
    } catch (error) {
      toast.error('模型测试调用失败', { description: String(error) });
    } finally {
      setTestingModelId(null);
    }
  };

  const commitSpeakerCount = async () => {
    const trimmed = speakerCountDraft.trim();
    const nextValue = trimmed === '' ? null : Number(trimmed);
    if (nextValue !== null && (!Number.isInteger(nextValue) || nextValue < 1 || nextValue > 50)) {
      toast.error('参会人数需为 1–50 的整数，或留空自动识别');
      return;
    }
    await onUpdatePrefs({ numSpeakers: nextValue });
    toast.success('已保存参会人数偏好');
  };

  const selectedModelInfo = models.find((m) => m.id === speakerModel) ?? models[0];

  return (
    <div className="space-y-4 rounded-2xl border border-border/75 bg-card/55 p-4 sm:p-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Users className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold text-foreground">说话人识别（本机声纹模型）</h4>
              {selectedModelInfo && (
                <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
                  当前：{selectedModelInfo.displayName}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              纯本机 ONNX 声纹推理，无需额外后端服务；可与本地或联网转写同步运行，实时区分不同发言者。
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void fetchModels()}
          aria-label="刷新说话人模型"
          className="shrink-0"
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {/* Mode switches */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex items-start justify-between gap-3 rounded-xl border border-border/65 bg-secondary/35 p-3.5">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-foreground">录音时与转写同步运行</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              开启后在本地/联网转写的同时实时提取声纹并标注「说话人 1 / 2…」，关闭可进一步降低本机 CPU 占用。
            </p>
          </div>
          <Switch
            aria-label="录音时同步识别说话人"
            checked={liveDiarize}
            disabled={disabled}
            onCheckedChange={(checked) => void onUpdatePrefs({ liveDiarize: checked })}
          />
        </div>

        <div className="flex items-start justify-between gap-3 rounded-xl border border-border/65 bg-secondary/35 p-3.5">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-foreground">会后自动全局精校说话人</p>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              录音保存后使用所选声纹模型对全场发言做一次全局聚类，统一跨段说话人编号（不改动文字内容）。
            </p>
          </div>
          <Switch
            aria-label="会后自动区分说话人"
            checked={autoDiarize}
            disabled={disabled}
            onCheckedChange={(checked) => void onUpdatePrefs({ autoDiarize: checked })}
          />
        </div>
      </div>

      {/* Model catalog */}
      {loading ? (
        <div className="py-4 text-center text-xs text-muted-foreground">
          <RefreshCw className="mx-auto mb-1.5 h-4 w-4 animate-spin text-primary" />
          正在读取本机说话人声纹模型…
        </div>
      ) : loadError ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          读取说话人模型列表失败：{loadError}
        </div>
      ) : (
        <div className="space-y-2.5">
          {models.map((model) => {
            const isAvailable = model.status.type === 'available';
            const isPartial = model.status.type === 'partial';
            const isDownloading =
              downloading.has(model.id) || model.status.type === 'downloading';
            const isSelected = speakerModel === model.id;
            const isRecommended = model.id === 'eres2netv2-zh' || model.bundled;
            const progressEvent = progressMap[model.id];
            const percent =
              progressEvent?.modelId === model.id
                ? progressEvent.progress
                : model.status.type === 'downloading' && model.status.progress !== undefined
                  ? model.status.progress
                  : model.sizeBytes > 0
                    ? Math.round((model.downloadedBytes / model.sizeBytes) * 100)
                    : 0;
            const isTesting = testingModelId === model.id;
            const testReport = testReports[model.id];

            return (
              <div
                key={model.id}
                onClick={() => {
                  if (isAvailable && !isDownloading) void handleSelect(model);
                }}
                className={cn(
                  'rounded-2xl border p-3.5 transition-all',
                  isSelected
                    ? 'border-primary bg-accent/65 ring-1 ring-primary/30 shadow-sm'
                    : isAvailable && !isDownloading
                      ? 'cursor-pointer border-border/70 bg-card/70 hover:border-primary/45 hover:bg-card'
                      : 'border-border/60 bg-card/40'
                )}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {model.displayName}
                      </span>
                      {model.bundled && (
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-secondary-foreground">
                          安装包内置
                        </span>
                      )}
                      {model.id === 'eres2netv2-zh' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
                          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                          多人会议推荐
                        </span>
                      )}
                      {isAvailable && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-medium text-success">
                          <span className="h-1.5 w-1.5 rounded-full bg-success" />
                          已就绪
                        </span>
                      )}
                      {isSelected && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          <Check className="h-3 w-3" />
                          当前选中
                        </span>
                      )}
                      {isPartial && !isDownloading && (
                        <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-medium text-warning">
                          可断点续传
                        </span>
                      )}
                    </div>

                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {model.description}
                    </p>

                    <ModelRecommendationBadges
                      compact
                      chineseCapability={{
                        level: clampCapability(model.chineseRating),
                        label: model.chineseLabel,
                        detail: '',
                      }}
                      deviceLoad={{
                        level: normalizeLoadLevel(model.loadLevel),
                        label: model.loadLabel,
                        requirement: model.loadRequirement,
                      }}
                    />

                    <div className="mt-2 text-[11px] text-muted-foreground">
                      体积：{model.sizeMb} MB · 推理后端：sherpa-onnx（本机 CPU，可与转写并行）
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2 self-end sm:self-start">
                    {isAvailable && !isDownloading && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isTesting}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleTestModel(model);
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

                    {isAvailable && !isDownloading && !isSelected && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleSelect(model);
                        }}
                      >
                        使用
                      </Button>
                    )}

                    {!isAvailable && !isDownloading && (
                      <Button
                        type="button"
                        size="sm"
                        variant={isRecommended ? 'default' : 'outline'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownload(model.id);
                        }}
                      >
                        <Download className="mr-1.5 h-3.5 w-3.5" />
                        {isPartial ? '继续下载' : '下载'}
                      </Button>
                    )}

                    {isDownloading && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCancel(model.id);
                        }}
                      >
                        取消
                      </Button>
                    )}

                    {isAvailable && !model.bundled && !isSelected && (
                      <button
                        type="button"
                        className="focus-ring rounded-lg p-2 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                        title="删除此说话人模型"
                        aria-label={`删除 ${model.displayName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(model);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {isDownloading && (
                  <div className="mt-3 border-t border-border/60 pt-2.5">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">正在下载声纹模型…</span>
                      <span className="font-semibold text-primary">{Math.round(percent)}%</span>
                    </div>
                    <div className="mb-1.5 text-[11px] text-muted-foreground">
                      {progressEvent?.modelId === model.id
                        ? `${progressEvent.downloadedMb.toFixed(1)} / ${progressEvent.totalMb.toFixed(1)} MB`
                        : `${(model.downloadedBytes / 1048576).toFixed(1)} / ${(model.sizeBytes / 1048576).toFixed(1)} MB`}
                      {progressEvent?.modelId === model.id && progressEvent.speedMbps > 0 && (
                        <span className="ml-2">({progressEvent.speedMbps.toFixed(1)} MB/s)</span>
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

                {testReport && (
                  <ModelTestPanel
                    compact
                    report={testReport}
                    onDismiss={() =>
                      setTestReports((prev) => {
                        const next = { ...prev };
                        delete next[model.id];
                        return next;
                      })
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Optional expected speaker count */}
      <details className="rounded-xl border border-border/55 bg-secondary/30 px-3.5 py-2.5">
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
          高级参数（默认参会人数：{numSpeakers ?? '自动识别'}）
        </summary>
        <div className="mt-3 flex flex-col gap-2 border-t border-border/50 pt-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="speaker-count" className="text-xs">
              默认参会人数（可选，仅用于会后全局精校）
            </Label>
            <Input
              id="speaker-count"
              type="number"
              min={1}
              max={50}
              value={speakerCountDraft}
              placeholder="留空自动按声纹相似度估计"
              onChange={(e) => setSpeakerCountDraft(e.target.value)}
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => void commitSpeakerCount()}
          >
            保存人数
          </Button>
        </div>
      </details>
    </div>
  );
}
