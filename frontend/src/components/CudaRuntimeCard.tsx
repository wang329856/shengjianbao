'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { CheckCircle2, Cpu, Download, Loader2, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

export interface CudaRuntimeStatus {
  installed: boolean;
  downloading: boolean;
  runtimeDir: string;
  totalDownloadMb: number;
  diskUsageMb: number;
  hasNvidiaGpu: boolean;
  gpuName?: string | null;
  driverVersion?: string | null;
  vramMb?: number | null;
  probeOk: boolean;
  probeError?: string | null;
}

interface CudaRuntimeProgressEvent {
  progress: number;
  stage: string;
  currentPackage: string;
  packageIndex: number;
  packageCount: number;
  downloadedMb: number;
  totalMb: number;
  speedMbps: number;
  status: 'downloading' | 'extracting' | 'probing' | 'completed' | 'cancelled' | 'error';
  error?: string | null;
}

interface CudaRuntimeCardProps {
  onStatusChange?: (status: CudaRuntimeStatus) => void;
  compact?: boolean;
}

export function CudaRuntimeCard({ onStatusChange, compact = false }: CudaRuntimeCardProps) {
  const [status, setStatus] = useState<CudaRuntimeStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [progress, setProgress] = useState<CudaRuntimeProgressEvent | null>(null);

  const refresh = async () => {
    try {
      setLoading(true);
      const next = await invoke<CudaRuntimeStatus>('cuda_runtime_status');
      setStatus(next);
      setDownloading(next.downloading);
      onStatusChange?.(next);
    } catch {
      // Non-Tauri unit test environment or unsupported platform
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;

    const setup = async () => {
      try {
        const unlisten = await listen<CudaRuntimeProgressEvent>(
          'cuda-runtime-download-progress',
          (event) => {
            if (!active) return;
            const payload = event.payload;
            setProgress(payload);

            if (
              payload.status === 'downloading' ||
              payload.status === 'extracting' ||
              payload.status === 'probing'
            ) {
              setDownloading(true);
              return;
            }

            setDownloading(false);
            if (payload.status === 'completed') {
              toast.success('统一 NVIDIA CUDA 12 加速包已就绪', {
                description: '本地 Qwen3-ASR GPU 实时字幕与内置本地纪要均已启用显卡加速。',
              });
              void refresh();
            } else if (payload.status === 'cancelled') {
              toast.info('已取消 CUDA 12 加速包下载，断点已保留');
              void refresh();
            } else if (payload.status === 'error') {
              toast.error('CUDA 12 加速包安装未完成', {
                description: payload.error || '请检查网络或驱动版本后重试',
                duration: 6000,
              });
              void refresh();
            }
          }
        );
        if (active) dispose = unlisten;
        else unlisten();
      } catch {
        // Ignore outside Tauri runtime
      }
    };

    void setup();
    return () => {
      active = false;
      dispose?.();
    };
  }, []);

  const handleInstall = async () => {
    setDownloading(true);
    setProgress(null);
    try {
      await invoke('cuda_runtime_download');
    } catch (error) {
      const msg = String(error);
      setDownloading(false);
      if (!msg.startsWith('CANCELLED:')) {
        toast.error('安装 CUDA 12 加速包失败', { description: msg, duration: 6000 });
      }
      void refresh();
    }
  };

  const handleCancel = async () => {
    try {
      await invoke('cuda_runtime_cancel_download');
    } catch (error) {
      toast.error('取消下载失败', { description: String(error) });
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await invoke('cuda_runtime_delete');
      toast.success('已清理本机 CUDA 12 加速组件', {
        description: '磁盘空间已释放，可随时重新按需下载。',
      });
      setProgress(null);
      await refresh();
    } catch (error) {
      toast.error('清理失败', { description: String(error) });
    } finally {
      setDeleting(false);
    }
  };

  if (loading || !status) return null;

  // Non-NVIDIA machines don't need GPU download noise in compact summary view
  if (!status.hasNvidiaGpu && !status.installed && compact) {
    return null;
  }

  const gpuSummary = status.gpuName
    ? `${status.gpuName}${status.vramMb ? `（${(status.vramMb / 1024).toFixed(0)} GB 显存` : ''}${
        status.driverVersion ? `${status.vramMb ? ' · ' : '（'}驱动 ${status.driverVersion}）` : status.vramMb ? '）' : ''
      }`
    : null;

  return (
    <div
      className={`rounded-2xl border p-4 transition-all ${
        status.probeOk
          ? 'border-success/35 bg-success/10'
          : status.hasNvidiaGpu
            ? 'border-primary/30 bg-accent/55'
            : 'border-border/65 bg-secondary/35'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
              status.probeOk
                ? 'bg-success/15 text-success'
                : status.hasNvidiaGpu
                  ? 'bg-primary/15 text-primary'
                  : 'bg-secondary text-muted-foreground'
            }`}
          >
            {status.probeOk ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : status.hasNvidiaGpu ? (
              <Zap className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Cpu className="h-4 w-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-foreground">
                {status.probeOk
                  ? '统一 NVIDIA CUDA 12 加速包已就绪'
                  : status.hasNvidiaGpu
                    ? '检测到 NVIDIA 独显 · 可按需安装 CUDA 12 加速包'
                    : '当前为 CPU 通用环境'}
              </p>
              {status.installed && status.diskUsageMb > 0 && (
                <span className="rounded-full bg-card/80 px-2 py-0.5 text-[10px] font-medium text-muted-foreground border border-border/60">
                  已占 {(status.diskUsageMb / 1024).toFixed(2)} GB
                </span>
              )}
            </div>

            {gpuSummary && (
              <p className="text-xs font-medium text-foreground/90">{gpuSummary}</p>
            )}

            <p className="text-xs leading-relaxed text-muted-foreground">
              {status.probeOk
                ? '本地 Qwen3-ASR GPU（实时字幕）与本地内置 AI 纪要共用此套统一 CUDA 12 运行库，无需重复占用磁盘。'
                : status.hasNvidiaGpu
                  ? `为大幅缩小安装包体积，CUDA 12 运行库改为按需从国内镜像下载（约 ${(status.totalDownloadMb / 1024).toFixed(1)} GB，支持断点续传与 SHA-256 校验）；安装一次即可同时加速 Qwen3-ASR GPU 实时字幕与本地内置 AI 纪要。要求 NVIDIA 驱动 ≥ 525。`
                  : '未检测到 NVIDIA 独立显卡，无需下载 GPU 加速包，直接使用 Qwen3-ASR CPU 轻量版或联网百炼即可流畅运行。'}
            </p>

            {status.installed && !status.probeOk && status.probeError && (
              <p className="text-xs text-destructive">
                加速包已下载但 CUDA 探测失败：{status.probeError}（请确认已安装 R525+ 版 NVIDIA 显卡驱动）
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 self-end sm:self-start">
          {!downloading && status.hasNvidiaGpu && !status.probeOk && (
            <Button type="button" size="sm" onClick={() => void handleInstall()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {status.installed ? '重新验证 / 修复' : '一键安装 CUDA 12 加速包'}
            </Button>
          )}
          {downloading && (
            <Button type="button" size="sm" variant="outline" onClick={() => void handleCancel()}>
              取消下载
            </Button>
          )}
          {!downloading && status.installed && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={deleting}
              onClick={() => void handleDelete()}
              title="删除按需下载的 CUDA 12 运行库以释放磁盘空间"
            >
              {deleting ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              )}
              {deleting ? '清理中…' : '清理运行库'}
            </Button>
          )}
        </div>
      </div>

      {downloading && (
        <div className="mt-3 border-t border-border/60 pt-3">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">
              {progress
                ? `${progress.currentPackage}（${progress.packageIndex}/${progress.packageCount}）`
                : '正在连接国内镜像准备下载 CUDA 12 加速包…'}
            </span>
            <span className="font-semibold text-primary">
              {progress ? `${progress.progress}%` : '0%'}
            </span>
          </div>
          {progress && (
            <div className="mb-1.5 text-[11px] text-muted-foreground">
              {progress.downloadedMb.toFixed(1)} / {progress.totalMb.toFixed(0)} MB
              {progress.speedMbps > 0 && (
                <span className="ml-2">({progress.speedMbps.toFixed(1)} MB/s)</span>
              )}
            </div>
          )}
          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(2, progress?.progress ?? 2))}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
