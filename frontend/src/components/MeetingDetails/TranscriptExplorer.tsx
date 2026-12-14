'use client';

import { Search, X } from 'lucide-react';

interface TranscriptExplorerProps {
  query: string;
  speaker: string | null;
  speakers: { name: string; count: number }[];
  count: number;
  loaded: number;
  total: number;
  loading: boolean;
  error: string;
  onQueryChange(value: string): void;
  onSpeakerChange(value: string | null): void;
  onClose(): void;
  onRetry(): void;
}

export function TranscriptExplorer(props: TranscriptExplorerProps) {
  return (
    <section
      aria-label="查找转写"
      className="mx-3 mt-2.5 space-y-2 rounded-2xl border border-border/70 bg-secondary/45 p-3 backdrop-blur-md"
    >
      <div className="flex items-center gap-2 rounded-xl border border-input bg-card/85 px-2.5 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-ring/40">
        <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          autoFocus
          type="search"
          aria-label="搜索本场转写"
          placeholder="搜索本场转写…"
          value={props.query}
          onChange={(event) => props.onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') props.onClose();
          }}
          className="min-w-0 flex-1 bg-transparent py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none"
        />
        <button
          type="button"
          aria-label="关闭查找"
          onClick={props.onClose}
          className="focus-ring rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <select
          aria-label="按说话人筛选"
          value={props.speaker === null ? 'all' : `speaker:${props.speaker}`}
          onChange={(event) =>
            props.onSpeakerChange(
              event.target.value === 'all' ? null : event.target.value.slice(8)
            )
          }
          className="focus-ring max-w-full rounded-xl border border-input bg-card/85 px-2.5 py-1.5 text-xs font-medium text-foreground"
        >
          <option value="all">全部说话人</option>
          {props.speakers.map(({ name, count }) => (
            <option key={name} value={`speaker:${name}`}>
              {name || '未分配'} · {count} 段
            </option>
          ))}
        </select>

        <span role="status" className="font-medium">
          {props.loading
            ? `正在读取全文 ${props.loaded}${props.total ? ` / ${props.total}` : ''} 段…`
            : props.error
              ? '搜索尚未完成'
              : `${props.count} 段${props.query.trim() || props.speaker !== null ? '匹配' : '转写'}`}
        </span>
      </div>

      {props.error && (
        <div role="alert" className="text-xs font-medium text-destructive">
          无法读取完整转写。
          <button type="button" onClick={props.onRetry} className="ml-1 underline">
            重新读取
          </button>
        </div>
      )}

      {(props.query.trim() || props.speaker !== null) && (
        <p className="text-[11px] text-muted-foreground">
          查找期间暂停滚动跟随，关闭后恢复
        </p>
      )}
    </section>
  );
}
