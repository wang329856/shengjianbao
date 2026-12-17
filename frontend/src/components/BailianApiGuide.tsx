'use client';

import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BookOpen, ChevronDown, ChevronUp, ExternalLink, KeyRound, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const BAILIAN_CONSOLE_API_KEY_URL = 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key';

async function openBailianConsole() {
  try {
    await invoke('open_external_url', { url: BAILIAN_CONSOLE_API_KEY_URL });
  } catch {
    if (typeof window !== 'undefined') {
      window.open(BAILIAN_CONSOLE_API_KEY_URL, '_blank', 'noopener,noreferrer');
    }
  }
}

interface BailianApiGuideProps {
  compact?: boolean;
}

export function BailianApiGuide({ compact = false }: BailianApiGuideProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-xl border border-primary/25 bg-accent/45 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <KeyRound className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="font-medium text-foreground">
            还没有百炼 API Key？
          </span>
          {!compact && (
            <span className="text-muted-foreground">请在控制台确认可用额度和计费规则</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-7 gap-1 px-2.5 text-[11px]"
            onClick={() => void openBailianConsole()}
          >
            <ExternalLink className="h-3 w-3" />
            前往百炼获取 API Key
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 px-2.5 text-[11px]"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <BookOpen className="h-3 w-3" />
            小白教程
            {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </Button>
        </div>
      </div>

      {open && (
        <div className="mt-3 space-y-2.5 border-t border-border/55 pt-3 text-xs">
          <div className="flex items-start gap-2.5 rounded-lg bg-card/80 p-2.5 border border-border/50">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
              1
            </span>
            <div className="space-y-0.5">
              <p className="font-semibold text-foreground">登录阿里云百炼控制台</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                点击「前往百炼获取 API Key」，登录并按提示开通服务。请先确认模型权限和费用。
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg bg-card/80 p-2.5 border border-border/50">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
              2
            </span>
            <div className="space-y-0.5">
              <p className="font-semibold text-foreground">创建并复制 API Key</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                链接已指向生煎包默认接口对应的密钥管理页。点击「创建 API Key」，按提示创建并复制密钥。请勿把密钥发给他人。
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg bg-card/80 p-2.5 border border-border/50">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
              3
            </span>
            <div className="space-y-0.5">
              <p className="font-semibold text-foreground">粘贴、自检并启用</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                在「设置 → 语音转写 → 联网」选择百炼实时转写，粘贴密钥。核对地址并同意发送音频后，点击「测试连接」，通过再点「保存并启用」。
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-secondary/50 px-2.5 py-2 text-[11px] text-muted-foreground">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>
              若提示 401，请检查密钥是否复制完整、是否与接口属于同一服务区域。生煎包默认使用华北2（北京）。若提示 403，请检查模型权限及服务开通状态。
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
