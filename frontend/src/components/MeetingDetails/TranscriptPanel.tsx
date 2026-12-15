"use client";
import { TopicPicker } from '@/components/Notebooks';
import { useMeetingReview } from '@/components/MeetingReview';

import { Transcript, TranscriptSegmentData } from '@/types';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { TranscriptButtonGroup } from './TranscriptButtonGroup';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SpeakerAssignmentDialog } from './SpeakerAssignmentDialog';
import { TranscriptEditDialog } from './TranscriptEditDialog';
import { useMeetingPlayback } from '@/hooks/useMeetingPlayback';
import { MeetingAudioPlayer } from './MeetingAudioPlayer';
import { useTranscriptExplorer } from '@/hooks/useTranscriptExplorer';
import { filterTranscriptSegments, transcriptSpeakers } from '@/lib/transcript-explorer';
import { TranscriptExplorer } from './TranscriptExplorer';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { invokeTranscriptEdit, estimateSplitTime, type TranscriptEditContext, type TranscriptEditResult } from './transcript-edit-api';
import type { InlineTranscriptChange } from '../InlineTranscriptEditor';

interface TranscriptPanelProps {
  transcripts: Transcript[];
  customPrompt: string;
  onPromptChange: (value: string) => void;
  onCopyTranscript: () => void;
  onOpenMeetingFolder: () => Promise<void>;
  isRecording: boolean;
  disableAutoScroll?: boolean;

  // Optional pagination props (when using virtualization)
  usePagination?: boolean;
  segments?: TranscriptSegmentData[];
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalCount?: number;
  loadedCount?: number;
  onLoadMore?: () => void;

  // Retranscription props
  meetingId?: string;
  meetingFolderPath?: string | null;
  onRefetchTranscripts?: () => Promise<void>;
}

