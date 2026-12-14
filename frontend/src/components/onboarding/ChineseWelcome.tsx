'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { CheckCircle2, Cpu, Download, Sparkles } from 'lucide-react';
import { useOnboarding } from '@/contexts/OnboardingContext';
import { Button } from '@/components/ui/button';
import { BrandMark } from '@/components/BrandMark';
import { BentoCard, BentoGrid } from '@/components/design-system/BentoGrid';
import { AppearancePresetPanel } from '@/components/design-system/AppearancePresetPanel';
import {
  ScrollProgressBar,
  ScrollReveal,
  useScrolledContainer,
} from '@/components/design-system/ScrollStory';
import { toast } from 'sonner';

const WHISPER_MODEL = 'large-v3-turbo';
const QWEN_CPU_MODEL = 'qwen3-asr:0.6b';

type DownloadState = {
  status: 'idle' | 'downloading' | 'completed' | 'error';
  progress: number;
  detail: string;
};

const IDLE: DownloadState = { status: 'idle', progress: 0, detail: '' };

export function ChineseWelcome({ onComplete }: { onComplete: () => void }) {
  const { databaseExists, completeOnboarding } = useOnboarding();
  const [busy, setBusy] = useState(false);
  const [whisper, setWhisper] = useState<DownloadState>(IDLE);
  const [qwen, setQwen] = useState<DownloadState>(IDLE);
  const [preferred, setPreferred] = useState<'whisper' | 'qwen' | null>(null);
  const [qwenModel, setQwenModel] = useState(QWEN_CPU_MODEL);
  const [gpuChecked, setGpuChecked] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const isScrolled = useScrolledContainer(scrollRef);

  useEffect(() => {
    void invoke<{ available: boolean }>('qwen_asr_gpu_status')
      .then((status) => {
        if (status.available) setQwenModel('qwen3-asr:0.6b-gpu');
      })
      .catch(() => {})
      .finally(() => setGpuChecked(true));
  }, []);

  useEffect(() => {
    let disposeWhisper: (() => void) | undefined;
    let disposeQwen: (() => void) | undefined;
    let active = true;

    void (async () => {
      const stopWhisper = await listen<{ modelName: string; progress: number }>(
        'model-download-progress',
        (event) => {
          if (event.payload.modelName !== WHISPER_MODEL) return;
          setWhisper({
            status: 'downloading',
            progress: event.payload.progress,
            detail: '正在下载 Whisper…',
          });
        }
      );
      const completeWhisper = await listen<{ modelName: string }>(
        'model-download-complete',
        (event) => {
          if (event.payload.modelName !== WHISPER_MODEL) return;
          setWhisper({ status: 'completed', progress: 100, detail: 'Whisper 已就绪' });
          setPreferred('whisper');
        }
      );
      const failWhisper = await listen<{ modelName: string; error: string }>(
        'model-download-error',
        (event) => {
          if (event.payload.modelName !== WHISPER_MODEL) return;
          setWhisper({ status: 'error', progress: 0, detail: event.payload.error });
        }
      );
      const stopQwen = await listen<{
        model: string;
        progress: number;
        downloaded_mb: number;
        total_mb: number;
        speed_mbps: number;
        status: string;
        error?: string;
      }>('qwen-asr-download-progress', (event) => {
        if (event.payload.model !== qwenModel) return;
        if (event.payload.status === 'completed') {
          setQwen({ status: 'completed', progress: 100, detail: 'Qwen3-ASR 已就绪' });
          setPreferred('qwen');
        } else if (event.payload.status === 'error') {
          setQwen({
            status: 'error',
            progress: 0,
            detail: event.payload.error ?? '下载失败',
          });
        } else if (event.payload.status === 'cancelled') {
          setQwen({ status: 'idle', progress: 0, detail: '已取消，断点已保留' });
        } else {
          setQwen({
            status: 'downloading',
            progress: event.payload.progress,
            detail:
              event.payload.status === 'preparing'
                ? `正在准备 GPU 模型… ${event.payload.progress}%`
                : `${event.payload.downloaded_mb.toFixed(1)} / ${event.payload.total_mb.toFixed(1)} MiB${
                    event.payload.speed_mbps > 0
                      ? ` · ${event.payload.speed_mbps.toFixed(1)} MiB/s`
                      : ''
                  }`,
          });
        }
      });

      if (active) {
        disposeWhisper = () => {
          stopWhisper();
          completeWhisper();
          failWhisper();
        };
        disposeQwen = () => {
          stopQwen();
        };
      } else {
        stopWhisper();
        completeWhisper();
        failWhisper();
        stopQwen();
      }
    })();

    return () => {
      active = false;
      disposeWhisper?.();
      disposeQwen?.();
    };
  }, [qwenModel]);

  const downloadWhisper = async () => {
    setWhisper({ status: 'downloading', progress: 0, detail: '正在准备…' });
    try {
      await invoke('whisper_init');
      await invoke('whisper_download_model', { modelName: WHISPER_MODEL });
    } catch (error) {
      setWhisper({ status: 'error', progress: 0, detail: String(error) });
    }
  };

  const downloadQwen = async () => {
    setQwen({ status: 'downloading', progress: 0, detail: '正在准备…' });
    try {
      await invoke('qwen_asr_download_model', { modelName: qwenModel });
    } catch (error) {
      setQwen({ status: 'error', progress: 0, detail: String(error) });
    }
  };

  const start = async () => {
    setBusy(true);
    try {
      await completeOnboarding();
      if (preferred === 'qwen') {
        await invoke('api_save_transcript_config', {
          provider: 'qwen',
          model: qwenModel,
          apiKey: null,
        });
      } else if (preferred === 'whisper') {
        await invoke('api_save_transcript_config', {
          provider: 'localWhisper',
          model: WHISPER_MODEL,
          apiKey: null,
        });
      }
      sessionStorage.setItem('openChineseSettings', '1');
      onComplete();
    } catch (error) {
      toast.error('初始化失败', { description: String(error) });
      setBusy(false);
    }
  };

  const renderDownload = (
    title: string,
    subtitle: string,
    badge: string,
    state: DownloadState,
    action: () => void,
    disabled: boolean
  ) => (
    <BentoCard className="flex flex-col justify-between p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-semibold text-accent-foreground">
            {badge}
          </span>
          <p className="mt-2 font-semibold text-foreground">{title}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{subtitle}</p>
        </div>
        {state.status === 'completed' ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-2.5 py-1 text-xs font-semibold text-success">
            <CheckCircle2 className="h-3.5 w-3.5" />
            已就绪
          </span>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={state.status === 'downloading' || disabled}
            onClick={action}
            className="shrink-0 gap-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            {state.status === 'downloading'
              ? '下载中…'
              : state.status === 'error'
                ? '重试'
                : '下载'}
          </Button>
        )}
      </div>

      {(state.status === 'downloading' || state.status === 'completed') && (
        <div className="mt-4">
          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${state.progress}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">{state.detail}</p>
        </div>
      )}
      {state.status === 'error' && (
        <p role="alert" className="mt-3 break-all text-xs font-medium text-destructive">
          {state.detail}
        </p>
      )}
    </BentoCard>
  );

  return (
    <div className="ambient-canvas flex h-screen flex-col overflow-hidden">
      {/* Sticky Liquid Glass Onboarding Header */}
      <header
        className={`shrink-0 transition-all duration-200 ${
          isScrolled ? 'glass-header glass-header-scrolled' : 'glass-header'
        }`}
      >
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8" />
            <span className="text-base font-semibold tracking-[0.18em] text-foreground">生煎包</span>
          </div>
          <Button
            size="sm"
            disabled={!databaseExists || busy}
            onClick={() => void start()}
          >
            {busy
              ? '正在初始化…'
              : !databaseExists
                ? '准备数据库中…'
                : preferred
                  ? '进入设置'
                  : '稍后下载'}
          </Button>
        </div>
        <ScrollProgressBar containerRef={scrollRef} />
      </header>

      {/* Scroll-Driven Storytelling Body */}
      <main
        ref={scrollRef}
        id="main-content"
        className="custom-scrollbar flex-1 overflow-y-auto px-6 py-10"
      >
        <div className="mx-auto max-w-4xl space-y-8 pb-10">
          {/* Hero Card with Xiaojian Welcome Mascot */}
          <ScrollReveal scrollRoot={scrollRef}>
            <BentoCard accentGlow className="p-8">
              <div className="flex flex-col-reverse items-center justify-between gap-6 sm:flex-row">
                <div className="flex-1">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    生煎包 · 首次使用引导
                  </div>
                  <h1 className="mt-4 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
                    我叫小包记，陪你记下这场会
                  </h1>
                  <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                    记录会议、访谈与课堂，回听原声，校对文字，再整理成结构化中文纪要。先选一个本地转写模型与顺眼的外观主题，之后也可以随时一键切换百炼联网模式。
                  </p>
                </div>
                <img
                  src="/mascot/guide/welcome.png"
                  alt="小包记欢迎你"
                  draggable={false}
                  className="h-36 w-36 shrink-0 select-none object-contain drop-shadow-md sm:h-44 sm:w-44"
                />
              </div>

              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                {renderDownload(
                  qwenModel.endsWith('-gpu') ? '本机 Qwen · NVIDIA GPU' : '本机 Qwen · CPU 兼容',
                  qwenModel.endsWith('-gpu')
                    ? '免 Python，约 1.8 GiB 下载，支持 CUDA / FP16 与边说边显示实时预览'
                    : '免 Python，约 941 MiB，CPU / int8 离线中文识别',
                  qwenModel.endsWith('-gpu') ? '推荐 · GPU 加速' : '中文优先',
                  qwen,
                  () => void downloadQwen(),
                  !databaseExists || !gpuChecked
                )}
                {renderDownload(
                  '本机 Whisper',
                  '桌面内置多语种识别引擎，约 1.5 GiB，适合中英混合与多语种会议',
                  '多语种通用',
                  whisper,
                  () => void downloadWhisper(),
                  !databaseExists
                )}
              </div>
            </BentoCard>
          </ScrollReveal>

          {/* Compact Theme Preset Chooser */}
          <ScrollReveal delay={0.05} scrollRoot={scrollRef}>
            <BentoCard className="p-6">
              <AppearancePresetPanel compact />
            </BentoCard>
          </ScrollReveal>

          {/* Xiaojian Scene Showcase Cards */}
          <ScrollReveal delay={0.1} scrollRoot={scrollRef}>
            <BentoGrid>
              <BentoCard className="md:col-span-4 flex flex-col items-center p-5 text-center">
                <img
                  src="/mascot/guide/audio-check.png"
                  alt="双路拾音"
                  draggable={false}
                  className="mb-2 h-24 w-24 select-none object-contain"
                />
                <h2 className="text-sm font-semibold text-foreground">双路拾音 · 本地或联网自选</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  同步录制麦克风与电脑声音，敏感会议可纯离线处理，常规会议一键切百炼云端零负担。
                </p>
              </BentoCard>

              <BentoCard className="md:col-span-4 flex flex-col items-center p-5 text-center">
                <img
                  src="/mascot/guide/speakers.png"
                  alt="说话人自动区分"
                  draggable={false}
                  className="mb-2 h-24 w-24 select-none object-contain"
                />
                <h2 className="text-sm font-semibold text-foreground">本机声纹 · 自动区分说话人</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  内置 3D-Speaker 声纹模型与转写同步运行，点击说话人标签即可改名并同步整场记录。
                </p>
              </BentoCard>

              <BentoCard className="md:col-span-4 flex flex-col items-center p-5 text-center">
                <img
                  src="/mascot/guide/playback.png"
                  alt="点句回听与智能纪要"
                  draggable={false}
                  className="mb-2 h-24 w-24 select-none object-contain"
                />
                <h2 className="text-sm font-semibold text-foreground">点句回听 · 一键生成中文纪要</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  点击任意句子听回原声，按时间管理笔记库，右侧摘要栏随时收放并提炼决议与待办。
                </p>
              </BentoCard>
            </BentoGrid>
          </ScrollReveal>

          {/* Primary Launch Action */}
          <ScrollReveal delay={0.15} scrollRoot={scrollRef}>
            <BentoCard className="flex flex-col items-center justify-between gap-4 p-6 sm:flex-row">
              <div className="flex items-start gap-3">
                <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  也可以先跳过，进入应用后随时在「设置 → 转写」下载。录音前请告知参会者，并确认麦克风与系统声音权限。
                </p>
              </div>
              <Button
                size="lg"
                disabled={!databaseExists || busy}
                onClick={() => void start()}
                className="w-full shrink-0 rounded-full px-6 sm:w-auto"
              >
                {busy
                  ? '正在初始化…'
                  : !databaseExists
                    ? '正在准备本地数据库…'
                    : preferred
                      ? '使用已下载模型并进入设置'
                      : '稍后下载，进入设置'}
              </Button>
            </BentoCard>
          </ScrollReveal>
        </div>
      </main>
    </div>
  );
}
