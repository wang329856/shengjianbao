"use client";
import type { SummaryDetailLevel } from '@/lib/summary-detail-preferences';
import type {SummaryExtraction} from '@/hooks/meeting-details/useSummaryGeneration';

import { MeetingSummary, Summary, Transcript } from '@/types';
import { BlockNoteSummaryView, BlockNoteSummaryViewRef } from '@/components/AISummary/BlockNoteSummaryView';
import { EmptyStateSummary } from '@/components/EmptyStateSummary';
import { ModelConfig } from '@/components/ModelSettingsModal';
import { SummaryGeneratorButtonGroup } from './SummaryGeneratorButtonGroup';
import { SummaryUpdaterButtonGroup } from './SummaryUpdaterButtonGroup';
import { useEffect, useRef, useState, RefObject } from 'react';
import { toast } from 'sonner';
import { Languages, ChevronDown, PanelRightClose, Clock,BookOpen,PenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { invoke } from '@tauri-apps/api/core';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { LanguagePickerPopover } from '@/components/LanguagePickerPopover';
import { useRecentLanguages } from '@/hooks/useRecentLanguages';
import { labelForCode } from '@/lib/summary-languages';
import {
  readMeetingSummaryLanguage,
  saveMeetingSummaryLanguage,
  SummaryLanguageStorage,
} from '@/lib/summary-language-preferences';
import { hasVisibleSummaryContent } from '@/lib/summary-content';
import { formatMeetingFullTime } from '@/lib/meeting-time';
import {rememberWord,TopicPicker,useLibrary} from '../Notebooks';
import {summaryText} from '@/lib/topic-insights';
import {glossary} from '@/lib/glossary';
import type {ModelNotes} from '@/lib/topic-memory';
import {syncWords} from '../Notebooks';
import {TopicMemory} from '../TopicMemory';
import { ScrollProgressBar, useScrolledContainer } from '@/components/design-system/ScrollStory';

interface SummaryPanelProps {
  extraction: SummaryExtraction;
  onExtractionChange:(value:SummaryExtraction)=>void;
  detailLevel?: SummaryDetailLevel;
  onDetailLevelChange?: (detail: SummaryDetailLevel) => void;
  meeting: {
    id: string;
    title: string;
    created_at: string;
  };
  meetingTitle: string;
  isSummaryDirty: boolean;
  summaryRef: RefObject<BlockNoteSummaryViewRef>;
  isSaving: boolean;
  onSaveAll: () => Promise<void>;
  onRestore: (raw: string) => void;
  onCopySummary: () => Promise<void>;
  aiSummary: MeetingSummary | null;
  summaryStatus: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error';
  transcripts: Transcript[];
  modelConfig: ModelConfig;
  setModelConfig: (config: ModelConfig | ((prev: ModelConfig) => ModelConfig)) => void;
  onSaveModelConfig: (config?: ModelConfig) => Promise<void>;
  onGenerateSummary: (customPrompt: string) => Promise<void>;
  onStopGeneration: () => void;
  customPrompt: string;
  onSaveSummary: (summary: MeetingSummary) => Promise<void>;
  onSummaryChange: (summary: Summary) => void;
  onDirtyChange: (isDirty: boolean) => void;
  summaryError: string | null;
  onRegenerateSummary: () => Promise<void>;
  getSummaryStatusMessage: (status: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error') => string;
  availableTemplates: Array<{ id: string, name: string, description: string }>;
  selectedTemplate: string;
  onTemplateSelect: (templateId: string, templateName: string) => void;
  isModelConfigLoading?: boolean;
  onOpenModelSettings?: (openFn: () => void) => void;
  onCollapseSummary?: () => void;
}

export function SummaryPanel({
  extraction,
  onExtractionChange,
  detailLevel = 'normal',
  onDetailLevelChange,
  meeting,
  meetingTitle,
  isSummaryDirty,
  summaryRef,
  isSaving,
  onSaveAll,
  onRestore,
  onCopySummary,
  aiSummary,
  summaryStatus,
  transcripts,
  modelConfig,
  setModelConfig,
  onSaveModelConfig,
  onGenerateSummary,
  onStopGeneration,
  customPrompt,
  onSaveSummary,
  onSummaryChange,
  onDirtyChange,
  summaryError,
  onRegenerateSummary,
  getSummaryStatusMessage,
  availableTemplates,
  selectedTemplate,
  onTemplateSelect,
  isModelConfigLoading = false,
  onOpenModelSettings,
  onCollapseSummary,
}: SummaryPanelProps) {
  const [summaryLang, setSummaryLang] = useState<string | null>(null);
  const [reading,setReading]=useState(false);
  const [summaryLangStorage, setSummaryLangStorage] = useState<SummaryLanguageStorage>('metadata');
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const summaryScrollRef = useRef<HTMLDivElement>(null);
  const isSummaryScrolled = useScrolledContainer(summaryScrollRef);
  const languageLoadVersionRef = useRef(0);
  const activeMeetingIdRef = useRef(meeting.id);
  const languageSaveVersionRef = useRef(0);
  const languageSaveLoopRunningRef = useRef(false);
  const latestLanguageSaveRequestRef = useRef<{
    version: number;
    meetingId: string;
    language: string | null;
    rollback: {
      language: string | null;
      storage: SummaryLanguageStorage;
    };
  } | null>(null);
  activeMeetingIdRef.current = meeting.id;
  const { addRecent } = useRecentLanguages();

  const effectiveLangLabel = summaryLang ? labelForCode(summaryLang) : '自动识别';
  const isLocalFallbackLanguage = summaryLangStorage === 'local_fallback';
  const autoSubtitle = isLocalFallbackLanguage
    ? "无录音目录的会议仅保存在本机"
    : "使用转写的主要语言";

  useEffect(() => {
    let cancelled = false;
    const loadVersion = languageLoadVersionRef.current + 1;
    languageLoadVersionRef.current = loadVersion;

    const loadSummaryLanguage = async () => {
      try {
        const stored = await readMeetingSummaryLanguage(meeting.id);
        if (!cancelled && languageLoadVersionRef.current === loadVersion) {
          setSummaryLang(stored.language);
          setSummaryLangStorage(stored.storage);
        }
      } catch (err) {
        console.error('Failed to load summary language:', err);
        toast.warning("无法读取已保存的纪要语言", {
          description: "读取会议元数据前暂时使用自动检测。",
        });
        if (!cancelled && languageLoadVersionRef.current === loadVersion) setSummaryLang(null);
      }
    };

    loadSummaryLanguage();

    return () => {
      cancelled = true;
    };
  }, [meeting.id]);

  const persistLatestLanguageSelection = async () => {
    if (languageSaveLoopRunningRef.current) return;
    languageSaveLoopRunningRef.current = true;

    try {
      while (true) {
        const request = latestLanguageSaveRequestRef.current;
        if (!request) return;

        try {
          const saved = await saveMeetingSummaryLanguage(request.meetingId, request.language);
          const latest = latestLanguageSaveRequestRef.current;
          if (
            latest?.version === request.version &&
            activeMeetingIdRef.current === request.meetingId
          ) {
            setSummaryLang(saved.language);
            setSummaryLangStorage(saved.storage);
            if (saved.storage === 'local_fallback') {
              toast.info("纪要语言已保存在本机", {
                description: "此会议没有录音目录，语言偏好仅保存在本机。",
              });
            }
            if (request.language) {
              addRecent(request.language);
            }
            return;
          }

          if (latest?.version === request.version) return;
        } catch (err) {
          const latest = latestLanguageSaveRequestRef.current;
          if (
            latest?.version === request.version &&
            activeMeetingIdRef.current === request.meetingId
          ) {
            console.error('Failed to persist summary language:', err);
            toast.error("保存纪要语言失败");
            setSummaryLang(request.rollback.language);
            setSummaryLangStorage(request.rollback.storage);
            return;
          }

          console.warn('Ignoring failed stale summary language save:', err);
          if (latest?.version === request.version) return;
        }
      }
    } finally {
      languageSaveLoopRunningRef.current = false;
    }
  };

  const handleLangChange = (code: string | null) => {
    const previous = summaryLang;
    const previousStorage = summaryLangStorage;
    const nextStored = code;
    languageLoadVersionRef.current += 1;
    latestLanguageSaveRequestRef.current = {
      version: languageSaveVersionRef.current + 1,
      meetingId: meeting.id,
      language: nextStored,
      rollback: {
        language: previous,
        storage: previousStorage,
      },
    };
    languageSaveVersionRef.current += 1;
    setSummaryLang(nextStored);
    setLangPickerOpen(false);
    void persistLatestLanguageSelection();
  };

  const isSummaryLoading = summaryStatus === 'processing' || summaryStatus === 'summarizing' || summaryStatus === 'regenerating';
  const hasSummary = hasVisibleSummaryContent(aiSummary);
  const extractionOptions=transcripts.length>0 && <fieldset aria-label="生成时同步提取" disabled={isSummaryLoading} className="mt-2 flex max-w-full flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
    {([['memories','同时提取记忆'],['hotwords','同时提取热词']] as const).map(([key,label])=><label key={key} className="inline-flex cursor-pointer items-center gap-1.5 py-1 hover:text-foreground">
      <input type="checkbox" className="h-3.5 w-3.5 cursor-pointer accent-primary" checked={extraction[key]} onChange={event=>onExtractionChange({...extraction,[key]:event.target.checked})}/>{label}
    </label>)}
  </fieldset>;
  const library=useLibrary();
  const topic=library.topics.find(item=>item.id===library.links[meeting.id]);
  const extracted=(aiSummary as {topic_suggestions?:ModelNotes}|null)?.topic_suggestions;
  const [canUndo, setCanUndo] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoredVersion, setRestoredVersion] = useState(0);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  useEffect(() => {
    let active = true;
    setCanUndo(false);
    if (!isSummaryLoading) invoke<boolean>('can_restore_summary', { meetingId: meeting.id })
      .then(value => { if (active) setCanUndo(value); }).catch(console.error);
    return () => { active = false; };
  }, [meeting.id, isSummaryLoading, summaryStatus, restoring]);
  const restore = async () => {
    setRestoring(true);
    try {
      const raw = await invoke<string>('restore_summary', { meetingId: meeting.id });
      if (activeMeetingIdRef.current === meeting.id) {
        onRestore(raw);
        setRestoredVersion(version => version + 1);
      }
      toast.success('已恢复上一版纪要');
    } catch (error) { toast.error('恢复失败', { description: String(error) }); }
    finally { setRestoring(false); }
  };
  const generateAfterSave = async (generate: () => Promise<void>) => {
    try {
      if (summaryRef.current?.isDirty) await summaryRef.current.saveSummary();
      await generate();
    } catch (error) { toast.error('未能开始生成', { description: String(error) }); }
  };
  const recordedTimeLabel = formatMeetingFullTime(meeting.created_at);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const state = isSummaryLoading
      ? 'summarizing'
      : summaryStatus === 'completed' && hasSummary
        ? 'ready'
        : 'idle';
    window.dispatchEvent(new CustomEvent('xiaojian-summary-status', { detail: { state } }));
    return () => {
      window.dispatchEvent(new CustomEvent('xiaojian-summary-status', { detail: { state: 'idle' } }));
    };
  }, [isSummaryLoading, summaryStatus, hasSummary]);

  const languageSlot = (
    <Popover open={langPickerOpen} onOpenChange={setLangPickerOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          title={`纪要语言：${effectiveLangLabel}${isLocalFallbackLanguage ? "（已保存在本机）" : ''}`}
          aria-label="设置纪要语言"
        >
          <Languages size={18} />
          <span className="hidden @[40rem]:inline">{effectiveLangLabel}</span>
          <ChevronDown size={14} className="text-gray-400" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-auto p-0 border-0 shadow-none bg-transparent"
      >
        <LanguagePickerPopover
          value={summaryLang}
          onChange={handleLangChange}
          onClose={() => setLangPickerOpen(false)}
          autoSubtitle={autoSubtitle}
        />
      </PopoverContent>
    </Popover>
  );

  return (
    <div className="flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-card/20 @container">
      {/* Top-level actions — sticky Liquid Glass header */}
      <div
        className={`shrink-0 transition-all duration-200 ${
          isSummaryScrolled ? 'glass-header glass-header-scrolled' : 'glass-header'
        }`}
      >
        <div className="px-4 py-3">
          <div className="flex w-full min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-2">
              {meeting.id.startsWith('minutes-') && <><span className="max-w-full truncate text-sm font-medium">{meetingTitle}</span><TopicPicker meeting={meeting.id}/></>}
              <div className="min-w-0 max-w-full">
                <SummaryGeneratorButtonGroup
                  detailLevel={detailLevel}
                  onDetailLevelChange={onDetailLevelChange}
                  modelConfig={modelConfig}
                  setModelConfig={setModelConfig}
                  onSaveModelConfig={onSaveModelConfig}
                  onGenerateSummary={prompt => generateAfterSave(() => onGenerateSummary(prompt))}
                  onStopGeneration={onStopGeneration}
                  customPrompt={customPrompt}
                  summaryStatus={summaryStatus}
                  availableTemplates={availableTemplates}
                  selectedTemplate={selectedTemplate}
                  onTemplateSelect={onTemplateSelect}
                  hasTranscripts={transcripts.length > 0}
                  hasSummary={hasSummary}
                  isModelConfigLoading={isModelConfigLoading}
                  onOpenModelSettings={onOpenModelSettings}
                  languageSlot={transcripts.length > 0 || hasSummary ? languageSlot : undefined}
                />
                {hasSummary && extractionOptions}
              </div>

              {!topic && !isSummaryLoading && extracted && (!!extracted.memories.length || !!extracted.hotwords.length) && <span className="text-xs text-muted-foreground">选择专题后可核对本次提取的记忆和热词</span>}
              {topic && !isSummaryLoading && <TopicMemory topic={topic} meeting={meeting.id} remember={rememberWord} syncWords={syncWords}
                generated={extracted} knownWords={glossary('',topic.words,library.global).words}
                date={meeting.created_at} title={meeting.title} summary={hasSummary && !isSummaryDirty?summaryText(aiSummary):''}
                transcript={transcripts.map(segment=>segment.text).join('\n')}
                model={modelConfig.provider+':'+modelConfig.model}
                read={hasSummary?async()=>await summaryRef.current?.getMarkdown()??'':undefined}
                generate={!isModelConfigLoading && transcripts.length?context=>generateAfterSave(()=>onGenerateSummary([customPrompt,context].filter(Boolean).join('\n'))):undefined}/>}
              {canUndo && !isSummaryLoading && <Button variant="outline" size="sm" disabled={restoring || isSaving || isSummaryDirty} title={isSummaryDirty ? '请先保存当前修改' : '恢复上一次保存的纪要'} onClick={() => setConfirmRestoreOpen(true)}>恢复上一版纪要</Button>}
              {hasSummary && !isSummaryLoading && (
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" className="inline-flex items-center gap-1 rounded-lg p-2 text-xs hover:bg-secondary" aria-pressed={reading} title={reading?'直接编辑':'阅读模式'} onClick={()=>setReading(!reading)}>
                    {reading?<PenLine size={15}/>:<BookOpen size={15}/>}<span className="hidden @[40rem]:inline">{reading?'编辑':'阅读'}</span>
                  </button>
                  <SummaryUpdaterButtonGroup
                    isSaving={isSaving}
                    isDirty={isSummaryDirty}
                    onSave={onSaveAll}
                    onCopy={onCopySummary}
                  />
                </div>
              )}
            </div>

            {onCollapseSummary && (
              <button
                type="button"
                onClick={onCollapseSummary}
                aria-expanded={true}
                aria-label="收起右侧摘要栏"
                title="收起右侧摘要栏（聚焦中间转写）"
                className="focus-ring hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground md:flex"
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            )}
          </div>
          {recordedTimeLabel && (
            <div className="mt-1.5 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
              <Clock className="h-3 w-3 opacity-75" aria-hidden="true" />
              <span>{meeting.id.startsWith('minutes-')?'历史纪要 · '+new Date(meeting.created_at).toLocaleDateString()+' · 无录音':'记录时间：'+recordedTimeLabel}</span>
            </div>
          )}
        </div>
        {hasSummary && !isSummaryLoading && <ScrollProgressBar containerRef={summaryScrollRef} />}
      </div>

      {isSummaryLoading ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="bento-tile flex flex-col items-center px-10 py-8 text-center">
            <div className="mb-4 h-11 w-11 animate-spin rounded-full border-2 border-primary/25 border-t-primary" />
            <p className="text-sm font-semibold text-foreground">正在生成 AI 纪要…</p>
            <p className="mt-1 text-xs text-muted-foreground">正在提炼会议重点、决议与行动项</p>
          </div>
        </div>
      ) : !hasSummary ? (
        <EmptyStateSummary
          onGenerate={() => onGenerateSummary(customPrompt)}
          hasModel={modelConfig.provider !== null && modelConfig.model !== null}
          isGenerating={isSummaryLoading}
          error={summaryError}
        >{extractionOptions}</EmptyStateSummary>
      ) : (
        <div
          ref={summaryScrollRef}
          className="custom-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-auto"
        >
          <div className="mx-auto w-full max-w-4xl p-6">
            <div className="bento-tile p-5 sm:p-7">
              <BlockNoteSummaryView
                key={`${meeting.id}-${restoredVersion}`}
                ref={summaryRef}
                summaryData={aiSummary}
                reading={reading}
                onSave={onSaveSummary}
                onSummaryChange={onSummaryChange}
                onDirtyChange={onDirtyChange}
                status={summaryStatus}
                error={summaryError}
                onRegenerateSummary={() => {
                  void generateAfterSave(onRegenerateSummary);
                }}
                meeting={{
                  id: meeting.id,
                  title: meetingTitle,
                  created_at: meeting.created_at,
                }}
              />
            </div>
            {summaryStatus !== 'idle' && (
              <div
                role="status"
                className={`mt-4 rounded-xl border px-4 py-3 text-sm font-medium ${
                  summaryStatus === 'error'
                    ? 'border-destructive/30 bg-destructive/10 text-destructive'
                    : summaryStatus === 'completed'
                      ? 'border-success/30 bg-success/10 text-success'
                      : 'border-primary/30 bg-accent/60 text-accent-foreground'
                }`}
              >
                <p>{getSummaryStatusMessage(summaryStatus)}</p>
              </div>
            )}
          </div>
        </div>
      )}
      <Dialog open={confirmRestoreOpen} onOpenChange={setConfirmRestoreOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>确认恢复上一版纪要？</DialogTitle>
            <DialogDescription>
              此操作将使用上一版备份覆盖当前纪要内容。恢复操作本身无法再次撤销，是否继续？
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirmRestoreOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmRestoreOpen(false);
                void restore();
              }}
            >
              确认恢复
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