export function TranscriptPanel({
  transcripts,
  customPrompt,
  onPromptChange,
  onCopyTranscript,
  onOpenMeetingFolder,
  isRecording,
  disableAutoScroll = false,
  usePagination = false,
  segments,
  hasMore,
  isLoadingMore,
  totalCount,
  loadedCount,
  onLoadMore,
  meetingId,
  meetingFolderPath,
  onRefetchTranscripts,
}: TranscriptPanelProps) {
  const { isRecording: globalRecordingActive } = useRecordingState();
  const editingDisabled = isRecording || globalRecordingActive;
  const playbackDisabled = isRecording || globalRecordingActive;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [textEditingId, setTextEditingId] = useState<string | null>(null);
  const [followPlayback, setFollowPlayback] = useState(true);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [speaker, setSpeaker] = useState<string | null>(null);
  const findButtonRef = useRef<HTMLButtonElement>(null);
  const [reviewOpen,setReviewOpen] = useState(false);
  const explorer = useTranscriptExplorer(meetingId ?? '', findOpen || reviewOpen);
  const playback = useMeetingPlayback(meetingId ?? '', playbackDisabled);
  useEffect(() => { setEditingId(null); setTextEditingId(null); setFollowPlayback(true); setFindOpen(false); setQuery(''); setSpeaker(null); }, [meetingId]);
  const refresh = useCallback(async () => { explorer.reload(); await playback.reloadTimeline(); await onRefetchTranscripts?.(); }, [explorer.reload, playback.reloadTimeline, onRefetchTranscripts]);
  const saveText = useCallback(async (change: InlineTranscriptChange) => {
    if (!meetingId) throw new Error('未找到会议');
    setFollowPlayback(false);
    let splitTime: number | null = null;
    if (change.splitAt !== undefined) {
      const context = await invokeTranscriptEdit<TranscriptEditContext>('get_transcript_edit_context', { meetingId, transcriptId: change.id });
      const estimate = Number(estimateSplitTime(change.text, change.splitAt, context.segment));
      const { audioStartTime, audioEndTime } = context.segment;
      if (audioStartTime !== null && audioEndTime !== null && estimate > audioStartTime && estimate < audioEndTime) splitTime = estimate;
    }
    const result = await invokeTranscriptEdit<TranscriptEditResult>(change.splitAt === undefined ? 'edit_meeting_transcript' : 'split_meeting_transcript', {
      meetingId, transcriptId: change.id, expectedText: change.expectedText, text: change.text,
      ...(change.splitAt === undefined ? {} : { splitAt: change.splitAt, splitTime }),
    });
    if (result.exportWarning) toast.warning(result.exportWarning);
    try { await refresh(); } catch (error) { toast.warning('修改已保存，但列表刷新失败', { description: String(error) }); }
  }, [meetingId, refresh]);
  const editSpeaker = useCallback((id: string) => { if (!editingDisabled) setEditingId(id); }, [editingDisabled]);
  const editText = useCallback((id: string) => { if (!editingDisabled) setTextEditingId(id); }, [editingDisabled]);
  const seekSegment = useCallback((id: string) => { void playback.seekSegment(id).catch(error => toast.error('无法定位播放', { description: String(error) })); }, [playback.seekSegment]);
  const knownTimestampIds = useMemo(() => new Set(playback.timeline.filter(segment => segment.start !== null && Number.isFinite(segment.start) && segment.start >= 0).map(segment => segment.id)), [playback.timeline]);
  // Convert transcripts to segments if pagination is not used but we want virtualization
  const convertedSegments = useMemo(() => {
    if (usePagination && segments) {
      return segments;
    }
    // Convert transcripts to segments for virtualization
    return transcripts.map(t => ({
      id: t.id,
      sourceId: (t.recognition as {sourceId?:string}|null)?.sourceId,
      timestamp: t.audio_start_time ?? 0,
      endTime: t.audio_end_time,
      text: t.text,
      speaker: t.speaker,
      confidence: t.confidence,
    }));
  }, [transcripts, usePagination, segments]);

  const filtering = findOpen && (query.trim() !== '' || speaker !== null);
  const matchedSegments = useMemo(() => filterTranscriptSegments(explorer.segments, query, speaker), [explorer.segments, query, speaker]);
  const displayedSegments = filtering ? matchedSegments : convertedSegments;
  const speakers = useMemo(() => transcriptSpeakers(explorer.segments), [explorer.segments]);
  const dialogSegments = filtering ? explorer.segments : convertedSegments;
  const review = useMeetingReview({
    id: meetingId, disabled: editingDisabled || !!explorer.error,
    loading: explorer.loading || !reviewOpen, onSave: saveText, seek: seekSegment,
    segments: reviewOpen || filtering ? explorer.segments : convertedSegments,
  });
  useEffect(() => setReviewOpen(review.open || review.running), [review.open,review.running]);

  // The complete timing index can point beyond the currently loaded page.
  // Fetch successive pages, respecting the pagination hook's 100ms debounce.
  useEffect(() => {
    const active = playback.activeSegmentId;
    if (filtering || !followPlayback || !active || convertedSegments.some(segment => segment.id === active) || !hasMore || isLoadingMore || editingDisabled || !onLoadMore) return;
    const timer = setTimeout(() => { void onLoadMore(); }, 150);
    return () => clearTimeout(timer);
  }, [playback.activeSegmentId, filtering, followPlayback, convertedSegments, hasMore, isLoadingMore, editingDisabled, onLoadMore]);

  return (
    <div className="relative flex h-full w-full min-w-0 flex-col bg-card/30 @container">
      {/* Title area */}
      <div className="glass-header shrink-0 px-4 py-3">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <span>转写原文</span>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
              {totalCount ?? convertedSegments.length} 段
            </span>
          </h2>
          {meetingId && (
            <button
              ref={findButtonRef}
              type="button"
              aria-expanded={findOpen}
              aria-label="查找本场转写"
              onClick={() => setFindOpen((value) => !value)}
              className={`focus-ring flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-medium transition-colors ${
                findOpen
                  ? 'bg-accent text-primary shadow-sm'
                  : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
              }`}
            >
              <Search size={14} />
              查找
            </button>
          )}
        </div>
        <TranscriptButtonGroup
          transcriptCount={usePagination ? (totalCount ?? convertedSegments.length) : (transcripts?.length || 0)}
          onCopyTranscript={onCopyTranscript}
          onOpenMeetingFolder={onOpenMeetingFolder}
          meetingId={meetingId}
          meetingFolderPath={meetingFolderPath}
          onRefetchTranscripts={refresh}
          isRecording={playbackDisabled}
        />
      </div>

      {meetingId && <div className="px-3 py-1"><TopicPicker meeting={meetingId}/></div>}
      {review.panel}
      {reviewOpen && explorer.error && <button onClick={explorer.reload} className="text-xs text-destructive">读取校对原文失败，点击重试</button>}
      {meetingId && <MeetingAudioPlayer playback={playback} follow={followPlayback} onFollowChange={setFollowPlayback} />}

      {findOpen && <TranscriptExplorer query={query} speaker={speaker} speakers={speakers}
        count={matchedSegments.length} loaded={explorer.segments.length} total={explorer.total}
        loading={explorer.loading} error={explorer.error} onQueryChange={setQuery} onSpeakerChange={setSpeaker}
        onClose={() => { setFindOpen(false); setQuery(''); setSpeaker(null); findButtonRef.current?.focus(); }} onRetry={explorer.reload} />}

      {/* Transcript content - use virtualized view for better performance */}
      <div className="min-h-0 flex-1 overflow-hidden pb-3 pt-2">
        {filtering && displayedSegments.length === 0 ? <div className="px-5 py-10 text-center text-sm text-muted-foreground" role="status">
          {explorer.loading ? '正在查找，请稍候…' : explorer.error ? '读取未完成，请重新读取后再查找' : '没有匹配的发言'}
          <p className="mt-2 text-xs text-muted-foreground/80">试试其他关键词，或选择全部说话人</p>
        </div> :
        <VirtualizedTranscriptView
          segments={displayedSegments}
          reviews={review.reviews}
          highlightQuery={filtering ? query : ''}
          onEditSpeaker={meetingId ? editSpeaker : undefined}
          onEditTranscript={meetingId ? editText : undefined}
          onSaveTranscript={meetingId ? review.manualSave : undefined}
          speakerEditingDisabled={editingDisabled || editingId !== null || textEditingId !== null}
          onSeekSegment={meetingId ? seekSegment : undefined}
          knownTimestampIds={knownTimestampIds}
          playbackDisabled={playbackDisabled || !playback.src || playback.isLoading}
          activeSegmentId={playback.src ? playback.activeSegmentId : null}
          followPlayback={followPlayback && !filtering}
          isRecording={isRecording}
          isPaused={false}
          isProcessing={false}
          isStopping={false}
          enableStreaming={false}
          showConfidence={true}
          disableAutoScroll={disableAutoScroll}
          hasMore={!filtering && hasMore}
          isLoadingMore={!filtering && isLoadingMore}
          totalCount={totalCount}
          loadedCount={loadedCount}
          onLoadMore={onLoadMore}
        />}
      </div>

      {meetingId && editingId && dialogSegments.some(s => s.id === editingId) && <SpeakerAssignmentDialog
        key={`${meetingId}:${editingId}`} meetingId={meetingId} transcriptId={editingId}
        disabled={editingDisabled}
        speaker={dialogSegments.find(s => s.id === editingId)?.speaker}
        onClose={() => setEditingId(null)} onComplete={refresh} />}
      {meetingId && textEditingId && <TranscriptEditDialog key={`${meetingId}:${textEditingId}`} meetingId={meetingId} transcriptId={textEditingId}
        disabled={editingDisabled} playbackTime={playback.src ? playback.currentTime : null}
        onClose={() => setTextEditingId(null)} onComplete={refresh} onEdited={review.edited} />}
      {/* Custom prompt input at bottom of transcript section */}
      {!isRecording && convertedSegments.length > 0 && (
        <details className="shrink-0 border-t border-border/70 bg-card/45 px-4 py-3">
          <summary className="cursor-pointer select-none text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            补充纪要背景{customPrompt.trim() ? ' · 已填写' : '（可选）'}
          </summary>
          {review.words.length>0 && <button type="button" className="mt-2 text-xs text-primary" onClick={()=>{
            const prefix='词库参考（仅核对原文已有名称，不补充事实）：';
            const lines=customPrompt.split('\n').filter(line=>!line.startsWith(prefix));
            onPromptChange([...lines,prefix+review.words.join('、')].join('\n').trim());
          }}>带入 {review.words.length} 个正确写法到下方背景 · 生成时随纪要发送</button>}
          <textarea
            aria-label="纪要背景"
            placeholder="补充纪要背景，例如参会者、专有名词、会议目标。人名或责任人不明确时请注明，不要要求模型猜测。"
            className="focus-ring mt-2 min-h-[80px] w-full resize-y rounded-xl border border-input bg-card/85 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground shadow-sm"
            value={customPrompt}
            onChange={(e) => onPromptChange(e.target.value)}
          />
        </details>
      )}
    </div>
  );
}
