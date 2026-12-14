'use client';

import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BookOpen, ChevronDown, ChevronUp, ExternalLink, KeyRound, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const BAILIAN_CONSOLE_API_KEY_URL = 'https://bailian.console.aliyun.com/?apiKey=1#/api-key';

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
            <span className="text-muted-foreground">新用户一般有免费额度，1 分钟即可开通</span>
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
                点击上方「前往百炼获取 API Key」，用支付宝 / 淘宝 / 阿里云扫码登录；首次进入按页面提示勾选开通百炼服务即可领取新手免费额度。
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
                在左侧菜单进入「API-KEY 管理」→ 点击「创建我的 API-KEY」，复制生成的 <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[10px]">sk-...</code> 密钥字符串。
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
                将密钥粘贴回上方输入框，勾选「允许发送音频」，先点「测试连接」看到绿色通过提示，再点「保存并启用」即可开始实时转写。
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-secondary/50 px-2.5 py-2 text-[11px] text-muted-foreground">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>
              提示：若测试报 HTTP 401/403，通常是密钥复制不完整或百炼账号尚未激活对应模型；同一把百炼 Key 可同时用于「百炼实时转写」和「百炼会后长录音精转」。
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
