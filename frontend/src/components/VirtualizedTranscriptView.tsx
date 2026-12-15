'use client';

import { useCallback, useRef, useReducer, startTransition, useEffect, useState, memo } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { InlineTranscriptEditor, type InlineTranscriptChange } from './InlineTranscriptEditor';
import { useAutoScroll } from "@/hooks/useAutoScroll";
import { useTranscriptStreaming } from "@/hooks/useTranscriptStreaming";
import { ConfidenceIndicator } from "./ConfidenceIndicator";
import type { ReviewRow } from '@/lib/meeting-review';
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { RecordingStatusBar } from "./RecordingStatusBar";
import { motion, AnimatePresence } from "framer-motion";
import { LiveTranscriptionPreview } from "@/components/LiveTranscriptionPreview";
import { TranscriptSegmentData } from "@/types";
import { highlightTranscriptText } from '@/lib/transcript-explorer';

export interface VirtualizedTranscriptViewProps {
    reviews?: ReadonlyMap<string, ReviewRow>;
    /** Transcript segments to display */
    segments: TranscriptSegmentData[];
    /** Whether recording is in progress */
    isRecording?: boolean;
    /** Whether recording is paused */
    isPaused?: boolean;
    /** Whether processing/finalizing transcription */
    isProcessing?: boolean;
    /** Whether stopping */
    isStopping?: boolean;
    /** Enable streaming effect for latest segment */
    enableStreaming?: boolean;
    /** Show confidence indicators */
    showConfidence?: boolean;
    /** Completely disable auto-scroll behavior (for meeting details page) */
    disableAutoScroll?: boolean;

    // Pagination props (infinite scroll)
    hasMore?: boolean;
    isLoadingMore?: boolean;
    totalCount?: number;
    loadedCount?: number;
    onLoadMore?: () => void;
    onEditSpeaker?: (transcriptId: string) => void;
    speakerEditingDisabled?: boolean;
    onEditTranscript?: (transcriptId: string) => void;
    onSaveTranscript?: (change: InlineTranscriptChange) => Promise<void>;
    onSeekSegment?: (transcriptId: string) => void;
    knownTimestampIds?: ReadonlySet<string>;
    playbackDisabled?: boolean;
    activeSegmentId?: string | null;
    followPlayback?: boolean;
    highlightQuery?: string;
}

// Threshold for enabling virtualization (below this, use simple rendering)
const VIRTUALIZATION_THRESHOLD = 10;

// Helper function to format seconds as recording-relative time [MM:SS]
function formatRecordingTime(seconds: number | undefined): string {
    if (seconds === undefined) return '[--:--]';

    const totalSeconds = Math.floor(seconds);
    const minutes = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;

    return `[${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}]`;
}

// Helper function to remove filler words and repetitions
function cleanStopWords(text: string): string {
    const stopWords = ['uh', 'um', 'er', 'ah', 'hmm', 'hm', 'eh', 'oh'];

    let cleanedText = text;
    stopWords.forEach(word => {
        const pattern = new RegExp(`\\b${word}\\b[,\\s]*`, 'gi');
        cleanedText = cleanedText.replace(pattern, ' ');
    });

    return cleanedText.replace(/\s+/g, ' ').trim();
}

