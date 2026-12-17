'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FileText, PanelRightOpen, Sparkles } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

const STORAGE_KEY = 'meetily.meetingDetails.transcriptPaneRatio';
const SUMMARY_COLLAPSE_KEY = 'shengjian.meetingDetails.summaryCollapsed';
const DEFAULT_RATIO = 0.3;
const MIN_RATIO = 0.3;
const MAX_RATIO = 0.5;

const TABS = [
  { value: 'transcript' as const, label: '转写', icon: FileText },
  { value: 'summary' as const, label: '纪要', icon: Sparkles },
];

function readStoredRatio(): number {
  if (typeof window === 'undefined') return DEFAULT_RATIO;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const n = raw == null ? NaN : Number(raw);
    return Number.isFinite(n) && n >= MIN_RATIO && n <= MAX_RATIO ? n : DEFAULT_RATIO;
  } catch {
    return DEFAULT_RATIO;
  }
}

function writeStoredRatio(value: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    // Layout persistence is optional.
  }
}

function readStoredSummaryCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(SUMMARY_COLLAPSE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeStoredSummaryCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SUMMARY_COLLAPSE_KEY, String(collapsed));
  } catch {
    // Layout persistence is optional.
  }
}

export type MeetingDetailsTab = 'transcript' | 'summary';

interface MeetingDetailsSplitViewProps {
  minutesOnly?: boolean;
  transcript: ReactNode;
  summary: ReactNode | ((controls: { isCollapsed: boolean; toggleCollapse: () => void }) => ReactNode);
  activeTab: MeetingDetailsTab;
  onTabChange: (tab: MeetingDetailsTab) => void;
  isSummaryLoading?: boolean;
  hasSummary?: boolean;
}

