'use client';

import { motion } from 'framer-motion';
import { FileText, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface EmptyStateSummaryProps {
  children?: React.ReactNode;
  onGenerate: () => void;
  hasModel: boolean;
  isGenerating?: boolean;
  error?: string | null;
}

export function EmptyStateSummary({
  children,
  onGenerate,
  hasModel,
  isGenerating = false,
  error = null,
}: EmptyStateSummaryProps) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className="flex h-full flex-col items-center justify-center p-8 text-center"
    >
      <div className="bento-tile flex max-w-md flex-col items-center p-8">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-primary shadow-sm">
          <FileText className="h-7 w-7" aria-hidden="true" />
        </div>
        <h3 className="mb-2 text-lg font-semibold text-foreground">
          尚未生成纪要
        </h3>
        <p className="mb-6 text-sm leading-relaxed text-muted-foreground">
          根据本场会议转写提炼核心重点、待办事项与决议，支持自由编辑与复制导出。
        </p>

        {error && (
          <p
            role="alert"
            className="mb-4 w-full rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <div>
                <Button
                  size="lg"
                  onClick={onGenerate}
                  disabled={!hasModel || isGenerating}
                  className="gap-2 rounded-full px-6"
                >
                  <Sparkles className="h-4 w-4" />
                  {isGenerating ? '正在生成…' : error ? '重新生成纪要' : '生成纪要'}
                </Button>
              </div>
            </TooltipTrigger>
            {!hasModel && (
              <TooltipContent>
                <p>请先在设置中选择模型</p>
              </TooltipContent>
            )}
          </Tooltip>
        </TooltipProvider>
        {children}

        {!hasModel && (
          <p className="mt-3 text-xs font-medium text-warning">
            请先在设置中选择模型
          </p>
        )}
      </div>
    </motion.div>
  );
}
