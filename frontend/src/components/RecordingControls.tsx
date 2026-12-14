'use client';

import { invoke } from '@tauri-apps/api/core';
import { appDataDir } from '@tauri-apps/api/path';
import { useCallback, useEffect, useState, useRef } from 'react';
import { Play, Pause, Square, Mic, AlertCircle, X } from 'lucide-react';
import { ProcessRequest, SummaryResponse } from '@/types/summary';
import { listen } from '@tauri-apps/api/event';
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { RecordingQuickSettings } from './RecordingQuickSettings';
import { TranscriptionModeToggle } from './TranscriptionModeToggle';
import type { TranscriptionMode } from '@/lib/transcription-profiles';
import { waitForRecordingEdit } from '@/lib/live-transcripts';
import { toast } from 'sonner';
import type { TranscriptionErrorPayload } from '@/services/transcriptService';

interface RecordingControlsProps {
  isRecording: boolean;
  barHeights: string[];
  onRecordingStop: (callApi?: boolean) => void;
  onRecordingStart: () => void;
  onTranscriptReceived: (summary: SummaryResponse) => void;
  onTranscriptionError?: (message: string) => void;
  onStopInitiated?: () => void; // Called immediately when stop button is clicked
  isRecordingDisabled: boolean;
  isParentProcessing: boolean;
  selectedDevices?: {
    micDevice: string | null;
    systemDevice: string | null;
  };
  meetingName?: string;
  onNeedsTranscriptionSetup?: (mode: TranscriptionMode, reason: string) => void;
}

