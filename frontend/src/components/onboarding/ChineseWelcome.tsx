'use client';

import { useRef, useState } from 'react';
import { ModelSetup } from './ModelSetup';
import { Cpu, Download, Sparkles } from 'lucide-react';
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

export function ChineseWelcome({ onComplete }: { onComplete: () => void }) {
  const { databaseExists, completeOnboarding } = useOnboarding();
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [selection, setSelection] = useState<{asr?: string; summary?: string}>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const isScrolled = useScrolledContainer(scrollRef);

  const start = async (route = '/settings?tab=transcription') => {
    setBusy(true);
    try {
      await completeOnboarding(selection.asr, selection.summary);
      sessionStorage.setItem('openChineseSettings', route);
      onComplete();
    } catch (error) {
      toast.error('初始化失败', { description: String(error) });
      setBusy(false);
    }
  };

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
            disabled={!databaseExists || busy || downloading}
            onClick={() => void start()}
          >
            {busy
              ? '正在初始化…'
              : !databaseExists
                ? '准备数据库中…'
                : '跳过引导'}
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
                    记录会议、访谈与课堂，回听原声，校对文字，再整理成结构化中文纪要。我们会在本机检测配置，优先推荐适合中文会议的模型。也可以不下载，直接配置联网服务。
                  </p>
                </div>
                <img
                  src="/mascot/guide/welcome.png"
                  alt="小包记欢迎你"
                  draggable={false}
                  className="h-36 w-36 shrink-0 select-none object-contain drop-shadow-md sm:h-44 sm:w-44"
                />
              </div>

              <ModelSetup firstRun disabled={!databaseExists || busy} onPending={setDownloading} onSelection={setSelection} proceed={start} />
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
                  也可以先跳过，进入应用后随时在「设置 → 语音转写」下载。录音前请告知参会者，并确认麦克风与系统声音权限。
                </p>
              </div>
              <Button
                size="lg"
                disabled={!databaseExists || busy || downloading}
                onClick={() => void start()}
                className="w-full shrink-0 rounded-full px-6 sm:w-auto"
              >
                {busy
                  ? '正在初始化…'
                  : !databaseExists
                    ? '正在准备本地数据库…'
                    : '进入设置'}
              </Button>
            </BentoCard>
          </ScrollReveal>
        </div>
      </main>
    </div>
  );
}
