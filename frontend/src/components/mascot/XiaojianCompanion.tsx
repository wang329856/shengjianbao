'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { invoke } from '@tauri-apps/api/core';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen,
  Cloud,
  Cpu,
  EyeOff,
  FileText,
  FolderInput,
  KeyRound,
  LayoutTemplate,
  Loader2,
  Mic,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { useConfig } from '@/contexts/ConfigContext';
import { useTranscriptionModeSwitch } from '@/hooks/useTranscriptionModeSwitch';
import type { DiagnosticEnvironment } from '@/lib/model-diagnostics';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BailianApiGuide } from '@/components/BailianApiGuide';
import { XIAOJIAN_GUIDE_SEEN_KEY, XiaojianGuideModal } from './XiaojianGuideModal';

const POS_STORAGE_KEY = 'shengjian.xiaojian.pos.v1';
const MINIMIZED_STORAGE_KEY = 'shengjian.xiaojian.minimized.v1';
const AVATAR_SIZE = 84;
const VIEWPORT_MARGIN = 16;
/** Generous 360-degree orbit radius so 5 buttons (72° apart => 122px chord) NEVER overlap. */
const ORBIT_RADIUS = 104;
const ORBIT_SAFE_EDGE = ORBIT_RADIUS + 46;

type CompanionMood = 'idle' | 'recording' | 'summarizing' | 'ready';

interface Point {
  x: number;
  y: number;
}

interface ChatMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  meetings?: Array<{ id: string; title: string; snippet?: string }>;
  showBailianGuide?: boolean;
}

const POKE_QUIPS = [
  '哎呀别戳我的葱花啦，要开会了吗？',
  '焦边酥脆，纪要条理！点我打开智能对话吧～',
  '小包记随时待命：查会议、问纪要、切模式一句话搞定！',
  '试试输入「/查会议 关键词」让我帮你翻笔记库～',
];

function clampPosition(pos: Point, margin = VIEWPORT_MARGIN): Point {
  if (typeof window === 'undefined') return pos;
  const maxX = Math.max(margin, window.innerWidth - AVATAR_SIZE - margin);
  const maxY = Math.max(margin, window.innerHeight - AVATAR_SIZE - margin);
  return {
    x: Math.min(maxX, Math.max(margin, pos.x)),
    y: Math.min(maxY, Math.max(margin, pos.y)),
  };
}

function defaultPosition(): Point {
  if (typeof window === 'undefined') return { x: 900, y: 520 };
  return clampPosition({
    x: window.innerWidth - AVATAR_SIZE - 26,
    y: window.innerHeight - AVATAR_SIZE - 108,
  });
}

function readStoredPosition(): Point {
  if (typeof window === 'undefined') return defaultPosition();
  try {
    const raw = window.localStorage.getItem(POS_STORAGE_KEY);
    if (!raw) return defaultPosition();
    const parsed = JSON.parse(raw) as Partial<Point>;
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
      return clampPosition({ x: parsed.x, y: parsed.y });
    }
  } catch {
    // Ignore storage read failure
  }
  return defaultPosition();
}

