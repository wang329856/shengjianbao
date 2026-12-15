import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useRefinement } from './Refinement';
import { RefreshCw, Globe, Loader2, AlertCircle, CheckCircle2, X, Cpu } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { useConfig } from '@/contexts/ConfigContext';
import { LANGUAGES } from '@/constants/languages';
import { useTranscriptionModels, ModelOption } from '@/hooks/useTranscriptionModels';

interface RetranscribeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meetingId: string;
  meetingFolderPath: string | null;
  onComplete?: () => void;
}

interface RetranscriptionProgress {
  meeting_id: string;
  stage: string;
  progress_percentage: number;
  message: string;
}

interface RetranscriptionResult {
  meeting_id: string;
  segments_count: number;
  duration_seconds: number;
  language: string | null;
}

interface RetranscriptionError {
  meeting_id: string;
  error: string;
}

export function RetranscribeDialog({
  open,
  onOpenChange,
  meetingId,
  meetingFolderPath,
  onComplete,
}: RetranscribeDialogProps) {
  const { selectedLanguage, transcriptModelConfig } = useConfig();
  const [isProcessing, setIsProcessing] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const refinement = useRefinement(open);
  const requested = useRef<typeof refinement.options>();
  const [snapshot, setSnapshot] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    setConfirm(false);
    setSnapshot(false);
    if (open) invoke<boolean>('optimization_snapshot', { meetingId, restore: false }).then(setSnapshot).catch(console.warn);
  }, [open, meetingId]);
  const [progress, setProgress] = useState<RetranscriptionProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedLang, setSelectedLang] = useState(selectedLanguage || 'auto');

  // Use centralized model fetching hook
  const {
    availableModels,
    selectedModelKey,
    setSelectedModelKey,
    loadingModels,
    fetchModels,
    resetSelection,
  } = useTranscriptionModels(transcriptModelConfig, 'retranscription');

  // Stable refs for callbacks to avoid listener re-registration
  const onCompleteRef = useRef(onComplete);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);
  useEffect(() => { onOpenChangeRef.current = onOpenChange; }, [onOpenChange]);

  // Track previous open state to only reset on closed→open transition
  const prevOpenRef = useRef(false);

  // Helper to get selected model details (memoized)
  const selectedModelDetails = useMemo((): ModelOption | undefined => {
    if (!selectedModelKey) return undefined;
    const colonIndex = selectedModelKey.indexOf(':');
    if (colonIndex === -1) return undefined;
    const provider = selectedModelKey.slice(0, colonIndex);
    const name = selectedModelKey.slice(colonIndex + 1);
    return availableModels.find(m => m.provider === provider && m.name === name);
  }, [selectedModelKey, availableModels]);
  const isParakeetModel = selectedModelDetails?.provider === 'parakeet';

  useEffect(() => {
    if (isParakeetModel && selectedLang !== 'auto') {
      setSelectedLang('auto');
    }
  }, [isParakeetModel, selectedLang]);

  // Reset state only when dialog transitions from closed to open
  // This prevents re-initialization when config changes while dialog is already open
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;

    if (open && !wasOpen) {
      resetSelection();
      setIsProcessing(false);
      setIsCancelling(false);
      setProgress(null);
      setError(null);
      setSelectedLang(selectedLanguage || 'auto');

      // Fetch available models using centralized hook
      fetchModels();
    }
  }, [open, selectedLanguage, transcriptModelConfig, fetchModels]);

  // Listen for retranscription events
  

