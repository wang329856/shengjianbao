'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  AudioWaveform,
  Mic,
  Palette, Bot, Files, Database,
  Sparkles,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { invoke } from '@tauri-apps/api/core';
import { TranscriptSettings } from '@/components/TranscriptSettings';
import { RecordingSettings } from '@/components/RecordingSettings';
import { PreferenceSettings } from '@/components/PreferenceSettings';
import { SummaryModelSettings } from '@/components/SummaryModelSettings';
import { useConfig } from '@/contexts/ConfigContext';
import { useTranscriptionModeSwitch } from '@/hooks/useTranscriptionModeSwitch';
import { ScrollProgressBar, useScrolledContainer } from '@/components/design-system/ScrollStory';

import {TemplateManager} from '@/components/TemplateManager';
import {AssistantSettings} from '@/components/AssistantSettings';
import {DataSettings} from '@/components/DataSettings';

type SettingsSectionId = 'templates' | 'assistant' | 'data' | 'transcription' | 'summary' | 'recording' | 'general';

interface SettingsNavItem {
  id: SettingsSectionId;
  label: string;
  description: string;
  group: 'core' | 'system';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: SettingsNavItem[] = [
  {
    id: 'transcription',
    label: '语音转写',
    description: '本地与联网转写模型、实时字幕与说话人',
    group: 'core',
    icon: AudioWaveform,
  },
  {
    id: 'summary',
    label: '智能纪要',
    description: '纪要模型、自动生成与默认输出语言',
    group: 'core',
    icon: Sparkles,
  },
  {
    id: 'recording',
    label: '录音与设备',
    description: '麦克风、系统声音、录音保存与提醒',
    group: 'core',
    icon: Mic,
  },
  {id:'templates',label:'模板中心',description:'导入、提炼和管理纪要模板',group:'core',icon:Files},
  {id:'assistant',label:'智能助手',description:'悬浮小助手与专题模型',group:'system',icon:Bot},
  {id:'data',label:'数据管理',description:'本机数据、目录与导出',group:'system',icon:Database},
  {
    id: 'general',
    label: '通用与外观',
    description: '主题预设、系统通知、存储与实验功能',
    group: 'system',
    icon: Palette,
  },
];

function resolveSectionFromQuery(tab: string | null): {
  section: SettingsSectionId;
  highlightBeta: boolean;
} {
  switch (tab) {
    case 'templates':case 'assistant':case 'data':return {section:tab,highlightBeta:false};
    case 'Transcriptionmodels':
    case 'transcription':
      return { section: 'transcription', highlightBeta: false };
    case 'summaryModels':
    case 'summary':
      return { section: 'summary', highlightBeta: false };
    case 'recording':
      return { section: 'recording', highlightBeta: false };
    case 'beta':
      return { section: 'general', highlightBeta: true };
    case 'general':
      return { section: 'general', highlightBeta: false };
    default:
      return { section: 'transcription', highlightBeta: false };
  }
}

export default function SettingsPage() {
  const router = useRouter();
  const { transcriptModelConfig, setTranscriptModelConfig, modelConfig } = useConfig();
  const { activeMode, activeModelLabel } = useTranscriptionModeSwitch();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isScrolled = useScrolledContainer(scrollContainerRef);

  const [activeSection, setActiveSection] = useState<SettingsSectionId>('transcription');
  const [highlightBeta, setHighlightBeta] = useState(false);
  const [initialMode, setInitialMode] = useState<'local' | 'online'>();

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const tab = query.get('tab');
    const mode = query.get('mode');
    if (mode === 'online' || mode === 'local') setInitialMode(mode);
    const resolved = resolveSectionFromQuery(tab);
    setActiveSection(resolved.section);
    setHighlightBeta(resolved.highlightBeta);
  }, []);

  useEffect(() => {
    const loadTranscriptConfig = async () => {
      try {
        const config = (await invoke('api_get_transcript_config')) as any;
        if (config) {
          setTranscriptModelConfig({
            provider: config.provider || 'localWhisper',
            model: config.model || 'large-v3',
            apiKey: config.apiKey || null,
          });
        }
      } catch (error) {
        console.error('Failed to load transcript config:', error);
      }
    };
    void loadTranscriptConfig();
  }, [setTranscriptModelConfig]);

  const currentMeta = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];

  const getItemSubtitle = (item: SettingsNavItem): string => {
    if (item.id === 'transcription') {
      return `${activeMode === 'online' ? '联网' : '本地'} · ${activeModelLabel}`;
    }
    if (item.id === 'summary') {
      return modelConfig.model || '点击配置纪要模型';
    }
    if (item.id === 'recording') {
      return '设备与录音文件';
    }
    return item.description;
  };

  const renderNavGroup = (group: 'core' | 'system', heading: string) => (
    <div className="space-y-1">
      <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground/85">
        {heading}
      </div>
      {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
        const Icon = item.icon;
        const active = activeSection === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => {
              setActiveSection(item.id);
              if (item.id !== 'general') setHighlightBeta(false);
              scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`focus-ring flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-all ${
              active
                ? 'border-primary/35 bg-accent/80 text-foreground shadow-sm'
                : 'border-transparent bg-transparent text-foreground/80 hover:border-border/60 hover:bg-card/60 hover:text-foreground'
            }`}
          >
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors ${
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary/75 text-muted-foreground'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{item.label}</span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {getItemSubtitle(item)}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Sticky Liquid Glass Header */}
      <div
        className={`shrink-0 transition-all duration-200 ${
          isScrolled ? 'glass-header glass-header-scrolled' : 'glass-header'
        }`}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => router.back()}
              className="focus-ring inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-card/70 px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent/60"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>返回</span>
            </button>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-foreground">设置</h1>
              <p className="text-xs text-muted-foreground">
                会议配置、模板、智能助手与本机数据
              </p>
            </div>
          </div>
        </div>
        <ScrollProgressBar containerRef={scrollContainerRef} />
      </div>

      {/* Scrollable Body with Left Navigation + Right Content */}
      <div ref={scrollContainerRef} className="custom-scrollbar flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-6 pb-14 pt-6">
          {/* Compact mobile/narrow-screen switcher */}
          <div className="mb-5 flex flex-wrap gap-1.5 rounded-2xl border border-border/70 bg-card/55 p-1.5 md:hidden">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.id);
                    if (item.id !== 'general') setHighlightBeta(false);
                  }}
                  className={`focus-ring inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[240px_minmax(0,1fr)]">
            {/* Desktop Sticky Grouped Sidebar */}
            <aside
              aria-label="设置分类"
              className="bento-tile sticky top-6 hidden space-y-5 p-3 md:block"
            >
              {renderNavGroup('core', '核心会议配置')}
              <div className="h-px bg-border/60" />
              {renderNavGroup('system', '个性化与系统')}
            </aside>

            {/* Active Section Content */}
            <section aria-label={currentMeta.label} className="min-w-0 space-y-4">
              <div className="px-1">
                <h2 className="text-lg font-bold tracking-tight text-foreground">
                  {currentMeta.label}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">{currentMeta.description}</p>
              </div>

              {activeSection === 'transcription' && (
                <div className="bento-tile p-5 sm:p-6">
                  <TranscriptSettings
                    initialMode={initialMode}
                    transcriptModelConfig={transcriptModelConfig}
                    setTranscriptModelConfig={setTranscriptModelConfig}
                  />
                </div>
              )}

              {activeSection === 'templates' && <TemplateManager/>}
              {activeSection === 'assistant' && <AssistantSettings/>}
              {activeSection === 'data' && <DataSettings/>}
              {activeSection === 'summary' && <SummaryModelSettings />}

              {activeSection === 'recording' && (
                <div className="bento-tile p-5 sm:p-6">
                  <RecordingSettings />
                </div>
              )}

              {activeSection === 'general' && (
                <PreferenceSettings highlightBeta={highlightBeta} />
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