export const RecordingControls: React.FC<RecordingControlsProps> = ({
  isRecording,
  barHeights,
  onRecordingStop,
  onRecordingStart,
  onTranscriptReceived,
  onTranscriptionError,
  onStopInitiated,
  isRecordingDisabled,
  isParentProcessing,
  selectedDevices,
  meetingName,
  onNeedsTranscriptionSetup,
}) => {
  // Use global recording state context for pause state (syncs with tray operations)
  const recordingState = useRecordingState();
  const isPaused = recordingState.isPaused;
  const isStartingRecording = recordingState.isStartingRecording;

  const [showPlayback, setShowPlayback] = useState(false);
  const [recordingPath, setRecordingPath] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isPausing, setIsPausing] = useState(false);
  const [isResuming, setIsResuming] = useState(false);
  const MIN_RECORDING_DURATION = 2000; // 2 seconds minimum recording time
  const [transcriptionErrors, setTranscriptionErrors] = useState(0);
  const [isValidatingModel, setIsValidatingModel] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [deviceError, setDeviceError] = useState<{ title: string, message: string } | null>(null);

  const currentTime = 0;
  const duration = 0;
  const isPlaying = false;
  const progress = 0;

  const formatTime = (time: number) => {
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    const checkTauri = async () => {
      try {
        const result = await invoke('is_recording');
        console.log('Tauri is initialized and ready, is_recording result:', result);
      } catch (error) {
        console.error('Tauri initialization error:', error);
        alert("录音初始化失败，请查看日志。");
      }
    };
    checkTauri();
  }, []);

  const handleStartRecording = useCallback(async () => {
    if (isStarting || isValidatingModel || isStartingRecording) return;
    console.log('Starting recording...');
    console.log('Selected devices:', selectedDevices);
    console.log('Current isRecording state:', isRecording);

    setShowPlayback(false);
    setTranscript(''); // Clear any previous transcript
    setSpeechDetected(false); // Reset speech detection on new recording

    try {
      // Call the validation callback which will:
      // 1. Check if model is ready
      // 2. Show appropriate toast/modal
      // 3. Call backend if valid
      // 4. Update UI state
      await onRecordingStart();
    } catch (error) {
      console.error('Failed to start recording:', error);
      console.error('Error details:', {
        message: error instanceof Error ? error.message : String(error),
        name: error instanceof Error ? error.name : 'Unknown',
        stack: error instanceof Error ? error.stack : undefined
      });

      // Parse error message to provide user-friendly feedback
      const errorMsg = error instanceof Error ? error.message : String(error);

      // Check for device-related errors
      if (errorMsg.includes('microphone') || errorMsg.includes('mic') || errorMsg.includes('input')) {
        setDeviceError({
          title: "麦克风不可用",
          message: "无法访问麦克风。请检查设备连接、麦克风权限及是否被其他应用占用。"
        });
      } else if (errorMsg.includes('system audio') || errorMsg.includes('speaker') || errorMsg.includes('output')) {
        setDeviceError({
          title: "系统声音不可用",
          message: "无法采集系统声音。请检查音频设备；macOS 还需虚拟音频设备与屏幕录制权限。"
        });
      } else if (errorMsg.includes('permission')) {
        setDeviceError({
          title: "需要授权",
          message: "请授予麦克风权限；macOS 采集系统声音还需屏幕录制权限。授权后请重启应用。"
        });
      } else {
        setDeviceError({
          title: "录音失败",
          message: "无法开始录音，请检查音频设备设置后重试。"
        });
      }
    }
  }, [onRecordingStart, isStarting, isValidatingModel, selectedDevices, meetingName, isRecording]);

  const stopRecordingAction = useCallback(async () => {
    console.log('Executing stop recording...');
    try {
      setIsProcessing(true);
      const dataDir = await appDataDir();
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const savePath = `${dataDir}/recording-${timestamp}.wav`;
      console.log('Saving recording to:', savePath);
      console.log('About to call stop_recording command');
      const result = await invoke('stop_recording', {
        args: {
          save_path: savePath
        }
      });
      console.log('stop_recording command completed successfully:', result);
      setRecordingPath(savePath);
      // setShowPlayback(true);
      setIsProcessing(false);
      // Track successful transcription
      
      onRecordingStop(true);
    } catch (error) {
      console.error('Failed to stop recording:', error);
      if (error instanceof Error) {
        console.error('Error details:', {
          message: error.message,
          name: error.name,
          stack: error.stack,
        });
        if (error.message.includes('No recording in progress')) {
          return;
        }
      } else if (typeof error === 'string' && error.includes('No recording in progress')) {
        return;
      } else if (error && typeof error === 'object' && 'toString' in error) {
        if (error.toString().includes('No recording in progress')) {
          return;
        }
      }
      setIsProcessing(false);
      onRecordingStop(false);
    } finally {
      setIsStopping(false);
    }
  }, [onRecordingStop]);

  const handleStopRecording = useCallback(async () => {
    console.log('handleStopRecording called - isRecording:', isRecording, 'isStarting:', isStarting, 'isStopping:', isStopping, 'isStartingRecording:', isStartingRecording);
    if (!isRecording || isStarting || isStopping || isStartingRecording) {
      console.log('Early return from handleStopRecording due to state check');
      return;
    }

    console.log('Stopping recording...');
    try { await waitForRecordingEdit(); } catch (error) {
      toast.error('有修改未保存，录音仍在继续。请重试保存，或再次点击停止以结束录音。', { description: String(error) });
      return;
    }

    // Notify parent immediately (for UI state updates)
    onStopInitiated?.();

    setIsStopping(true);

    // Immediately trigger the stop action
    await stopRecordingAction();
  }, [isRecording, isStarting, isStopping, isStartingRecording, stopRecordingAction, onStopInitiated]);

  const handlePauseRecording = useCallback(async () => {
    if (!isRecording || isPaused || isPausing) return;

    console.log('Pausing recording...');
    setIsPausing(true);

    try {
      await invoke('pause_recording');
      // isPaused state now managed by RecordingStateContext via events
      console.log('Recording paused successfully');
    } catch (error) {
      console.error('Failed to pause recording:', error);
      alert("暂停录音失败，请查看日志。");
    } finally {
      setIsPausing(false);
    }
  }, [isRecording, isPaused, isPausing]);

  const handleResumeRecording = useCallback(async () => {
    if (!isRecording || !isPaused || isResuming) return;

    console.log('Resuming recording...');
    setIsResuming(true);

    try {
      await invoke('resume_recording');
      // isPaused state now managed by RecordingStateContext via events
      console.log('Recording resumed successfully');
    } catch (error) {
      console.error('Failed to resume recording:', error);
      alert("继续录音失败，请查看日志。");
    } finally {
      setIsResuming(false);
    }
  }, [isRecording, isPaused, isResuming]);

  useEffect(() => {
    return () => {
      // Cleanup on unmount if needed
    };
  }, []);

  