// Memoized transcript segment component
const TranscriptSegment = memo(function TranscriptSegment({
    review,
    id,
    timestamp,
    text,
    confidence,
    speaker,
    isStreaming,
    showConfidence,
    onEditSpeaker,
    speakerEditingDisabled,
    onEditTranscript,
    onSaveTranscript,
    onEditingChange,
    onSeekSegment,
    timestampKnown = true,
    playbackDisabled,
    active = false,
    highlightQuery = '',
}: {
    id: string;
    timestamp: number;
    text: string;
    confidence?: number;
    review?: ReviewRow;
    speaker?: string | null;
    isStreaming: boolean;
    showConfidence: boolean;
    onEditSpeaker?: (transcriptId: string) => void;
    speakerEditingDisabled?: boolean;
    onEditTranscript?: (id: string) => void;
    onSaveTranscript?: (change: InlineTranscriptChange) => Promise<void>;
    onEditingChange?: (id: string, editing: boolean) => void;
    onSeekSegment?: (id: string) => void;
    timestampKnown?: boolean;
    playbackDisabled?: boolean;
    active?: boolean;
    highlightQuery?: string;
}) {
    const displayText = onEditTranscript || onSaveTranscript ? text : cleanStopWords(text) || (text.trim() === '' ? '[Silence]' : text);
    const content = highlightQuery ? highlightTranscriptText(displayText, highlightQuery).map((part, index) =>
        part.match ? <mark key={index} className="rounded bg-warning/25 px-0.5 text-foreground">{part.text}</mark> : part.text) : displayText;

    return (
        <div
            id={`segment-${id}`}
            data-transcript-id={id}
            data-playback-active={active ? 'true' : 'false'}
            aria-current={active ? 'true' : undefined}
            className={`group mb-2.5 rounded-2xl border p-3 transition-all duration-150 ${
                active
                    ? 'border-primary/50 bg-accent/70 shadow-sm ring-1 ring-primary/25'
                    : 'border-transparent bg-card/45 hover:border-border/70 hover:bg-card/75'
            }`}
        >
            <div className="flex items-start gap-3">
                <Tooltip>
                    <TooltipTrigger asChild>
                        {onSeekSegment ? <button type="button" onClick={() => onSeekSegment(id)} disabled={!timestampKnown || playbackDisabled}
                            title={!timestampKnown ? '此段没有可定位的录音时间' : playbackDisabled ? '当前无法播放录音' : '从此处播放录音'}
                            aria-label={`从 ${timestampKnown ? formatRecordingTime(timestamp) : '未知时间'} 播放录音`}
                            className="focus-ring mt-0.5 flex-shrink-0 rounded-lg bg-secondary/70 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-primary transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-60">
                            {timestampKnown ? formatRecordingTime(timestamp) : '[--:--]'}
                        </button> : <span tabIndex={0} className="mt-0.5 flex-shrink-0 rounded-lg bg-secondary/50 px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">{timestampKnown ? formatRecordingTime(timestamp) : '[--:--]'}</span>}
                    </TooltipTrigger>
                    <TooltipContent>{timestampKnown ? formatRecordingTime(timestamp) : '无定位时间'}</TooltipContent>
                </Tooltip>
                {showConfidence && <ConfidenceIndicator confidence={confidence} review={review}/>}
                <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center justify-between gap-2">
                        {onEditSpeaker ? (
                            <button
                                type="button"
                                disabled={speakerEditingDisabled}
                                onClick={() => onEditSpeaker(id)}
                                title="修改这段发言的说话人"
                                className="focus-ring inline-flex items-center rounded-full bg-accent/80 px-2.5 py-0.5 text-xs font-semibold text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {speaker || '未分配'}
                            </button>
                        ) : speaker ? (
                            <span className="inline-flex items-center rounded-full bg-accent/80 px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
                                {speaker}
                            </span>
                        ) : <span />}
                        {onEditTranscript && (
                            <button
                                type="button"
                                title="编辑这一段转写"
                                disabled={speakerEditingDisabled}
                                onClick={() => onEditTranscript(id)}
                                className="focus-ring rounded-lg px-2 py-0.5 text-xs font-medium text-muted-foreground opacity-70 transition-all hover:bg-secondary hover:text-primary group-hover:opacity-100 disabled:opacity-40"
                            >
                                编辑
                            </button>
                        )}
                    </div>
                    {onSaveTranscript && !isStreaming ? (
                        <InlineTranscriptEditor id={id} text={text} highlight={highlightQuery ? content : undefined} disabled={speakerEditingDisabled} onSave={onSaveTranscript} onEditingChange={editing => onEditingChange?.(id, editing)} />
                    ) : isStreaming ? (
                        <div className="rounded-xl border border-primary/25 bg-accent/45 px-3 py-2">
                            <p className="text-base leading-relaxed text-foreground">{content}</p>
                        </div>
                    ) : (
                        <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-foreground">{content}</p>
                    )}
                </div>
            </div>
        </div>
    );
});