export function XiaojianCompanion() {
  const router = useRouter();
  const pathname = usePathname();

  const { isRecording } = useRecordingState();
  const { handleRecordingToggle, meetings, currentMeeting, setCurrentMeeting } = useSidebar();
  const activeMeetingId = useMemo(() => {
    if (!pathname?.includes('/meeting-details')) return null;
    if (typeof window !== 'undefined') {
      const fromUrl = new URLSearchParams(window.location.search).get('id');
      if (fromUrl) return fromUrl;
    }
    return currentMeeting?.id ?? null;
  }, [pathname, currentMeeting?.id]);
  const { openImportDialog } = useImportDialog();
  const { betaFeatures, modelConfig } = useConfig();
  const { activeMode, activeModelLabel, isSwitching, switchMode } = useTranscriptionModeSwitch();

  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState<Point>({ x: 900, y: 520 });
  const [minimized, setMinimized] = useState(false);
  const [orbitOpen, setOrbitOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [summaryMood, setSummaryMood] = useState<'idle' | 'summarizing' | 'ready'>('idle');
  const [reducedMotion, setReducedMotion] = useState(false);
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [pokeNonce, setPokeNonce] = useState(0);
  const [tilt, setTilt] = useState<{ rotate: number; x: number; y: number }>({
    rotate: 0,
    x: 0,
    y: 0,
  });

  // Interactive Codex-style chat state
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: '你好！我是小包记，你可以直接向我提问当前会议内容，或点下方指令快速检索笔记库、检查设备与切换模式。',
    },
  ]);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pokeCountRef = useRef(0);
  const lastTapTimeRef = useRef(0);
  const singleClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  isDraggingRef.current = isDragging;

  const showBubble = useCallback((text: string, durationMs = 4200) => {
    setBubbleText(text);
    if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = setTimeout(() => setBubbleText(null), durationMs);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, chatLoading, assistantOpen]);

  useEffect(() => {
    setMounted(true);
    setPos(readStoredPosition());
    try {
      setMinimized(window.localStorage.getItem(MINIMIZED_STORAGE_KEY) === 'true');
      const seen = window.localStorage.getItem(XIAOJIAN_GUIDE_SEEN_KEY);
      if (!seen) {
        showBubble('我叫小包记，点我展开环绕菜单，双击还可以戳我玩～', 6000);
      }
    } catch {
      // Ignore storage errors
    }

    const syncMotion = () => {
      const explicitReduced = document.documentElement.dataset.motion === 'reduced';
      setReducedMotion(explicitReduced);
    };
    syncMotion();
    const motionObserver = new MutationObserver(syncMotion);
    motionObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-motion'],
    });

    // Window-wide proximity cursor tracking so Xiaojian glances/leans toward nearby pointer movement
    let rafId = 0;
    const handleWindowPointerMove = (event: PointerEvent) => {
      if (isDraggingRef.current || rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const el = wrapperRef.current;
        if (!el || isDraggingRef.current) return;
        const rect = el.getBoundingClientRect();
        const cx = rect.left + AVATAR_SIZE / 2;
        const cy = rect.top + AVATAR_SIZE / 2;
        const dx = event.clientX - cx;
        const dy = event.clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > 260) {
          setTilt((prev) => (prev.x === 0 && prev.y === 0 && prev.rotate === 0 ? prev : { rotate: 0, x: 0, y: 0 }));
          return;
        }
        const nx = dx / 260;
        const ny = dy / 260;
        setTilt({
          rotate: Math.max(-12, Math.min(12, nx * 16)),
          x: Math.max(-6, Math.min(6, nx * 8)),
          y: Math.max(-5, Math.min(5, ny * 6)),
        });
      });
    };
    window.addEventListener('pointermove', handleWindowPointerMove, { passive: true });

    const handleResize = () => setPos((prev) => clampPosition(prev));
    window.addEventListener('resize', handleResize);

    const handleSummaryStatus = (event: Event) => {
      const custom = event as CustomEvent<{ state?: 'idle' | 'summarizing' | 'ready' }>;
      const next = custom.detail?.state ?? 'idle';
      setSummaryMood(next);
      if (next === 'summarizing') {
        showBubble('正在盖章整理会议纪要…', 5000);
      } else if (next === 'ready') {
        showBubble('纪要整理好啦！快看看吧。', 5000);
      }
    };
    window.addEventListener('xiaojian-summary-status', handleSummaryStatus);

    const handleOpenGuide = () => setGuideOpen(true);
    window.addEventListener('xiaojian-open-guide', handleOpenGuide);

    return () => {
      motionObserver.disconnect();
      window.removeEventListener('pointermove', handleWindowPointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('xiaojian-summary-status', handleSummaryStatus);
      window.removeEventListener('xiaojian-open-guide', handleOpenGuide);
      if (bubbleTimerRef.current) clearTimeout(bubbleTimerRef.current);
      if (singleClickTimerRef.current) clearTimeout(singleClickTimerRef.current);
    };
  }, [showBubble]);

  const prevRecordingRef = useRef(isRecording);
  useEffect(() => {
    if (isRecording && !prevRecordingRef.current) {
      showBubble('正在认真听，安心开会吧！', 4000);
      setOrbitOpen(false);
      setAssistantOpen(false);
    } else if (!isRecording && prevRecordingRef.current) {
      showBubble('录音已结束，小包记帮你归档好啦。', 4000);
    }
    prevRecordingRef.current = isRecording;
  }, [isRecording, showBubble]);

  useEffect(() => {
    if (!orbitOpen && !assistantOpen) return;
    const onDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOrbitOpen(false);
        setAssistantOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [orbitOpen, assistantOpen]);

  const mood: CompanionMood = isRecording
    ? 'recording'
    : summaryMood === 'summarizing'
      ? 'summarizing'
      : summaryMood === 'ready'
        ? 'ready'
        : 'idle';

  const avatarSrc = useMemo(() => {
    if (mood === 'recording') return '/mascot/companion/recording.png';
    if (mood === 'summarizing') return '/mascot/companion/summarizing.png';
    if (mood === 'ready') return '/mascot/companion/summary-ready.png';
    return reducedMotion ? '/mascot/companion/idle.png' : '/mascot/companion/idle-breathe.webp';
  }, [mood, reducedMotion]);

  const moodLabel =
    mood === 'recording'
      ? '侧耳录音中'
      : mood === 'summarizing'
        ? '盖章整理中'
        : mood === 'ready'
          ? '纪要已就绪'
          : '小包记在线';

  const persistMinimized = (next: boolean) => {
    setMinimized(next);
    setOrbitOpen(false);
    setAssistantOpen(false);
    try {
      window.localStorage.setItem(MINIMIZED_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage errors
    }
  };

  // Interactive chat command execution
  const pushMessage = (msg: Omit<ChatMessage, 'id'>) => {
    setMessages((prev) => [...prev, { ...msg, id: `${Date.now()}-${Math.random()}` }]);
  };

  const runChatQuery = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || chatLoading) return;
    setChatInput('');
    pushMessage({ role: 'user', text });

    // Local built-in slash commands for instant responsiveness
    if (text === '/检环境' || text.includes('检查环境') || text.includes('显卡状态')) {
      setChatLoading(true);
      try {
        const env = await invoke<DiagnosticEnvironment>('get_diagnostic_environment');
        pushMessage({
          role: 'assistant',
          text: `本机体检完成：\n• 版本：生煎包 v${env.appVersion}（${env.os}/${env.arch}，${env.cpuCores} 核）\n• CUDA 状态：${env.cudaProbeAvailable ? '✅ ' : 'ℹ️ '}${env.cudaProbeDetail}\n• 当前转写：${activeMode === 'online' ? '联网' : '本地'}（${activeModelLabel}）\n• 当前纪要：${modelConfig.provider} / ${modelConfig.model || '未选择'}`,
        });
      } catch (err) {
        pushMessage({ role: 'assistant', text: `读取环境信息失败：${String(err)}` });
      } finally {
        setChatLoading(false);
      }
      return;
    }

    if (text === '/切模式') {
      if (isRecording) {
        pushMessage({ role: 'assistant', text: '当前正在录音中，请先停止录音后再切换本地/联网模式哦。' });
        return;
      }
      const target = activeMode === 'local' ? 'online' : 'local';
      await switchMode(target, (mode, reason) => {
        pushMessage({ role: 'assistant', text: `${reason || '该模式尚未配置'}，已为你准备设置入口。` });
        router.push(`/settings?tab=transcription&mode=${mode}`);
      });
      pushMessage({
        role: 'assistant',
        text: `已尝试切换至「${target === 'online' ? '联网转写' : '本地转写'}」模式！`,
      });
      return;
    }

    if (text === '/百炼教程' || text.includes('百炼') && text.includes('获取')) {
      pushMessage({
        role: 'assistant',
        text: '点下方卡片可直接前往阿里云百炼控制台并查看 3 步小白教程：',
        showBailianGuide: true,
      });
      return;
    }

    if (text === '/管模板') {
      setAssistantOpen(false);
      router.push('/settings?tab=summary');
      showBubble('已带你到纪要模板管理啦，可以自由新建或导入导出模板！');
      return;
    }

    if (text.startsWith('/查会议') || text.startsWith('查会议')) {
      const keyword = text.replace(/^\/?查会议\s*/, '').trim();
      if (!keyword) {
        pushMessage({
          role: 'assistant',
          text: `笔记库目前共有 ${meetings.length} 篇会议。请告诉我关键词，例如输入：「/查会议 排期」或「/查会议 预算」。`,
        });
        return;
      }
      setChatLoading(true);
      try {
        const results = await invoke<Array<{ id: string; title: string; matchContext?: string }>>(
          'api_search_transcripts',
          { query: keyword }
        );
        const titleMatches = meetings.filter((m) =>
          m.title.toLowerCase().includes(keyword.toLowerCase())
        );
        const mergedMap = new Map<string, { id: string; title: string; snippet?: string }>();
        for (const r of results) {
          mergedMap.set(r.id, { id: r.id, title: r.title, snippet: r.matchContext });
        }
        for (const m of titleMatches) {
          if (!mergedMap.has(m.id)) mergedMap.set(m.id, { id: m.id, title: m.title });
        }
        const found = Array.from(mergedMap.values()).slice(0, 5);
        if (found.length === 0) {
          pushMessage({ role: 'assistant', text: `笔记库里暂时没找到包含「${keyword}」的会议记录。` });
        } else {
          pushMessage({
            role: 'assistant',
            text: `帮你在笔记库里找到了 ${found.length} 条相关会议，点击可直接跳转：`,
            meetings: found,
          });
        }
      } catch (err) {
        pushMessage({ role: 'assistant', text: `检索笔记库失败：${String(err)}` });
      } finally {
        setChatLoading(false);
      }
      return;
    }

    // General AI Q&A powered by the user's configured summary model / Local CLI Agent!
    setChatLoading(true);
    try {
      const reply = await invoke<string>('xiaojian_chat', {
        message: text,
        meetingId: activeMeetingId,
      });
      pushMessage({ role: 'assistant', text: reply });
    } catch (err) {
      pushMessage({
        role: 'assistant',
        text: `小包记暂时无法调用 AI 回复：${String(err)}\n你可以前往「设置 → 智能纪要」选择本地内置模型、本机 CLI Agent（Claude / Codex / agy）或云端 API。`,
      });
    } finally {
      setChatLoading(false);
    }
  };

  const triggerPoke = useCallback(() => {
    const nextIdx = pokeCountRef.current % POKE_QUIPS.length;
    pokeCountRef.current += 1;
    setPokeNonce((n) => n + 1);
    setOrbitOpen(false);
    showBubble(POKE_QUIPS[nextIdx], 4000);
  }, [showBubble]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
      if (singleClickTimerRef.current) {
        clearTimeout(singleClickTimerRef.current);
        singleClickTimerRef.current = null;
      }
      setIsDragging(true);
      setOrbitOpen(false);
      setAssistantOpen(false);
    }
    if (drag.moved) {
      setPos(clampPosition({ x: drag.originX + dx, y: drag.originY + dy }));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);

    if (drag.moved) {
      setPos((latest) => {
        const clamped = clampPosition(latest);
        try {
          window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(clamped));
        } catch {
          // Ignore
        }
        return clamped;
      });
      return;
    }

    // Distinguish crisp single-click (toggle orbit) vs double-click (playful poke!)
    const now = Date.now();
    if (now - lastTapTimeRef.current < 240) {
      lastTapTimeRef.current = 0;
      if (singleClickTimerRef.current) {
        clearTimeout(singleClickTimerRef.current);
        singleClickTimerRef.current = null;
      }
      triggerPoke();
      return;
    }

    lastTapTimeRef.current = now;
    if (singleClickTimerRef.current) clearTimeout(singleClickTimerRef.current);
    singleClickTimerRef.current = setTimeout(() => {
      singleClickTimerRef.current = null;
      setOrbitOpen((prev) => {
        const next = !prev;
        if (!next) setAssistantOpen(false);
        return next;
      });
    }, 230);
  };

  // Focused, non-redundant 5-button radial orbit (72° apart => ~122px spacing => ZERO overlap!)
  const orbitActions = useMemo(() => {
    const actions: Array<{
      id: string;
      label: string;
      icon: React.ReactNode;
      highlight?: 'recording' | 'primary';
      onClick: () => void;
    }> = [
      {
        id: 'assistant',
        label: '对话助手',
        icon: <Sparkles className="h-4 w-4" />,
        highlight: 'primary',
        onClick: () => {
          setOrbitOpen(false);
          setAssistantOpen((v) => !v);
        },
      },
      {
        id: 'record',
        label: isRecording ? '回到录音' : '快速开录',
        icon: isRecording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />,
        highlight: isRecording ? 'recording' : undefined,
        onClick: () => {
          setOrbitOpen(false);
          if (isRecording) router.push('/');
          else handleRecordingToggle();
        },
      },
      {
        id: 'mode',
        label: activeMode === 'local' ? '切联网' : '切本地',
        icon: activeMode === 'local' ? <Cloud className="h-4 w-4" /> : <Cpu className="h-4 w-4" />,
        onClick: () => {
          setOrbitOpen(false);
          if (isRecording) {
            toast.info('录音期间无法切换转写模式');
            return;
          }
          if (!isSwitching) {
            void switchMode(activeMode === 'local' ? 'online' : 'local', (mode, reason) => {
              toast.info(reason || '请先完成该模式配置');
              router.push(`/settings?tab=transcription&mode=${mode}`);
            });
          }
        },
      },
      {
        id: 'guide',
        label: '新手引导',
        icon: <BookOpen className="h-4 w-4" />,
        onClick: () => {
          setOrbitOpen(false);
          setGuideOpen(true);
        },
      },
      betaFeatures.importAndRetranscribe
        ? {
            id: 'import',
            label: '导入音频',
            icon: <FolderInput className="h-4 w-4" />,
            onClick: () => {
              setOrbitOpen(false);
              openImportDialog();
            },
          }
        : {
            id: 'settings',
            label: '设置',
            icon: <Settings className="h-4 w-4" />,
            onClick: () => {
              setOrbitOpen(false);
              router.push('/settings');
            },
          },
    ];
    return actions;
  }, [
    activeMode,
    betaFeatures.importAndRetranscribe,
    handleRecordingToggle,
    isRecording,
    isSwitching,
    openImportDialog,
    router,
    switchMode,
  ]);

  // Perfect full-circle 360° spacing (72° apart at 104px radius)
  const orbitPositions = useMemo(() => {
    const count = orbitActions.length;
    const step = (Math.PI * 2) / count;
    const startAngle = -Math.PI / 2; // Top center
    return orbitActions.map((_, idx) => {
      const angle = startAngle + step * idx;
      return {
        x: Math.round(Math.cos(angle) * ORBIT_RADIUS),
        y: Math.round(Math.sin(angle) * ORBIT_RADIUS),
      };
    });
  }, [orbitActions]);

  if (!mounted) return null;

  // When orbit ring is open near any screen edge, smoothly glide anchor inward so all 5 buttons fit cleanly!
  const effectivePos = orbitOpen ? clampPosition(pos, ORBIT_SAFE_EDGE) : pos;
  const isNearRight = typeof window !== 'undefined' && effectivePos.x > window.innerWidth / 2;
  const isNearBottom = typeof window !== 'undefined' && effectivePos.y > window.innerHeight / 2;

  return (
    <>
      {minimized ? (
        <button
          type="button"
          onClick={() => persistMinimized(false)}
          aria-label="唤出小包记悬浮助手"
          title="唤出小包记助手"
          className="focus-ring fixed bottom-5 right-4 z-40 flex items-center gap-1.5 rounded-full border border-border/80 bg-card/90 px-3 py-1.5 text-xs font-semibold text-foreground shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:border-primary/50"
        >
          <img
            src="/mascot/icons/xiaojian-64.png"
            alt="小包记"
            draggable={false}
            className="h-5 w-5 rounded-full"
          />
          <span>小包记</span>
        </button>
      ) : (
        <motion.div
          ref={wrapperRef}
          animate={{ left: effectivePos.x, top: effectivePos.y }}
          transition={
            isDragging
              ? { duration: 0 }
              : { type: 'spring', stiffness: 320, damping: 28 }
          }
          className="fixed z-40 select-none"
        >
          {/* Warm speech bubble */}
          <AnimatePresence>
            {bubbleText && !orbitOpen && !assistantOpen && !isDragging && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.96 }}
                transition={{ duration: 0.2 }}
                className={`pointer-events-none absolute -top-12 whitespace-nowrap rounded-2xl border border-primary/25 bg-card/95 px-3.5 py-1.5 text-xs font-medium text-foreground shadow-md backdrop-blur-md ${
                  isNearRight ? 'right-0' : 'left-0'
                }`}
              >
                {bubbleText}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Subtle circular halo guide when orbit is expanded */}
          <AnimatePresence>
            {orbitOpen && (
              <motion.div
                aria-hidden="true"
                initial={{ opacity: 0, scale: 0.4 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.5 }}
                transition={{ duration: 0.2 }}
                style={{
                  width: ORBIT_RADIUS * 2,
                  height: ORBIT_RADIUS * 2,
                  left: AVATAR_SIZE / 2 - ORBIT_RADIUS,
                  top: AVATAR_SIZE / 2 - ORBIT_RADIUS,
                }}
                className="pointer-events-none absolute rounded-full border border-dashed border-primary/30 bg-background/20 backdrop-blur-[1px]"
              />
            )}
          </AnimatePresence>

          {/* 360° Evenly-Spaced Radial Orbit Buttons (ZERO overlap!) */}
          <AnimatePresence>
            {orbitOpen &&
              orbitActions.map((action, idx) => {
                const offset = orbitPositions[idx] ?? { x: 0, y: 0 };
                return (
                  <motion.button
                    key={action.id}
                    type="button"
                    initial={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                    animate={{ opacity: 1, x: offset.x, y: offset.y, scale: 1 }}
                    exit={{ opacity: 0, x: 0, y: 0, scale: 0.4 }}
                    whileHover={{ scale: 1.08 }}
                    whileTap={{ scale: 0.94 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 25, delay: idx * 0.025 }}
                    onClick={action.onClick}
                    title={action.label}
                    aria-label={action.label}
                    style={{
                      left: AVATAR_SIZE / 2 - 22,
                      top: AVATAR_SIZE / 2 - 22,
                    }}
                    className={`focus-ring absolute flex h-11 w-11 items-center justify-center rounded-full border shadow-lg backdrop-blur-md transition-colors ${
                      action.highlight === 'recording'
                        ? 'border-destructive/50 bg-destructive text-destructive-foreground'
                        : action.highlight === 'primary'
                          ? 'border-primary/45 bg-primary text-primary-foreground'
                          : 'border-border/80 bg-card/95 text-foreground hover:border-primary/50 hover:bg-accent hover:text-primary'
                    }`}
                  >
                    {action.icon}
                    <span className="pointer-events-none absolute top-[46px] whitespace-nowrap rounded-md border border-border/60 bg-popover/95 px-1.5 py-0.5 text-[10px] font-medium text-popover-foreground shadow-sm">
                      {action.label}
                    </span>
                  </motion.button>
                );
              })}
          </AnimatePresence>

          {/* Codex-style Interactive AI Chat & Command Drawer */}
          <AnimatePresence>
            {assistantOpen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: 6 }}
                transition={{ duration: 0.18 }}
                className={`glass-panel absolute z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border/85 shadow-2xl ${
                  isNearRight ? 'right-0' : 'left-0'
                } ${isNearBottom ? 'bottom-[96px]' : 'top-[96px]'}`}
              >
                {/* Header */}
                <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-card/65 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <img
                      src={avatarSrc}
                      alt="小包记"
                      draggable={false}
                      className="h-9 w-9 rounded-xl bg-accent/55 object-contain p-0.5"
                    />
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-foreground">小包记智能伙伴</span>
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          {moodLabel}
                        </span>
                      </div>
                      <p className="text-[10px] text-muted-foreground">
                        {activeMeetingId
                          ? '已关联当前会议，可直接追问内容'
                          : `笔记库 ${meetings.length} 篇 · ${modelConfig.provider === 'local-agent' ? '本地 Agent 已接入' : modelConfig.model || '待选模型'}`}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => persistMinimized(true)}
                      aria-label="收起小包记"
                      title="最小化为右下角迷你标签"
                      className="focus-ring rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssistantOpen(false)}
                      aria-label="关闭对话面板"
                      className="focus-ring rounded-lg p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Interactive Chat Stream */}
                <div className="custom-scrollbar max-h-[280px] min-h-[160px] flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3 text-xs">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[88%] space-y-2 rounded-2xl px-3 py-2 leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-primary text-primary-foreground'
                            : 'border border-border/60 bg-card/85 text-foreground'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                        {msg.meetings && msg.meetings.length > 0 && (
                          <div className="space-y-1 pt-1">
                            {msg.meetings.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  setCurrentMeeting({ id: item.id, title: item.title });
                                  setAssistantOpen(false);
                                  router.push(`/meeting-details?id=${item.id}`);
                                }}
                                className="flex w-full items-start gap-2 rounded-xl border border-border/60 bg-secondary/45 px-2.5 py-1.5 text-left hover:border-primary/45 hover:bg-accent/60"
                              >
                                <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate font-semibold text-foreground">
                                    {item.title}
                                  </div>
                                  {item.snippet && (
                                    <div className="line-clamp-2 text-[10px] text-muted-foreground">
                                      {item.snippet}
                                    </div>
                                  )}
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                        {msg.showBailianGuide && (
                          <div className="pt-1">
                            <BailianApiGuide compact />
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  {chatLoading && (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      <span>小包记正在思考…</span>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                {/* Quick Slash Command Chips */}
                <div className="flex flex-wrap gap-1.5 border-t border-border/50 bg-secondary/25 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setChatInput('/查会议 ')}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/85 px-2 py-0.5 text-[10px] font-medium text-foreground hover:border-primary/50 hover:text-primary"
                  >
                    <Search className="h-2.5 w-2.5" />
                    /查会议
                  </button>
                  <button
                    type="button"
                    onClick={() => void runChatQuery('/检环境')}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/85 px-2 py-0.5 text-[10px] font-medium text-foreground hover:border-primary/50 hover:text-primary"
                  >
                    <Cpu className="h-2.5 w-2.5" />
                    /检环境
                  </button>
                  <button
                    type="button"
                    onClick={() => void runChatQuery('/百炼教程')}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/85 px-2 py-0.5 text-[10px] font-medium text-foreground hover:border-primary/50 hover:text-primary"
                  >
                    <KeyRound className="h-2.5 w-2.5" />
                    /百炼教程
                  </button>
                  <button
                    type="button"
                    onClick={() => void runChatQuery('/管模板')}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card/85 px-2 py-0.5 text-[10px] font-medium text-foreground hover:border-primary/50 hover:text-primary"
                  >
                    <LayoutTemplate className="h-2.5 w-2.5" />
                    /管模板
                  </button>
                </div>

                {/* Input bar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runChatQuery(chatInput);
                  }}
                  className="flex items-center gap-1.5 border-t border-border/60 bg-card/75 p-2.5"
                >
                  <Input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder={
                      activeMeetingId
                        ? '问当前会议内容，或输入 /查会议…'
                        : '问小包记任何问题，或输入 /查会议 关键词…'
                    }
                    className="h-8 flex-1 rounded-xl text-xs"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={chatLoading || !chatInput.trim()}
                    className="h-8 w-8 shrink-0 rounded-xl p-0"
                    aria-label="发送消息"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </Button>
                </form>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Alive, Dynamic Draggable Xiaojian Companion Avatar (separated CSS float + spring tilt + poke layers) */}
          <div
            className={
              reducedMotion || isDragging || orbitOpen
                ? ''
                : mood === 'recording'
                  ? 'xiaojian-wiggle'
                  : 'xiaojian-float'
            }
          >
            <motion.button
              type="button"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              aria-label={`小包记智能伙伴（${moodLabel}），点击展开环绕操作，双击互动，按住拖动`}
              aria-expanded={orbitOpen}
              title={`小包记（${moodLabel}）· 单击展开环绕球 / 双击戳一戳 / 按住拖动`}
              style={{ width: AVATAR_SIZE, height: AVATAR_SIZE }}
              animate={
                isDragging
                  ? { scale: 1.12, rotate: 0, x: 0, y: 0 }
                  : {
                      scale: orbitOpen ? 1.07 : 1,
                      x: tilt.x,
                      y: tilt.y,
                      rotate: tilt.rotate,
                    }
              }
              transition={{ type: 'spring', stiffness: 360, damping: 20 }}
              className={`focus-ring group relative flex items-end justify-center rounded-full ${
                isDragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              {/* Double-click sparkle burst */}
              <AnimatePresence>
                {pokeNonce > 0 && (
                  <motion.span
                    key={`sparkle-${pokeNonce}`}
                    aria-hidden="true"
                    initial={{ opacity: 1, y: 4, scale: 0.6 }}
                    animate={{ opacity: 0, y: -32, scale: 1.15 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.65, ease: 'easeOut' }}
                    className="pointer-events-none absolute -top-3 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary/90 px-2 py-0.5 text-[10px] font-bold text-primary-foreground shadow"
                  >
                    +1 ✨
                  </motion.span>
                )}
              </AnimatePresence>

              {/* Dynamic dual sonar ripple waves while recording */}
              {mood === 'recording' && !reducedMotion && (
                <>
                  <span
                    aria-hidden="true"
                    className="xiaojian-ripple pointer-events-none absolute inset-1 rounded-full border-2 border-destructive/75"
                  />
                  <span
                    aria-hidden="true"
                    className="xiaojian-ripple-delayed pointer-events-none absolute inset-1 rounded-full border-2 border-destructive/55"
                  />
                </>
              )}

              {/* Dynamic spinning halo + orbiting dot while summarizing */}
              {mood === 'summarizing' && !reducedMotion && (
                <span
                  aria-hidden="true"
                  className="xiaojian-spin-halo pointer-events-none absolute inset-0 rounded-full border-2 border-dashed border-primary/80"
                >
                  <span className="absolute -top-1 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary))]" />
                </span>
              )}

              {/* Base companion halo */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-1 rounded-full border-2 transition-all ${
                  mood === 'recording'
                    ? 'border-destructive/75 bg-destructive/12 shadow-[0_0_24px_rgba(239,68,68,0.34)]'
                    : mood === 'summarizing'
                      ? 'border-primary/75 bg-primary/12 shadow-[0_0_20px_hsl(var(--primary)/0.32)]'
                      : mood === 'ready'
                        ? 'border-success/75 bg-success/12 shadow-[0_0_22px_rgba(34,197,94,0.32)]'
                        : orbitOpen
                          ? 'border-primary/65 bg-card/90 shadow-xl'
                          : 'border-border/75 bg-card/85 shadow-lg backdrop-blur-sm group-hover:border-primary/55'
                }`}
              />

              {/* Dedicated squash-and-stretch jump container on double-click poke */}
              <motion.div
                key={`poke-body-${pokeNonce}`}
                initial={false}
                animate={
                  pokeNonce > 0
                    ? {
                        scaleX: [1, 1.22, 0.86, 1.08, 1],
                        scaleY: [1, 0.82, 1.18, 0.95, 1],
                        y: [0, 4, -14, 2, 0],
                        rotate: [0, -10, 10, -4, 0],
                      }
                    : { scaleX: 1, scaleY: 1, y: 0, rotate: 0 }
                }
                transition={{ duration: 0.52, ease: 'easeOut' }}
                className="pointer-events-none relative z-10 flex items-end justify-center"
              >
                <img
                  src={avatarSrc}
                  alt="小包记"
                  draggable={false}
                  className="h-[76px] w-[76px] object-contain drop-shadow-sm"
                />
              </motion.div>

              {/* Live mood indicator dot */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute right-1.5 top-1.5 z-20 h-3 w-3 rounded-full border-2 border-card ${
                  mood === 'recording'
                    ? 'bg-destructive'
                    : mood === 'summarizing'
                      ? 'bg-primary animate-pulse'
                      : mood === 'ready'
                        ? 'bg-success'
                        : 'bg-success/85'
                }`}
              />
            </motion.button>
          </div>
        </motion.div>
      )}

      <XiaojianGuideModal open={guideOpen} onOpenChange={setGuideOpen} />
    </>
  );
}