useEffect(()=>{
        if (!open) return;
        const unlisteners: UnlistenFn[] = [];
        const cleanedUpRef = {
            current: false
        };
        const setupListeners = async ()=>{
            // Progress events
            const unlistenProgress = await listen<RetranscriptionProgress>("retranscription-progress", (event)=>{
                if (event.payload.meeting_id === meetingId) {
                    setProgress(event.payload);
                }
            });
            if (cleanedUpRef.current) {
                unlistenProgress();
                return;
            }
            unlisteners.push(unlistenProgress);
            // Completion event
            const unlistenComplete = await listen<RetranscriptionResult>("retranscription-complete", async (event)=>{
                if (event.payload.meeting_id === meetingId) {
                    var _onCompleteRef_current;
                    
                    try {
                        if (requested.current) await invoke("diarize_meeting", {
                            meetingId, options: requested.current
                        });
                    } catch (error) {
                        toast.warning("重新转写已完成，说话人识别未完成", {
                            description: String(error)
                        });
                    }
                    setIsProcessing(false);
                    setIsCancelling(false);
                    toast.success("重新转写完成，已生成 ".concat(String(event.payload.segments_count), " 段转写。"));
                    (_onCompleteRef_current = onCompleteRef.current) === null || _onCompleteRef_current === void 0 ? void 0 : _onCompleteRef_current.call(onCompleteRef);
                    onOpenChangeRef.current(false);
                }
            });
            if (cleanedUpRef.current) {
                unlistenComplete();
                unlisteners.forEach((u)=>u());
                return;
            }
            unlisteners.push(unlistenComplete);
            // Error event
            const unlistenError = await listen<RetranscriptionError>("retranscription-error", async (event)=>{
                if (event.payload.meeting_id === meetingId) {
                    
                    setIsProcessing(false);
                    setIsCancelling(false);
                    setError(event.payload.error);
                }
            });
            if (cleanedUpRef.current) {
                unlistenError();
                unlisteners.forEach((u)=>u());
                return;
            }
            unlisteners.push(unlistenError);
        };
        setupListeners();
        return ()=>{
            cleanedUpRef.current = true;
            unlisteners.forEach((unlisten)=>unlisten());
        };
    }, [
        open,
        meetingId
    ]);

  const handleStartRetranscription = async () => {
    if (loadingModels || !selectedModelDetails) { setError('请选择可用的转写模型'); return; }
    if (!meetingFolderPath) {
      setError("无会议录音目录");
      return;
    }

    requested.current = refinement.enabled ? refinement.options : undefined;
    setIsCancelling(false);
    setIsProcessing(true);
    setError(null);
    setProgress(null);

    try {
      const languageToSend = isParakeetModel ? null : selectedLang === 'auto' ? null : selectedLang;
      

      await invoke('start_retranscription_command', {
        meetingId,
        meetingFolderPath,
        language: languageToSend,
        model: selectedModelDetails?.name || null,
        provider: selectedModelDetails?.provider || null,
      });
    } catch (err: any) {
      setIsProcessing(false);
      const errorMsg = typeof err === 'string' ? err : (err?.message || String(err));
      setError(errorMsg);

      
    }
  };

  const handleCancel = async () => {
    if (isProcessing) {
      try {
        setIsCancelling(true);
        await invoke('cancel_retranscription_command');
        return;
      } catch (err) {
        setIsCancelling(false);
        toast.error('取消失败', { description: String(err) });
        return;
      }
    }
    onOpenChange(false);
  };

  // Prevent closing during processing
  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen && isProcessing) {
      return;
    }
    onOpenChange(newOpen);
  };

  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    if (isProcessing) {
      event.preventDefault();
    }
  };

  const handleInteractOutside = (event: Event) => {
    if (isProcessing) {
      event.preventDefault();
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="w-[calc(100vw-1.5rem)] max-w-[44rem] grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-1.5rem)] overflow-y-auto p-4 sm:p-6 [overflow-wrap:anywhere] [&>*]:min-w-0"
        onEscapeKeyDown={handleEscapeKeyDown}
        onInteractOutside={handleInteractOutside}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isProcessing ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
                正在重新转写…
              </>
            ) : error ? (
              <>
                <AlertCircle className="h-5 w-5 text-red-600" />
                重新转写失败
              </>
            ) : (
              <>
                <RefreshCw className="h-5 w-5 text-blue-600" />
                重新转写会议
              </>
            )}
          </DialogTitle>
          <DialogDescription>
            {isProcessing
              ? isCancelling ? '正在取消，等待转写任务结束…' : progress?.message || "正在处理音频…"
              : error
                ? "重新转写过程中发生错误"
                : "使用不同语言或模型重新处理录音"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {!isProcessing && !error && <>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={refinement.enabled} onChange={event => refinement.enable(event.target.checked)}/>转写后同时精校说话人</label>
            {refinement.enabled && refinement.fields}
            <p className="text-xs text-muted-foreground">将替换原文并保留纪要。仅可撤销最近一次优化。{snapshot && <button className="text-primary underline" onClick={async () => {
              if (!confirm) return setConfirm(true);
              setIsProcessing(true);
              try {
                if (!await invoke('optimization_snapshot', { meetingId, restore: true })) throw Error('未找到快照');
                onComplete?.(); onOpenChange(false);
              } catch (failure) { toast.error(String(failure)); } finally { setIsProcessing(false); }
            }}>{confirm ? '将覆盖之后的校对，再点一次确认恢复' : '撤销上次优化'}</button>}</p>
          </>}
          {!isProcessing && !error && (
            !isParakeetModel ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm font-medium">语言</span>
                </div>
                <Select value={selectedLang} onValueChange={setSelectedLang}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="选择语言" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    {LANGUAGES.map((lang) => (
                      <SelectItem key={lang.code} value={lang.code}>
                        {lang.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  选择具体语言可提高准确率，也可使用自动检测
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm font-medium">语言</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Parakeet 使用自动语言检测，无法手动选择语言。
                </p>
              </div>
            )
          )}

          {!isProcessing && !error && availableModels.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-medium">模型</span>
              </div>
              <Select value={selectedModelKey} onValueChange={setSelectedModelKey} disabled={loadingModels}>
                <SelectTrigger aria-label="转写模型" className="h-auto min-h-9 min-w-0 gap-2 whitespace-normal text-left [&>span]:line-clamp-none [&>span]:min-w-0 [&>svg]:shrink-0">
                  <SelectValue placeholder={loadingModels ? "正在加载模型…" : "选择模型"} />
                </SelectTrigger>
                <SelectContent collisionPadding={12} className="w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-1.5rem)] min-w-0 [overflow-wrap:anywhere] [&_[data-radix-select-viewport]]:min-w-0">
                  {availableModels.map((model) => (
                    <SelectItem className="whitespace-normal [&>span]:min-w-0" key={`${model.provider}:${model.name}`} value={`${model.provider}:${model.name}`}>
                      {model.displayName}{model.size_mb > 0 ? ` (${Math.round(model.size_mb)} MB)` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {selectedModelDetails?.provider === 'bailian-filetrans' ? '完整会议录音将上传至百炼云端。' : '选择转写模型'}
              </p>
            </div>
          )}

          {!isProcessing && !error && (loadingModels || availableModels.length === 0) && <p role="status" className="text-sm text-muted-foreground">{loadingModels ? '正在加载模型…' : '暂无可用模型，请先下载本机模型或配置百炼会后转写。'}</p>}
          {isProcessing && progress && (
            <div className="space-y-2">
              <div className="relative">
                <div className="w-full bg-gray-200 rounded-full h-3">
                  <div
                    className="bg-blue-600 h-3 rounded-full transition-all duration-300 ease-out"
                    style={{ width: `${Math.min(progress.progress_percentage, 100)}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-gray-600 mt-1">
                  <span>{progress.stage}</span>
                  <span>{Math.round(progress.progress_percentage)}%</span>
                </div>
              </div>
              <p className="text-sm text-muted-foreground text-center">
                {progress.message}
              </p>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3">
              <p className="text-sm text-red-800">{error}</p>
            </div>
          )}
        </div>

        <DialogFooter>
          {!isProcessing && !error && (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button
                onClick={handleStartRetranscription}
                className="bg-blue-600 hover:bg-blue-700"
                disabled={!meetingFolderPath || loadingModels || !selectedModelDetails || (refinement.enabled && !refinement.valid)}
              >
                <RefreshCw className="h-4 w-4 mr-2" />
                开始重新转写
              </Button>
            </>
          )}
          {isProcessing && (
            <Button variant="outline" onClick={handleCancel} disabled={isCancelling}>
              <X className="h-4 w-4 mr-2" />
              取消
            </Button>
          )}
          {error && (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                关闭
              </Button>
              <Button
                onClick={() => {
                  setError(null);
                  setProgress(null);
                }}
                variant="outline"
              >
                重试
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
