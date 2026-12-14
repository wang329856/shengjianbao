'use client';

import { useState } from 'react';
import { Check, CheckCircle2, Copy, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatDiagnosticMarkdown, sanitizeDiagnosticText, type ModelTestReport } from '@/lib/model-diagnostics';

interface ModelTestPanelProps {
  report: ModelTestReport;
  onDismiss?: () => void;
  compact?: boolean;
}

export function ModelTestPanel({ report, onDismiss, compact = false }: ModelTestPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const text = formatDiagnosticMarkdown(report);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      toast.success('已复制脱敏诊断报告', {
        description: '已省略模型名称和详细响应。分享前请检查剪贴板内容。',
      });
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error('复制失败，请手动选中文本复制');
    }
  };

  return (
    <div
      role="status"
      onClick={(e) => e.stopPropagation()}
      className={`mt-3 rounded-xl border text-xs ${
        compact ? 'p-3' : 'p-3.5'
      } ${
        report.ok
          ? 'border-success/35 bg-success/10 text-foreground'
          : 'border-destructive/35 bg-destructive/10 text-foreground'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          {report.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold text-foreground">{sanitizeDiagnosticText(report.summary)}</span>
              <span className="rounded-full bg-card/80 px-2 py-0.5 text-[10px] font-medium text-muted-foreground border border-border/60">
                {report.backend} · {report.elapsedMs} ms
              </span>
            </div>
            {report.detail && (
              <p className="break-words leading-relaxed text-muted-foreground">{sanitizeDiagnosticText(report.detail)}</p>
            )}
            {!report.ok && report.suggestion && (
              <p className="leading-relaxed font-medium text-foreground">
                排查建议：{sanitizeDiagnosticText(report.suggestion)}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={report.ok ? 'outline' : 'default'}
            className="h-7 gap-1 px-2.5 text-[11px]"
            onClick={(e) => void handleCopy(e)}
          >
            {copied ? (
              <>
                <Check className="h-3 w-3" />
                已复制
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                复制反馈诊断
              </>
            )}
          </Button>
          {onDismiss && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismiss();
              }}
              className="rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
              aria-label="收起测试结果"
            >
              收起
            </button>
          )}
        </div>
      </div>

      {!report.ok && (
        <p className="mt-2 border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
          反馈时请使用「复制反馈诊断」，检查后再分享。请勿提交原始日志或包含个人信息的截图。
        </p>
      )}
    </div>
  );
}