export const VirtualizedTranscriptView: React.FC<VirtualizedTranscriptViewProps> = ({
    reviews,
    segments,
    isRecording = false,
    isPaused = false,
    isProcessing = false,
    isStopping = false,
    enableStreaming = false,
    showConfidence = true,
    disableAutoScroll = false,
    hasMore = false,
    isLoadingMore = false,
    totalCount = 0,
    loadedCount = 0,
    onLoadMore,
    onEditSpeaker,
    speakerEditingDisabled = false,
    onEditTranscript,
    onSaveTranscript,
    onSeekSegment,
    knownTimestampIds,
    playbackDisabled = false,
    activeSegmentId,
    followPlayback = false,
    highlightQuery = '',
}) => {
    // Create scroll ref first - shared between virtualizer and auto-scroll hook
    const scrollRef = useRef<HTMLDivElement>(null);
    // Ref for infinite scroll trigger element
    const loadMoreTriggerRef = useRef<HTMLDivElement>(null);
    const [editingIds, setEditingIds] = useState<ReadonlySet<string>>(new Set());
    const handleEditingChange = useCallback((id: string, editing: boolean) => {
        setEditingIds(previous => {
            if (previous.has(id) === editing) return previous;
            const next = new Set(previous);
            if (editing) next.add(id); else next.delete(id);
            return next;
        });
    }, []);
    const saveTranscript = useCallback(async (change: InlineTranscriptChange) => {
        const positions: { element: HTMLElement; top: number }[] = [];
        let element: HTMLElement | null = scrollRef.current;
        while (element) { positions.push({ element, top: element.scrollTop }); element = element.parentElement; }
        const restore = () => positions.forEach(position => { if (position.element.isConnected) position.element.scrollTop = position.top; });
        try { await onSaveTranscript?.(change); }
        finally { restore(); requestAnimationFrame(() => { restore(); requestAnimationFrame(restore); }); }
    }, [onSaveTranscript]);

    // Force re-render without flushSync (avoids React warning)
    const [, rerender] = useReducer((x: number) => x + 1, 0);

    // Setup virtualizer for efficient rendering of large lists
    const virtualizer = useVirtualizer({
        count: segments.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => 60, // Estimated height per segment
        overscan: 10, // Render extra items above/below viewport
        getItemKey: index => segments[index].id,
        rangeExtractor: range => [...new Set([...defaultRangeExtractor(range), ...segments.flatMap((segment, index) => editingIds.has(segment.id) ? [index] : [])])].sort((first, second) => first - second),
        onChange: () => {
            startTransition(() => {
                rerender();
            });
        },
    });

    // Custom hook for auto-scrolling (supports both virtualized and non-virtualized)
    useAutoScroll({
        scrollRef,
        segments,
        isRecording,
        isPaused,
        virtualizer,
        virtualizationThreshold: onSaveTranscript ? 1 : VIRTUALIZATION_THRESHOLD,
        disableAutoScroll: disableAutoScroll || editingIds.size > 0,
    });

    // Streaming text effect hook (typewriter animation for new transcripts)
    const { streamingSegmentId, getDisplayText } = useTranscriptStreaming(
        segments,
        isRecording,
        enableStreaming
    );

    // Infinite scroll: IntersectionObserver to trigger loading more
    useEffect(() => {
        if (!onLoadMore || !hasMore || isLoadingMore || isRecording || segments.length === 0) {
            return;
        }

        const triggerElement = loadMoreTriggerRef.current;
        if (!triggerElement) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting && hasMore && !isLoadingMore) {
                    onLoadMore();
                }
            },
            {
                root: null,
                rootMargin: '100px',
                threshold: 0,
            }
        );

        observer.observe(triggerElement);

        return () => observer.disconnect();
    }, [hasMore, isLoadingMore, onLoadMore, isRecording, segments.length]);

    // Scroll-based fallback for fast scrolling
    useEffect(() => {
        if (!onLoadMore || !hasMore || isLoadingMore || isRecording) return;

        const scrollElement = scrollRef.current;
        if (!scrollElement) return;

        let ticking = false;

        const handleScroll = () => {
            if (ticking || isLoadingMore || !hasMore) return;

            ticking = true;
            requestAnimationFrame(() => {
                const { scrollTop, scrollHeight, clientHeight } = scrollElement;
                const scrollBottom = scrollHeight - scrollTop - clientHeight;

                // Trigger load when within 200px of bottom
                if (scrollBottom < 200 && hasMore && !isLoadingMore) {
                    onLoadMore();
                }
                ticking = false;
            });
        };

        scrollElement.addEventListener('scroll', handleScroll, { passive: true });
        return () => scrollElement.removeEventListener('scroll', handleScroll);
    }, [onLoadMore, hasMore, isLoadingMore, isRecording]);

    // Use simple rendering for small lists, virtualization for large lists
    const useVirtualization = onSaveTranscript ? segments.length > 0 : segments.length >= VIRTUALIZATION_THRESHOLD;

    useEffect(() => {
        if (!followPlayback || !activeSegmentId || isRecording || editingIds.size > 0) return;
        const index = segments.findIndex(segment => segment.id === activeSegmentId);
        if (index < 0) return;
        if (useVirtualization) virtualizer.scrollToIndex(index, { align: 'center' });
        else {
            const container = scrollRef.current;
            const row = container?.ownerDocument.getElementById(`segment-${activeSegmentId}`);
            if (container && row) container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top - (container.clientHeight - row.clientHeight) / 2;
        }
    }, [activeSegmentId, followPlayback, useVirtualization, isRecording, editingIds.size]);

    return (
        <div ref={scrollRef} data-transcript-scroll className="custom-scrollbar flex flex-col h-full overflow-y-auto px-4 py-2">
            {/* Recording Status Bar - Sticky at top, always visible when recording */}
            <AnimatePresence>
                {isRecording && (
                    <div className="sticky top-0 z-10 pb-2 pt-1">
                        <RecordingStatusBar isPaused={isPaused} />
                    </div>
                )}
            </AnimatePresence>

            {/* Content - add padding when recording to prevent overlap */}
            <div className={isRecording ? 'pt-2' : ''}>
            {segments.length === 0 ? (
                // Empty state
                <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="bento-tile mx-auto mt-8 max-w-md p-8 text-center text-muted-foreground"
                >
                    {isRecording ? (
                        <>
                            <div className="flex items-center justify-center mb-3">
                                <div className={`h-3 w-3 rounded-full ${isPaused ? 'bg-warning' : 'bg-primary animate-pulse'}`} />
                            </div>
                            <p className="text-sm font-medium text-foreground">
                                {isPaused ? "录音已暂停" : "正在等待发言…"}
                            </p>
                            <p className="mt-1.5 text-xs text-muted-foreground">
                                {isPaused ? "点击底部播放按钮即可恢复录音" : "开始发言后将在此处显示实时转写"}
                            </p>
                        </>
                    ) : (
                        <>
                            <p className="text-lg font-semibold text-foreground">把交谈，变成有条理的记录</p>
                            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">开始录音，转写会显示在这里<br />也可以从侧栏回看以往的会议</p>
                        </>
                    )}
                </motion.div>
            ) : useVirtualization ? (
                // Virtualized rendering for large lists
                <>
                    <div
                        style={{
                            height: virtualizer.getTotalSize(),
                            width: "100%",
                            position: "relative",
                        }}
                    >
                        {virtualizer.getVirtualItems().map((virtualRow) => {
                            const segment = segments[virtualRow.index];
                            const isStreaming = streamingSegmentId === segment.id;

                            return (
                                <div
                                    key={segment.id}
                                    data-index={virtualRow.index}
                                    ref={virtualizer.measureElement}
                                    style={{
                                        position: "absolute",
                                        top: 0,
                                        left: 0,
                                        width: "100%",
                                        transform: `translateY(${virtualRow.start}px)`,
                                    }}
                                >
                                    <TranscriptSegment
                                        id={segment.id}
                                        timestamp={segment.timestamp}
                                        text={getDisplayText(segment)}
                                        speaker={segment.speaker}
                                        confidence={segment.confidence}
                                        review={reviews?.get(segment.id)}
                                        isStreaming={isStreaming}
                                        onEditSpeaker={onEditSpeaker}
                                        onEditTranscript={onEditTranscript}
                                        onSaveTranscript={onSaveTranscript ? saveTranscript : undefined}
                                        onEditingChange={handleEditingChange}
                                        onSeekSegment={onSeekSegment}
                                        timestampKnown={knownTimestampIds ? knownTimestampIds.has(segment.id) : true}
                                        playbackDisabled={playbackDisabled || isRecording || isStopping}
                                        active={segment.id === activeSegmentId}
                                        highlightQuery={highlightQuery}
                                        speakerEditingDisabled={speakerEditingDisabled || isStopping}
                                        showConfidence={showConfidence}
                                    />
                                </div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger and loading indicator */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-gray-500">
                                    <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">正在加载更多…</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-gray-400">
                                    已显示 {loadedCount} / {totalCount} 段
                                </span>
                            ) : null}
                        </div>
                    )}

                    {/* Listening indicator when recording */}
                    {!isStopping && isRecording && !isPaused && !isProcessing && segments.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="flex items-center gap-2 mt-4 text-gray-500"
                        >
                            <div className="w-2 h-2 bg-blue-500 rounded-full animate-pulse"></div>
                            <span className="text-sm">正在聆听…</span>
                        </motion.div>
                    )}
                </>
            ) : (
                // Simple rendering for small lists (better animations)
                <>
                    <div className="space-y-1">
                        {segments.map((segment) => {
                            const isStreaming = streamingSegmentId === segment.id;

                            return (
                                <motion.div
                                    key={segment.id}
                                    initial={{ opacity: 0, y: 5 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.15 }}
                                >
                                    <TranscriptSegment
                                        id={segment.id}
                                        timestamp={segment.timestamp}
                                        text={getDisplayText(segment)}
                                        speaker={segment.speaker}
                                        confidence={segment.confidence}
                                        review={reviews?.get(segment.id)}
                                        isStreaming={isStreaming}
                                        onEditSpeaker={onEditSpeaker}
                                        onEditTranscript={onEditTranscript}
                                        onSaveTranscript={onSaveTranscript ? saveTranscript : undefined}
                                        onEditingChange={handleEditingChange}
                                        onSeekSegment={onSeekSegment}
                                        timestampKnown={knownTimestampIds ? knownTimestampIds.has(segment.id) : true}
                                        playbackDisabled={playbackDisabled || isRecording || isStopping}
                                        active={segment.id === activeSegmentId}
                                        highlightQuery={highlightQuery}
                                        speakerEditingDisabled={speakerEditingDisabled || isStopping}
                                        showConfidence={showConfidence}
                                    />
                                </motion.div>
                            );
                        })}
                    </div>

                    {/* Infinite scroll trigger (for small lists that grow) */}
                    {(hasMore || isLoadingMore) && !isRecording && segments.length > 0 && (
                        <div ref={loadMoreTriggerRef} className="flex justify-center items-center py-4 mt-2">
                            {isLoadingMore ? (
                                <div className="flex items-center gap-2 text-gray-500">
                                    <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                                    <span className="text-sm">正在加载更多…</span>
                                </div>
                            ) : hasMore && totalCount > 0 ? (
                                <span className="text-sm text-gray-400">
                                    已显示 {loadedCount} / {totalCount} 段
                                </span>
                            ) : null}
                        </div>
                    )}

                    {/* Listening indicator when recording */}
                    {!isStopping && isRecording && !isPaused && !isProcessing && segments.length > 0 && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="flex items-center gap-2 mt-4 text-gray-500"
                        >
                            <div className="w-2 h-2 bg-blue-500 rounded-full animate-pulse"></div>
                            <span className="text-sm">正在聆听…</span>
                        </motion.div>
                    )}
                </>
            )}
            </div>
            <LiveTranscriptionPreview active={isRecording || isStopping} paused={isPaused} suspendScroll={editingIds.size > 0} />
        </div>
    );
};
