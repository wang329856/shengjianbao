'use client';

import { useEffect, useState } from 'react';
import { ReleaseSettings } from './ReleaseUpdate';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { Check, Copy, Loader2, Mic, ShieldCheck, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { BrandMark } from './BrandMark';
import { Button } from './ui/button';
import { formatEnvironmentMarkdown, type DiagnosticEnvironment } from '@/lib/model-diagnostics';

export function About() {
  const [version, setVersion] = useState('0.15.0');
  const [copyingEnv, setCopyingEnv] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);

  useEffect(() => {
    getVersion().then(setVersion).catch(() => {});
  }, []);

  const handleCopyEnvironment = async () => {
    setCopyingEnv(true);
    try {
      const env = await invoke<DiagnosticEnvironment>('get_diagnostic_environment');
      const text = formatEnvironmentMarkdown(env);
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
      setCopiedEnv(true);
      toast.success('已复制本机环境诊断信息', {
        description: '含系统与硬件信息，分享前请检查剪贴板内容。',
      });
      setTimeout(() => setCopiedEnv(false), 2500);
    } catch (error) {
      toast.error('获取环境诊断信息失败', { description: String(error) });
    } finally {
      setCopyingEnv(false);
    }
  };

  return (
    <div className="space-y-5 p-2">
      <div className="text-center">
        <BrandMark className="mx-auto mb-3 h-16 w-16 shadow-md" />
        <h2 className="text-xl font-semibold tracking-widest text-foreground">生煎包</h2>
        <p className="mt-1 text-sm text-muted-foreground">小包记陪你，让每次交谈留下条理</p>
        <span className="mt-2 inline-flex items-center rounded-full bg-secondary px-3 py-0.5 text-xs font-medium text-secondary-foreground">
          开源分享版 · v{version}
        </span>
      </div>

      <ReleaseSettings/>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-border/60 bg-secondary/40 p-3 text-center">
          <Mic className="mx-auto mb-1.5 h-4 w-4 text-primary" aria-hidden="true" />
          <p className="text-xs font-medium text-foreground">双通道录音</p>
        </div>
        <div className="rounded-xl border border-border/60 bg-secondary/40 p-3 text-center">
          <ShieldCheck className="mx-auto mb-1.5 h-4 w-4 text-success" aria-hidden="true" />
          <p className="text-xs font-medium text-foreground">本地与联网自选</p>
        </div>
        <div className="rounded-xl border border-border/60 bg-secondary/40 p-3 text-center">
          <Sparkles className="mx-auto mb-1.5 h-4 w-4 text-primary" aria-hidden="true" />
          <p className="text-xs font-medium text-foreground">中文智能纪要</p>
        </div>
      </div>

      <p className="text-sm leading-relaxed text-muted-foreground">
        面向中文会议场景设计，支持本地离线与云端联网一键切换、多声纹模型说话人区分、按内容自动生成结构化中文纪要以及内置模型自检诊断。
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/65 bg-secondary/35 px-3.5 py-3">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-foreground">遇到问题？一键复制脱敏诊断</p>
          <p className="text-[11px] text-muted-foreground">
            仅包含应用版本、系统/CPU 及 GPU 加速探测状态，不含 API 密钥与会议内容。
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={copyingEnv}
          onClick={() => void handleCopyEnvironment()}
        >
          {copyingEnv ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : copiedEnv ? (
            <Check className="mr-1.5 h-3.5 w-3.5" />
          ) : (
            <Copy className="mr-1.5 h-3.5 w-3.5" />
          )}
          {copiedEnv ? '已复制环境信息' : '复制本机环境诊断'}
        </Button>
      </div>

      <div className="border-t border-border/60 pt-4 text-xs leading-relaxed text-muted-foreground">
        基于 Meetily、听记、Qwen3-ASR、Whisper、3D-Speaker 与 sherpa-onnx 等开源项目构建。版权与许可证见随附文件。
      </div>
    </div>
  );
}
