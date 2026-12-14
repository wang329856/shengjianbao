'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, CheckCircle2, Sparkles } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

export const XIAOJIAN_GUIDE_SEEN_KEY = 'shengjian.xiaojian.guideSeen.v1';

interface GuideStep {
  id: string;
  image: string;
  badge: string;
  title: string;
  speech: string;
  description: string;
  actionLabel?: string;
  actionRoute?: string;
}

const GUIDE_STEPS: GuideStep[] = [
  {
    id: 'welcome',
    image: '/mascot/guide/welcome.png',
    badge: '1 / 4 · 认识小包记',
    title: '你好，我是「生煎包」的小助手小包记',
    speech: '我叫小包记，陪你记下这场会。',
    description:
      '支持本地离线与云端百炼联网一键切换：敏感内部会议用离线保隐私，常规会议切百炼实时转写零负载。点我悬浮球随时可以展开环绕快捷操作，也可以把我拖到屏幕任何角落！',
    actionLabel: '去配置本地 / 联网转写',
    actionRoute: '/settings?tab=transcription',
  },
  {
    id: 'audio-check',
    image: '/mascot/guide/audio-check.png',
    badge: '2 / 4 · 双路拾音',
    title: '麦克风 + 电脑声音同步记录',
    speech: '说句话，再播放一段电脑声音，看看两路音量。',
    description:
      '线上腾讯会议、飞书、Zoom 还是线下讨论，生煎包都会同步采集麦克风和电脑扬声器声音。开录前可以先检查一次音频设备，避免漏录对方声音。',
    actionLabel: '前往检查录音设备',
    actionRoute: '/settings?tab=recording',
  },
  {
    id: 'speakers',
    image: '/mascot/guide/speakers.png',
    badge: '3 / 4 · 说话人区分',
    title: '自动识别不同发言者，点击即可改名',
    speech: '小包记把不同人的发言分开了。',
    description:
      '内置 3D-Speaker 声纹模型，可与本地或联网转写同步运行，实时标注「说话人 1 / 2…」。点击任意段落的说话人标签即可修改姓名，整场发言和后续纪要都会自动同步。',
    actionLabel: '管理说话人声纹模型',
    actionRoute: '/settings?tab=transcription',
  },
  {
    id: 'playback',
    image: '/mascot/guide/playback.png',
    badge: '4 / 4 · 回听与智能纪要',
    title: '点句回听原声，右侧纪要栏随心收放',
    speech: '点一句，就能听回这一段。',
    description:
      '在左侧「会议笔记库」里按日期时间快速找回任意会议。点击转写句即可从原声位置回听、直接修订文字或按 Alt+Enter 分段；右侧 AI 纪要栏也支持一键收起，专注阅读原文。',
  },
];

interface XiaojianGuideModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function XiaojianGuideModal({ open, onOpenChange }: XiaojianGuideModalProps) {
  const router = useRouter();
  const [stepIndex, setStepIndex] = useState(0);

  const step = GUIDE_STEPS[stepIndex] ?? GUIDE_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === GUIDE_STEPS.length - 1;

  const markSeenAndClose = () => {
    try {
      window.localStorage.setItem(XIAOJIAN_GUIDE_SEEN_KEY, '1');
    } catch {
      // Optional persistence
    }
    onOpenChange(false);
    setTimeout(() => setStepIndex(0), 200);
  };

  const handleAction = () => {
    if (step.actionRoute) {
      markSeenAndClose();
      router.push(step.actionRoute);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          markSeenAndClose();
        } else {
          onOpenChange(true);
        }
      }}
    >
      <DialogContent className="sm:max-w-[540px] overflow-hidden p-0">
        <div className="bg-gradient-to-b from-accent/65 via-accent/25 to-transparent px-6 pt-6 pb-4">
          <DialogHeader className="text-left">
            <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              {step.badge}
            </div>
            <DialogTitle className="mt-2 text-lg font-bold text-foreground">
              {step.title}
            </DialogTitle>
            <DialogDescription className="sr-only">
              生煎包与小包记新手引导步骤
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 flex flex-col items-center">
            <div className="relative flex h-48 w-48 items-end justify-center">
              <img
                src={step.image}
                alt={step.title}
                draggable={false}
                className="h-44 w-44 select-none object-contain drop-shadow-md transition-all duration-200"
              />
            </div>
            <div className="mt-1 rounded-full border border-primary/25 bg-card/90 px-4 py-1.5 text-xs font-semibold text-foreground shadow-sm">
              “{step.speech}”
            </div>
          </div>
        </div>

        <div className="space-y-4 px-6 pb-6 pt-2">
          <p className="text-sm leading-relaxed text-muted-foreground">{step.description}</p>

          {step.actionLabel && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleAction}
                className="rounded-full"
              >
                {step.actionLabel}
                <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </div>
          )}

          {/* Step progress dots + navigation */}
          <div className="flex items-center justify-between border-t border-border/60 pt-4">
            <div className="flex items-center gap-1.5" role="tablist" aria-label="引导步骤">
              {GUIDE_STEPS.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === stepIndex}
                  aria-label={`第 ${idx + 1} 步：${item.title}`}
                  onClick={() => setStepIndex(idx)}
                  className={`h-2 rounded-full transition-all ${
                    idx === stepIndex
                      ? 'w-6 bg-primary'
                      : 'w-2 bg-border hover:bg-primary/45'
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center gap-2">
              {!isFirst && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                >
                  <ArrowLeft className="mr-1 h-3.5 w-3.5" />
                  上一步
                </Button>
              )}
              {isLast ? (
                <Button type="button" size="sm" onClick={markSeenAndClose} className="rounded-full px-4">
                  <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                  开始使用生煎包
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setStepIndex((i) => Math.min(GUIDE_STEPS.length - 1, i + 1))}
                  className="rounded-full px-4"
                >
                  下一步
                  <ArrowRight className="ml-1 h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