export function MeetingDetailsSplitView({
  minutesOnly = false,
  transcript,
  summary,
  activeTab,
  onTabChange,
  isSummaryLoading = false,
  hasSummary = false,
}: MeetingDetailsSplitViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(DEFAULT_RATIO);
  const [isDesktop, setIsDesktop] = useState(true);
  const [isSummaryCollapsed, setIsSummaryCollapsed] = useState(false);
  const dragging = useRef(false);
  const clampRatio = (value: number) => Math.min(MAX_RATIO, Math.max(MIN_RATIO, value));

  useEffect(() => {
    setRatio(readStoredRatio());
    setIsSummaryCollapsed(readStoredSummaryCollapsed());
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 768px)');
    const updateLayout = () => setIsDesktop(mediaQuery.matches);
    updateLayout();
    mediaQuery.addEventListener('change', updateLayout);
    return () => mediaQuery.removeEventListener('change', updateLayout);
  }, []);

  const toggleSummaryCollapse = useCallback(() => {
    setIsSummaryCollapsed((prev) => {
      const next = !prev;
      writeStoredSummaryCollapsed(next);
      return next;
    });
  }, []);

  const onPointerDown = useCallback((event: React.PointerEvent) => {
    event.preventDefault();
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  }, []);

  const onPointerMove = useCallback((event: React.PointerEvent) => {
    if (!dragging.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setRatio(clampRatio((event.clientX - rect.left) / rect.width));
  }, []);

  const onPointerUp = useCallback(() => {
    if (!dragging.current) return;
    dragging.current = false;
    setRatio((current) => {
      writeStoredRatio(current);
      return current;
    });
  }, []);

  const onSeparatorKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      const current = ratio;
      const next =
        event.key === 'ArrowLeft'
          ? clampRatio(current - 0.05)
          : event.key === 'ArrowRight'
            ? clampRatio(current + 0.05)
            : event.key === 'Home'
              ? MIN_RATIO
              : event.key === 'End'
                ? MAX_RATIO
                : null;
      if (next === null) return;
      event.preventDefault();
      setRatio(next);
      writeStoredRatio(next);
    },
    [ratio]
  );

  const transcriptPanelProps = isDesktop
    ? { role: 'region' as const, 'aria-label': 'Transcript', tabIndex: -1 }
    : {};
  const summaryPanelProps = isDesktop
    ? { role: 'region' as const, 'aria-label': 'Summary', tabIndex: -1 }
    : {};

  const desktopCollapsed = !minutesOnly && isDesktop && isSummaryCollapsed;
  const renderedSummary =
    typeof summary === 'function'
      ? summary({ isCollapsed: desktopCollapsed, toggleCollapse: toggleSummaryCollapse })
      : summary;

  if (minutesOnly) return <section aria-label="历史纪要" className="flex min-h-0 min-w-0 flex-1">{renderedSummary}</section>;

  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => onTabChange(value as MeetingDetailsTab)}
      className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
    >
      <div className="glass-header shrink-0 px-3 py-2 md:hidden">
        <TabsList className="grid h-10 w-full grid-cols-2 rounded-xl bg-secondary/70 p-1">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                className="flex items-center justify-center gap-2 rounded-lg text-sm font-medium text-muted-foreground transition-all data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-sm"
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
      <div
        ref={containerRef}
        className="flex flex-1 min-h-0 min-w-0 flex-col md:flex-row"
        style={{ '--transcript-pane-width': `${ratio * 100}%` } as CSSProperties}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <TabsContent
          value="transcript"
          forceMount
          className={`mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden md:data-[state=inactive]:flex ${
            desktopCollapsed ? 'md:flex-1 md:w-auto' : 'md:w-[var(--transcript-pane-width)] md:flex-none'
          }`}
          {...transcriptPanelProps}
        >
          {transcript}
        </TabsContent>

        {!desktopCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-valuenow={Math.round(ratio * 100)}
            aria-valuemin={Math.round(MIN_RATIO * 100)}
            aria-valuemax={Math.round(MAX_RATIO * 100)}
            aria-valuetext={`Transcript panel ${Math.round(ratio * 100)} percent`}
            aria-label="调整转写与纪要区域宽度"
            tabIndex={0}
            className="group relative z-10 hidden w-2.5 flex-shrink-0 cursor-col-resize items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:flex"
            onPointerDown={onPointerDown}
            onKeyDown={onSeparatorKeyDown}
          >
            <div className="h-full w-px bg-border/80 transition-all duration-150 ease-out group-hover:w-1 group-hover:bg-primary/60 group-active:w-1 group-active:bg-primary" />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute h-10 w-1 rounded-full bg-border transition-colors group-hover:bg-primary"
            />
          </div>
        )}

        <TabsContent
          value="summary"
          forceMount
          className={`mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden ${
            desktopCollapsed ? 'md:hidden' : 'md:data-[state=inactive]:flex'
          }`}
          {...summaryPanelProps}
        >
          {renderedSummary}
        </TabsContent>

        {/* Collapsed Right Summary Rail (symmetric with left Sidebar collapsed rail) */}
        {desktopCollapsed && (
          <div className="hidden h-full shrink-0 border-l border-border/60 bg-card/45 px-1.5 py-3 md:flex md:flex-col md:items-center md:gap-3">
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleSummaryCollapse}
                    aria-expanded={false}
                    aria-label="展开右侧摘要栏"
                    className="focus-ring flex h-9 w-9 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
                  >
                    <PanelRightOpen className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="left">展开右侧摘要栏</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <button
              type="button"
              onClick={toggleSummaryCollapse}
              className="focus-ring group flex flex-col items-center gap-2 rounded-xl px-1.5 py-2.5 text-muted-foreground transition-colors hover:bg-accent/70 hover:text-primary"
              title="点击展开 AI 纪要栏"
            >
              <span className="relative flex h-7 w-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {isSummaryLoading && (
                  <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-primary animate-ping" />
                )}
                {!isSummaryLoading && hasSummary && (
                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-success" />
                )}
              </span>
              <span
                className="text-[11px] font-semibold tracking-widest"
                style={{ writingMode: 'vertical-rl' }}
              >
                {isSummaryLoading ? '整理中' : 'AI 纪要'}
              </span>
            </button>
          </div>
        )}
      </div>
    </Tabs>
  );
}
