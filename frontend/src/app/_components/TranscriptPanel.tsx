'use client';
import { SessionHints, SuggestedTopic, TopicPicker } from '@/components/Notebooks';
import { useMeetingReview } from '@/components/MeetingReview';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  AudioWaveform,
  CheckCircle2,
  Copy,
  FileText,
  GlobeIcon,
  History,
  Mic,
  PenLine,
  Search,
  SlidersHorizontal,
  Sparkles,
  FolderInput,
  Volume2,
  AlertCircle,
  Clock,
} from 'lucide-react';
import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { PermissionWarning } from '@/components/PermissionWarning';
import { Button } from '@/components/ui/button';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { usePermissionCheck } from '@/hooks/usePermissionCheck';
import { ModalType } from '@/hooks/useModalState';
import { useIsLinux } from '@/hooks/usePlatform';
import type { InlineTranscriptChange } from '@/components/InlineTranscriptEditor';
import { RecordingSpeakerEditor } from '@/components/RecordingSpeakerEditor';
import { TranscriptionModeToggle } from '@/components/TranscriptionModeToggle';
import { useTranscriptionModeSwitch } from '@/hooks/useTranscriptionModeSwitch';
import type { TranscriptionMode } from '@/lib/transcription-profiles';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { formatMeetingShortTime } from '@/lib/meeting-time';
import { BentoCard, BentoGrid } from '@/components/design-system/BentoGrid';
import {
  ScrollProgressBar,
  StoryStep,
  WorkflowStoryTimeline,
  useScrolledContainer,
} from '@/components/design-system/ScrollStory';

interface TranscriptPanelProps {
  isProcessingStop: boolean;
  isStopping: boolean;
  showModal: (name: ModalType, message?: string, tab?: TranscriptionMode) => void;
  onStartRecording?: () => void;
  isRecordingDisabled?: boolean;
}

const WORKFLOW_STORY_STEPS: StoryStep[] = [
  {
    number: '01',
    title: '双路拾音 · 实时记录',
    subtitle: '麦克风与系统声音同步采集',
    description:
      '支持本机 Qwen3-ASR / Whisper 离线转写或百炼 Qwen 实时字幕，边说边呈现并自动标记说话人编号。',
    badge: '记录',
    icon: <Mic className="h-5 w-5" aria-hidden="true" />,
  },
  {
    number: '02',
    title: '逐句校对 · 随时修订',
    subtitle: '录音中与会后皆可直接编辑',
    description:
      '点击任意句子即可原位修改文字、按 Alt+Enter 快速分段，或为说话人重命名，全会议发言同步更新。',
    badge: '校对',
    icon: <PenLine className="h-5 w-5" aria-hidden="true" />,
  },
  {
    number: '03',
    title: '智能纪要 · 自动提炼',
    subtitle: '自动摘要或八种中文模板',
    description:
      '根据会议、访谈或课堂的实际内容提炼重点、决议与待办，并可在富文本编辑器中继续润色保存。',
    badge: '整理',
    icon: <Sparkles className="h-5 w-5" aria-hidden="true" />,
  },
  {
    number: '04',
    title: '原文溯源 · 瞬时回听',
    subtitle: '全文关键词高亮与时间戳跳转',
    description:
      '点击时间戳从原声位置回听、支持倍速与滚动跟随；全文查找无需提前翻页，按说话人快速筛选。',
    badge: '回看',
    icon: <Search className="h-5 w-5" aria-hidden="true" />,
  },
];