useEffect(()=>{
        console.log("Setting up recording event listeners");
        let unsubscribes: (() => void)[] = [];
        const setupListeners = async ()=>{
            try {
                // Transcript error listener - handles both regular and actionable errors
                const transcriptErrorUnsubscribe = await listen("transcript-error", (event)=>{
                    console.log("transcript-error event received:", event);
                    console.error("Transcription error received:", event.payload);
                    const errorMessage = event.payload;
                    
                    console.log("Tracked transcription error:", errorMessage);
                    setTranscriptionErrors((prev)=>{
                        const newCount = prev + 1;
                        console.log("Transcription error count incremented:", newCount);
                        return newCount;
                    });
                    setIsProcessing(false);
                    console.log("Calling onRecordingStop(false) due to transcript error");
                    onRecordingStop(false);
                    if (onTranscriptionError) {
                        onTranscriptionError(String(errorMessage));
                    }
                });
                // Transcription error listener - handles structured error objects with actionable flag
                const transcriptionErrorUnsubscribe = await listen<TranscriptionErrorPayload>("transcription-error", (event)=>{
                    console.log("transcription-error event received:", event);
                    console.error("Transcription error received:", event.payload);
                    const errorMessage = event.payload.userMessage || event.payload.error;
                    
                    console.log("Tracked transcription error:", errorMessage);
                    setTranscriptionErrors((prev)=>{
                        const newCount = prev + 1;
                        console.log("Transcription error count incremented:", newCount);
                        return newCount;
                    });
                    setIsProcessing(false);
                    if (event.payload.phase === "active") {
                        console.log("Calling onRecordingStop(false) due to active transcription error");
                        onRecordingStop(false);
                    }
                // For actionable errors (like model loading failures), the main page will handle showing the model selector
                // For regular errors, they are handled by useModalState global listener which shows a toast
                });
                // Pause/Resume events are now handled by RecordingStateContext
                // No need for duplicate listeners here
                // Speech detected listener - for UX feedback when VAD detects speech
                const speechDetectedUnsubscribe = await listen("speech-detected", (event)=>{
                    console.log("speech-detected event received:", event);
                    setSpeechDetected(true);
                });
                unsubscribes = [
                    transcriptErrorUnsubscribe,
                    transcriptionErrorUnsubscribe,
                    speechDetectedUnsubscribe
                ];
                console.log("Recording event listeners set up successfully");
            } catch (error) {
                console.error("Failed to set up recording event listeners:", error);
            }
        };
        setupListeners();
        return ()=>{
            console.log("Cleaning up recording event listeners");
            unsubscribes.forEach((unsubscribe)=>{
                if (unsubscribe && typeof unsubscribe === "function") {
                    unsubscribe();
                }
            });
        };
    }, [
        onRecordingStop,
        onTranscriptionError
    ]);

  return (
    <TooltipProvider>
      <div className="flex flex-col items-center space-y-2">
        <div className="glass-dock flex flex-wrap items-center gap-3 rounded-full px-4 py-2.5 transition-all duration-200">
          {!isRecording && (
            <>
              <TranscriptionModeToggle
                size="sm"
                disabled={isStarting || isStopping || isProcessing || isValidatingModel || isStartingRecording}
                onNeedsSetup={onNeedsTranscriptionSetup}
              />
              <div className="hidden h-6 w-px bg-border/70 sm:block" aria-hidden="true" />
            </>
          )}
          <RecordingQuickSettings
            disabled={isStarting || isStopping || isProcessing || isValidatingModel || isStartingRecording}
          />
          <div className="hidden h-6 w-px bg-border/70 sm:block" aria-hidden="true" />
          {isProcessing && !isParentProcessing ? (
            <div className="flex items-center gap-2 px-2">
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
              <span className="text-sm font-medium text-muted-foreground">正在处理录音…</span>
            </div>
          ) : (
            <>
              {showPlayback ? (
                <>
                  <button
                    type="button"
                    onClick={handleStartRecording}
                    aria-label="重新开始录音"
                    className="focus-ring flex h-10 w-10 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow-md transition-all hover:bg-destructive/90 active:scale-95"
                  >
                    <Mic size={16} />
                  </button>

                  <div className="mx-1 h-6 w-px bg-border/70" />

                  <div className="mx-2 flex items-center space-x-2">
                    <div className="min-w-[40px] font-mono text-xs text-muted-foreground">
                      {formatTime(currentTime)}
                    </div>
                    <div className="relative h-1.5 w-24 rounded-full bg-secondary">
                      <div
                        className="absolute h-full rounded-full bg-primary"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <div className="min-w-[40px] font-mono text-xs text-muted-foreground">
                      {formatTime(duration)}
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label="播放录音"
                    className="flex h-10 w-10 cursor-not-allowed items-center justify-center rounded-full bg-secondary text-muted-foreground"
                    disabled
                  >
                    <Play size={16} />
                  </button>
                </>
              ) : (
                <div className="flex items-center gap-2.5">
                  {!isRecording ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label="开始录音"
                          onClick={() => {
                            void handleStartRecording();
                          }}
                          disabled={
                            isStarting ||
                            isProcessing ||
                            isRecordingDisabled ||
                            isValidatingModel ||
                            isStartingRecording
                          }
                          className={`focus-ring relative flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold text-destructive-foreground shadow-md transition-all active:scale-95 ${
                            isStarting || isProcessing || isValidatingModel || isStartingRecording
                              ? 'bg-muted text-muted-foreground cursor-not-allowed'
                              : 'bg-destructive hover:bg-destructive/90'
                          }`}
                        >
                          {isValidatingModel || isStartingRecording ? (
                            <div className="h-4 w-4 animate-spin rounded-full border-2 border-current/30 border-t-current" />
                          ) : (
                            <Mic size={18} />
                          )}
                          <span>开始录音</span>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>开始录音并实时转写</p>
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    <>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label={isPaused ? '继续录音' : '暂停录音'}
                            onClick={() => {
                              if (isPaused) {
                                void handleResumeRecording();
                              } else {
                                void handlePauseRecording();
                              }
                            }}
                            disabled={isPausing || isResuming || isStopping}
                            className={`focus-ring relative flex h-10 w-10 items-center justify-center rounded-full border transition-all active:scale-95 ${
                              isPausing || isResuming || isStopping
                                ? 'border-border bg-secondary text-muted-foreground'
                                : 'border-border/80 bg-card/85 text-foreground hover:border-primary/40 hover:bg-accent/60'
                            }`}
                          >
                            {isPaused ? <Play size={16} /> : <Pause size={16} />}
                            {(isPausing || isResuming) && (
                              <div className="glass-dock absolute -top-9 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-medium text-foreground">
                                {isPausing ? '正在暂停…' : '正在继续…'}
                              </div>
                            )}
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{isPaused ? '继续录音' : '暂停录音'}</p>
                        </TooltipContent>
                      </Tooltip>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-label="停止录音"
                            onClick={() => {
                              void handleStopRecording();
                            }}
                            disabled={isStopping || isPausing || isResuming || isStartingRecording}
                            className={`focus-ring relative flex h-10 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold text-destructive-foreground shadow-md transition-all active:scale-95 ${
                              isStopping || isPausing || isResuming || isStartingRecording
                                ? 'bg-muted text-muted-foreground'
                                : 'animate-recording-pulse bg-destructive hover:bg-destructive/90'
                            }`}
                          >
                            <Square size={14} fill="currentColor" />
                            <span>停止</span>
                            {isStopping && (
                              <div className="glass-dock absolute -top-9 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-medium text-foreground">
                                正在停止…
                              </div>
                            )}
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>停止录音并保存会议</p>
                        </TooltipContent>
                      </Tooltip>
                    </>
                  )}

                  {/* Organic Voice Level Visualizer */}
                  <div
                    aria-hidden="true"
                    className="flex h-7 items-center gap-1 rounded-full bg-secondary/60 px-2.5"
                  >
                    {barHeights.map((height, index) => (
                      <div
                        key={index}
                        className={`w-1 rounded-full transition-all duration-200 ${
                          isPaused
                            ? 'bg-warning'
                            : isRecording
                              ? 'bg-destructive'
                              : 'bg-muted-foreground/40'
                        }`}
                        style={{
                          height: isRecording && !isPaused ? height : '4px',
                          opacity: isPaused ? 0.65 : 1,
                        }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Show validation status only */}
        {isValidatingModel && (
          <div
            role="status"
            className="glass-surface rounded-full px-3 py-1 text-xs font-medium text-muted-foreground"
          >
            正在检查语音识别…
          </div>
        )}

        {/* Device error alert */}
        {deviceError && (
          <Alert variant="destructive" className="glass-panel mt-2 max-w-md border-destructive/40">
            <AlertCircle className="h-5 w-5 text-destructive" />
            <button
              type="button"
              onClick={() => setDeviceError(null)}
              className="focus-ring absolute right-3 top-3 rounded-md p-1 text-destructive/80 hover:bg-destructive/10 hover:text-destructive"
              aria-label="关闭提示"
            >
              <X className="h-4 w-4" />
            </button>
            <AlertTitle className="mb-1.5 font-semibold text-destructive">
              {deviceError.title}
            </AlertTitle>
            <AlertDescription className="text-foreground/85">
              {deviceError.message.split('\n').map((line, i) => (
                <div key={i} className={i > 0 ? 'ml-2' : ''}>
                  {line}
                </div>
              ))}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </TooltipProvider>
  );
};