export function TranscriptPanel({
  isProcessingStop,
  isStopping,
  showModal,
  onStartRecording,
  isRecordingDisabled = false,
}: TranscriptPanelProps) {
  const router = useRouter();
  const { transcripts, transcriptContainerRef, copyTranscript, editRecordingTranscript, currentMeetingId } =
    useTranscripts();
  const [speakerId, setSpeakerId] = useState<string | null>(null);
  const saveText = useCallback(
    (change: InlineTranscriptChange) =>
      editRecordingTranscript({
        transcriptId: change.id,
        expectedText: change.expectedText,
        text: change.text,
        splitAt: change.splitAt,
        action: 'text',
      }),
    [editRecordingTranscript]
  );

  const { transcriptModelConfig, modelConfig, betaFeatures } = useConfig();
  const { activeMode, activeModelLabel, meetingApiConfig } = useTranscriptionModeSwitch();
  const { isRecording, isPaused } = useRecordingState();
  const { checkPermissions, isChecking, hasSystemAudio, hasMicrophone } = usePermissionCheck();
  const { meetings, setCurrentMeeting } = useSidebar();
  const { openImportDialog } = useImportDialog();
  const isLinux = useIsLinux();

  const isScrolled = useScrolledContainer(transcriptContainerRef);

  const segments = useMemo(
    () =>
      transcripts.map((t) => ({
        id: t.id,
        timestamp: t.audio_start_time ?? 0,
        partial: t.is_partial,
        endTime: t.audio_end_time,
        text: t.text,
        speaker: t.speaker,
        confidence: t.confidence,
      })),
    [transcripts]
  );

  const review = useMeetingReview({
    id: isRecording ? currentMeetingId ?? undefined : undefined,
    live: true, paused: isPaused, disabled: isStopping || isProcessingStop,
    segments, onSave: saveText,
  });
  const showIdleWorkspace =
    !isRecording && !isStopping && !isProcessingStop && segments.length === 0;
  const recentMeetings = useMemo(() => meetings.slice(0, 4), [meetings]);

  return (
    <div
      ref={transcriptContainerRef}
      className="custom-scrollbar flex h-full w-full flex-col overflow-y-auto"
    >
      {/* Sticky Liquid Glass Header + Scroll Progress */}
      <div
        className={`sticky top-0 z-10 transition-all duration-200 ${
          isScrolled ? 'glass-header glass-header-scrolled' : 'glass-header'
        }`}
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/12 text-primary">
              <AudioWaveform className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-foreground">
                {isRecording ? '实时录音转写' : '录音工作台'}
              </h1>
              <p className="text-[11px] text-muted-foreground">
                {isRecording
                  ? isPaused
                    ? '录音已暂停 · 可随时继续或直接校对文字'
                    : '正在实时拾音与转写 · 点击任意句子可直接编辑'
                  : '准备就绪 · 点击底部红色按钮或下方入口开始记录'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="转写工具栏">
            <TopicPicker disabled={isStopping || isProcessingStop}/>
            {!isRecording && !isStopping && !isProcessingStop && <SessionHints recent={recentMeetings[0]?.id} endpoint={transcriptModelConfig?.provider==='meeting-api' && meetingApiConfig?.protocol==='bailian-streaming' && meetingApiConfig.mode==='online'?meetingApiConfig.endpoint:''}/>}
            {isRecording && !isStopping && !isProcessingStop && <SuggestedTopic text={segments.slice(0,100).filter(segment=>!segment.partial).map(segment=>segment.text).join('\n')}/>}
            {!isRecording && !isStopping && !isProcessingStop && (
              <>
                <TranscriptionModeToggle
                  size="sm"
                  onNeedsSetup={(mode, reason) => showModal('modelSelector', reason, mode)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => showModal('modelSelector')}
                  className="gap-1.5"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
                  <span>模型设置</span>
                </Button>
              </>
            )}
            {transcripts?.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={copyTranscript}
                title="复制转写"
                className="gap-1.5"
              >
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">复制</span>
              </Button>
            )}
            {transcriptModelConfig.provider === 'localWhisper' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => showModal('languageSettings')}
                title="转写语言"
                className="gap-1.5"
              >
                <GlobeIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">语言</span>
              </Button>
            )}
          </div>
        </div>
        {review.panel}
        <ScrollProgressBar containerRef={transcriptContainerRef} />
      </div>

      {/* Permission Warning - Not needed on Linux */}
      {!isRecording && !isChecking && !isLinux && (!hasMicrophone || !hasSystemAudio) && (
        <div className="mx-auto w-full max-w-5xl px-5 pt-4">
          <PermissionWarning
            hasMicrophone={hasMicrophone}
            hasSystemAudio={hasSystemAudio}
            onRecheck={checkPermissions}
            isRechecking={isChecking}
          />
        </div>
      )}

      {/* Main Content Area: Bento Idle Workspace OR Live Transcript Stream */}
      <div className="min-h-0 flex-1">
        <AnimatePresence mode="wait">
          {showIdleWorkspace ? (
            <motion.div
              key="bento-workspace"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              className="mx-auto w-full max-w-5xl px-5 pb-32 pt-5"
            >
              {/* Bento Grid Dashboard */}
              <BentoGrid>
                {/* Hero Tile (7 cols) — calm welcome without duplicate record/settings clutter */}
                <BentoCard accentGlow className="md:col-span-7 flex flex-col justify-between p-6">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-2.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-foreground">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        生煎包 · 小包记中文会议助手
                      </span>
                      <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                        开始一场会议
                      </h2>
                      <p className="max-w-lg text-sm leading-relaxed text-muted-foreground">
                        选择专题，回顾上次进展。录音前请确认设备状态并告知参会者。
                      </p>
                    </div>
                    <img
                      src="/mascot/guide/welcome.png"
                      alt="小包记"
                      draggable={false}
                      className="hidden h-24 w-24 shrink-0 select-none object-contain drop-shadow-sm sm:block"
                    />
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2.5">
                    <Button disabled={isRecordingDisabled || !onStartRecording || (!hasMicrophone && !hasSystemAudio && !isLinux)} onClick={()=>onStartRecording?.()}>开始会议</Button>
                    <Button variant="outline" onClick={()=>router.push('/actions')}>跟进任务与决策</Button>
                    <Button variant="outline" onClick={()=>router.push('/library?import=1')}>导入历史纪要</Button>
                    {betaFeatures.importAndRetranscribe && (
                      <Button
                        size="default"
                        variant="outline"
                        onClick={() => openImportDialog()}
                        className="gap-2 rounded-full"
                      >
                        <FolderInput className="h-4 w-4 text-primary" />
                        <span>导入已有音频</span>
                      </Button>
                    )}
                    <Button
                      size="default"
                      variant="ghost"
                      onClick={() => window.dispatchEvent(new Event('xiaojian-open-guide'))}
                      className="gap-2 rounded-full text-muted-foreground hover:text-foreground"
                    >
                      <Sparkles className="h-4 w-4 text-primary" />
                      <span>查看小包记 4 步引导</span>
                    </Button>
                  </div>
                </BentoCard>

                {/* Readiness & Audio Tile (5 cols) */}
                <BentoCard className="md:col-span-5 flex flex-col justify-between p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-foreground">录音前状态检查</h3>
                    <button
                      type="button"
                      onClick={() => router.push('/settings?tab=recording')}
                      className="focus-ring rounded-lg px-2 py-1 text-xs font-medium text-primary hover:bg-accent/70"
                    >
                      设备设置
                    </button>
                  </div>

                  <ul className="my-3 space-y-2.5 text-xs">
                    <li className="flex items-center justify-between rounded-xl border border-border/60 bg-secondary/40 px-3 py-2">
                      <span className="flex items-center gap-2 text-foreground">
                        <Mic className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        麦克风权限
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          hasMicrophone || isLinux ? 'text-success' : 'text-warning'
                        }`}
                      >
                        {hasMicrophone || isLinux ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            就绪
                          </>
                        ) : (
                          <>
                            <AlertCircle className="h-3.5 w-3.5" />
                            待授权
                          </>
                        )}
                      </span>
                    </li>
                    <li className="flex items-center justify-between rounded-xl border border-border/60 bg-secondary/40 px-3 py-2">
                      <span className="flex items-center gap-2 text-foreground">
                        <Volume2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        系统声音采集
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          hasSystemAudio || isLinux ? 'text-success' : 'text-warning'
                        }`}
                      >
                        {hasSystemAudio || isLinux ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            就绪
                          </>
                        ) : (
                          <>
                            <AlertCircle className="h-3.5 w-3.5" />
                            待授权
                          </>
                        )}
                      </span>
                    </li>
                    <li className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-secondary/40 px-3 py-2">
                      <span className="text-muted-foreground">当前转写</span>
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            activeMode === 'online'
                              ? 'bg-primary/15 text-primary'
                              : 'bg-success/15 text-success'
                          }`}
                        >
                          {activeMode === 'online' ? '联网' : '本地'}
                        </span>
                        <span className="max-w-[130px] truncate font-medium text-foreground">
                          {activeModelLabel}
                        </span>
                      </span>
                    </li>
                    <li className="flex items-center justify-between rounded-xl border border-border/60 bg-secondary/40 px-3 py-2">
                      <span className="text-muted-foreground">当前纪要模型</span>
                      <span className="max-w-[160px] truncate font-medium text-foreground">
                        {modelConfig.model || '未选择'}
                      </span>
                    </li>
                  </ul>
                </BentoCard>

                {/* Recent Meetings Bento Tile (full width 12 cols, no duplicate appearance tile) */}
                <BentoCard className="md:col-span-12 p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <History className="h-4 w-4 text-primary" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-foreground">最近会议</h3>
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
                        共 {meetings.length} 场
                      </span>
                    </div>
                    {meetings.length > 0 && (
                      <button
                        type="button"
                        onClick={()=>router.push('/library')}
                        className="focus-ring inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-primary hover:bg-accent/70"
                      >
                        打开笔记库
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {recentMeetings.length > 0 ? (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {recentMeetings.map((meeting) => (
                        <button
                          key={meeting.id}
                          type="button"
                          onClick={() => {
                            setCurrentMeeting(meeting);
                            router.push(`/meeting-details?id=${meeting.id}`);
                          }}
                          className="focus-ring group flex items-center gap-2.5 rounded-xl border border-border/60 bg-secondary/40 px-3 py-2.5 text-left transition-all hover:border-primary/40 hover:bg-accent/60"
                        >
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-card/80 text-muted-foreground transition-colors group-hover:text-primary">
                            <FileText className="h-4 w-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {meeting.title}
                            </span>
                            {formatMeetingShortTime(meeting.created_at) && (
                              <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                                <Clock className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                                {formatMeetingShortTime(meeting.created_at)}
                              </span>
                            )}
                          </div>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-border/70 bg-secondary/25 px-4 py-6 text-center">
                      <p className="text-sm font-medium text-foreground">还没有保存的会议记录</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        点击底部悬浮录制坞开始录音，结束后会自动归档至「笔记库」。
                      </p>
                    </div>
                  )}
                </BentoCard>
              </BentoGrid>

              {/* Scroll-Driven Storytelling Workflow Section */}
              <div className="mt-4">
                <WorkflowStoryTimeline
                  steps={WORKFLOW_STORY_STEPS}
                  scrollContainerRef={transcriptContainerRef}
                  heading="顺畅完成「记录 → 校对 → 整理 → 回看」"
                  subheading="向下滚动浏览生煎包的完整工作流。开始录音后，界面会自动切换为无干扰实时转写画布。"
                />
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="live-transcript-stream"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="flex h-full justify-center px-4 pb-28 pt-2"
            >
              <div className="h-full w-full max-w-[780px]">
                <VirtualizedTranscriptView
                  segments={segments}
                  reviews={review.reviews}
                  isRecording={isRecording}
                  isPaused={isPaused}
                  isProcessing={isProcessingStop}
                  isStopping={isStopping}
                  enableStreaming={false}
                  showConfidence={true}
                  onSaveTranscript={isRecording ? review.manualSave : undefined}
                  onEditSpeaker={isRecording ? setSpeakerId : undefined}
                  speakerEditingDisabled={isStopping || isProcessingStop || speakerId !== null}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {speakerId && (
        <RecordingSpeakerEditor
          transcriptId={speakerId}
          onClose={() => setSpeakerId(null)}
          disabled={isStopping || isProcessingStop}
        />
      )}
    </div>
  );
}
