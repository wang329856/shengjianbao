'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  Eye,
  EyeOff,
  FlaskConical,
  Globe,
  Loader2,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Switch } from './ui/switch';
import { ModelManager } from './WhisperModelManager';
import { QwenModelManager } from './QwenModelManager';
import {
  DEFAULT_MEETING_API_CONFIG,
  MeetingApiConfig,
  TRANSCRIPTION_PRESETS,
  supportsIncrementalOutput,
} from '@/lib/meeting-api';
import { BailianFiletransSettings } from './BailianFiletransSettings';
import { BailianApiGuide } from './BailianApiGuide';
import { ApiModelField } from './ApiModelField';
import { ModelRecommendationBadges } from './ModelRecommendationBadges';
import { ModelTestPanel } from './ModelTestPanel';
import { SpeakerModelManager } from './SpeakerModelManager';
import { useModelDiscovery } from '@/hooks/useModelDiscovery';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useOptionalConfig } from '@/contexts/ConfigContext';
import type { ModelTestReport } from '@/lib/model-diagnostics';
import {
  ONLINE_PRESET_RECOMMENDATIONS,
  formatActiveTranscriptionLabel,
  type OnlinePresetKey,
} from '@/lib/model-recommendations';
import {
  buildOnlinePresetConfig,
  getActiveTranscriptionMode,
  getDefaultOnlineConfig,
  isOnlineConfigReady,
  loadStoredOnlineDraft,
  readSavedLocalProfile,
  resolveOnlinePreset,
  saveStoredOnlineDraft,
  type TranscriptionMode,
} from '@/lib/transcription-profiles';

export interface TranscriptModelProps {
  provider:
    | 'localWhisper'
    | 'parakeet'
    | 'qwen'
    | 'meeting-api'
    | 'deepgram'
    | 'elevenLabs'
    | 'groq'
    | 'openai';
  model: string;
  apiKey?: string | null;
}

export interface TranscriptSettingsProps {
  transcriptModelConfig: TranscriptModelProps;
  setTranscriptModelConfig: (config: TranscriptModelProps) => void;
  onModelSelect?: () => void;
  initialMode?: TranscriptionMode;
}

type LocalEngineView = 'qwen' | 'localWhisper';

const QUICK_LANGUAGES = [
  { code: 'zh', label: '简体中文（中文会议推荐）' },
  { code: 'auto', label: '自动识别（保留原语言）' },
  { code: 'en', label: '英语' },
  { code: 'ja', label: '日语' },
  { code: 'ko', label: '韩语' },
  { code: 'auto-translate', label: '自动识别并译成英语' },
];

export function TranscriptSettings({
  transcriptModelConfig,
  setTranscriptModelConfig,
  onModelSelect,
  initialMode,
}: TranscriptSettingsProps) {
  const { isRecording } = useRecordingState();
  const optionalConfig = useOptionalConfig();

  const [storedApi, setStoredApi] = useState<MeetingApiConfig>(DEFAULT_MEETING_API_CONFIG);
  const [onlineDraft, setOnlineDraft] = useState<MeetingApiConfig>(() => getDefaultOnlineConfig());
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testingOnline, setTestingOnline] = useState(false);
  const [onlineTestReport, setOnlineTestReport] = useState<ModelTestReport | null>(null);
  const saving = useRef(false);

  const activeMode = getActiveTranscriptionMode(
    transcriptModelConfig,
    loaded ? storedApi : null
  );
  const [viewingMode, setViewingMode] = useState<TranscriptionMode>(initialMode ?? activeMode);
  const hasExplicitTabRef = useRef(!!initialMode);

  const deriveLocalEngine = (): LocalEngineView => {
    if (transcriptModelConfig.provider === 'localWhisper') return 'localWhisper';
    if (transcriptModelConfig.provider === 'qwen') return 'qwen';
    const savedLocal = readSavedLocalProfile();
    if (savedLocal?.provider === 'localWhisper') return 'localWhisper';
    return 'qwen';
  };

  const [localEngine, setLocalEngine] = useState<LocalEngineView>(deriveLocalEngine);

  // Shared preferences across both local & online modes
  const [qwenOutputMode, setQwenOutputMode] = useState<'segmented' | 'streaming'>('segmented');
  const [liveDiarize, setLiveDiarize] = useState(true);
  const [autoDiarize, setAutoDiarize] = useState(false);
  const [speakerModel, setSpeakerModel] = useState(
    DEFAULT_MEETING_API_CONFIG.speakerModel || 'campplus-zh'
  );
  const [numSpeakers, setNumSpeakers] = useState<number | null>(null);

  useEffect(() => {
    if (initialMode) {
      setViewingMode(initialMode);
      hasExplicitTabRef.current = true;
    }
  }, [initialMode]);

  const load = async () => {
    setLoadError('');
    try {
      const value = await invoke<MeetingApiConfig>('get_meeting_api_config');
      const savedOnline = await loadStoredOnlineDraft();

      setStoredApi(value);
      setQwenOutputMode(value.qwenOutputMode ?? 'segmented');
      setLiveDiarize(value.liveDiarize ?? true);
      setAutoDiarize(value.autoDiarize ?? false);
      setSpeakerModel(value.speakerModel || 'campplus-zh');
      setNumSpeakers(value.numSpeakers ?? null);

      if (value.mode === 'online') {
        setOnlineDraft(value);
      } else {
        setOnlineDraft(
          savedOnline ??
            getDefaultOnlineConfig({
              autoDiarize: value.autoDiarize,
              liveDiarize: value.liveDiarize ?? true,
              speakerModel: value.speakerModel || 'campplus-zh',
              diarizationEndpoint: value.diarizationEndpoint,
              numSpeakers: value.numSpeakers,
              qwenOutputMode: value.qwenOutputMode,
              filetrans: value.filetrans,
            })
        );
      }

      if (!hasExplicitTabRef.current) {
        setViewingMode(getActiveTranscriptionMode(transcriptModelConfig, value));
      }
      setLoaded(true);
    } catch (error) {
      setLoadError(`读取设置失败：${String(error)}`);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const onlineDiscovery = useModelDiscovery(
    JSON.stringify(['online', onlineDraft.endpoint, onlineDraft.apiKey]),
    () => invoke<string[]>('list_meeting_api_models', { config: onlineDraft })
  );

  const mergedOnlineConfig = (): MeetingApiConfig => ({
    ...onlineDraft,
    mode: 'online',
    liveDiarize,
    autoDiarize,
    speakerModel,
    diarizationEndpoint: storedApi.diarizationEndpoint || DEFAULT_MEETING_API_CONFIG.diarizationEndpoint,
    numSpeakers,
    qwenOutputMode,
    filetrans: storedApi.filetrans,
    outputMode:
      onlineDraft.protocol === 'bailian-streaming'
        ? 'streaming'
        : onlineDraft.outputMode === 'streaming' && !supportsIncrementalOutput(onlineDraft)
          ? 'segmented'
          : onlineDraft.outputMode ?? 'segmented',
  });

  const updateOnline = (patch: Partial<MeetingApiConfig>) => {
    setOnlineDraft((prev) => {
      const next = { ...prev, ...patch, mode: 'online' as const };
      if (next.outputMode === 'streaming' && !supportsIncrementalOutput(next)) {
        next.outputMode = 'segmented';
      }
      return next;
    });
    setStatus('');
    setOnlineTestReport(null);
  };

  const selectOnlinePreset = (preset: OnlinePresetKey) => {
    setOnlineDraft((prev) => buildOnlinePresetConfig(preset, prev));
    setStatus('');
    setOnlineTestReport(null);
  };

  const saveOnlineConfig = async (activate: boolean) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setStatus('');
    try {
      const config = mergedOnlineConfig();
      await invoke('save_meeting_api_config', { config });
      await saveStoredOnlineDraft(config);
      setStoredApi(config);
      setOnlineDraft(config);

      if (activate) {
        await invoke('api_save_transcript_config', {
          provider: 'meeting-api',
          model: config.model,
          apiKey: null,
        });
        setTranscriptModelConfig({
          provider: 'meeting-api',
          model: config.model,
          apiKey: null,
        });
      }

      window.dispatchEvent(new Event('meeting-api-config-updated'));
      setStatus(activate ? '已保存并启用联网转写' : '联网配置已保存（当前仍使用本地模式）');
      toast.success(activate ? '联网转写已启用' : '联网转写配置已保存', {
        description: activate
          ? `当前将使用 ${formatActiveTranscriptionLabel('meeting-api', config.model, config)}`
          : '之后可在主页录音前一键切换至联网模式',
      });
      if (activate) onModelSelect?.();
    } catch (error) {
      setStatus(`保存失败：${String(error)}`);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const testOnlineConnection = async () => {
    setTestingOnline(true);
    setOnlineTestReport(null);
    try {
      const report = await invoke<ModelTestReport>('test_online_transcription_connection', {
        config: mergedOnlineConfig(),
      });
      setOnlineTestReport(report);
      if (report.ok) {
        toast.success('联网转写服务测试通过', {
          description: `耗时 ${report.elapsedMs} ms`,
        });
      } else {
        toast.error('联网转写服务测试未通过', {
          description: report.summary,
        });
      }
    } catch (error) {
      toast.error('无法执行联网测试', { description: String(error) });
    } finally {
      setTestingOnline(false);
    }
  };

  const saveSharedPreferences = async (overrides?: {
    qwenOutputMode?: 'segmented' | 'streaming';
    liveDiarize?: boolean;
    autoDiarize?: boolean;
    speakerModel?: string;
    numSpeakers?: number | null;
  }) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const nextQwenOutput = overrides?.qwenOutputMode ?? qwenOutputMode;
      const nextLiveDiarize = overrides?.liveDiarize ?? liveDiarize;
      const nextAutoDiarize = overrides?.autoDiarize ?? autoDiarize;
      const nextSpeakerModel = overrides?.speakerModel ?? speakerModel;
      const nextNumSpeakers =
        overrides && 'numSpeakers' in overrides ? overrides.numSpeakers ?? null : numSpeakers;

      setQwenOutputMode(nextQwenOutput);
      setLiveDiarize(nextLiveDiarize);
      setAutoDiarize(nextAutoDiarize);
      setSpeakerModel(nextSpeakerModel);
      setNumSpeakers(nextNumSpeakers);

      const draft: MeetingApiConfig = {
        ...storedApi,
        qwenOutputMode: nextQwenOutput,
        liveDiarize: nextLiveDiarize,
        autoDiarize: nextAutoDiarize,
        speakerModel: nextSpeakerModel,
        numSpeakers: nextNumSpeakers,
      };
      await invoke('save_builtin_qwen_preferences', { config: draft });
      setStoredApi(draft);
      setOnlineDraft((prev) => ({
        ...prev,
        qwenOutputMode: nextQwenOutput,
        liveDiarize: nextLiveDiarize,
        autoDiarize: nextAutoDiarize,
        speakerModel: nextSpeakerModel,
        numSpeakers: nextNumSpeakers,
      }));
      window.dispatchEvent(new Event('meeting-api-config-updated'));
    } catch (error) {
      toast.error('保存设置失败', { description: String(error) });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  if (!loaded) {
    return (
      <div className="space-y-3 py-6 text-center">
        <p role="status" className="text-sm text-muted-foreground">
          {loadError || '正在读取转写设置…'}
        </p>
        {loadError && (
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            重试
          </Button>
        )}
      </div>
    );
  }

  const activeLabel = formatActiveTranscriptionLabel(
    transcriptModelConfig.provider,
    transcriptModelConfig.model,
    storedApi
  );
  const onlineReadyCheck = isOnlineConfigReady(onlineDraft);
  const selectedOnlinePreset = resolveOnlinePreset(onlineDraft);
  const isQwenGpuSelected =
    transcriptModelConfig.provider === 'qwen' && transcriptModelConfig.model.endsWith('-gpu');

  return (
    <fieldset disabled={isRecording || busy} className="space-y-6 disabled:opacity-70">
      {/* Current active transcription summary */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-secondary/45 px-4 py-3">
        <div className="flex items-center gap-2.5 text-sm">
          {activeMode === 'online' ? (
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-warning/15 text-warning">
              <Cloud className="h-4 w-4" aria-hidden="true" />
            </span>
          ) : (
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-success/15 text-success">
              <Cpu className="h-4 w-4" aria-hidden="true" />
            </span>
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-foreground">
                当前启用：{activeMode === 'online' ? '联网转写' : '本地转写'}
              </span>
              <span className="rounded-full border border-border/70 bg-card/85 px-2.5 py-0.5 text-xs font-medium text-primary">
                {activeLabel}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              本地与联网方案相互独立保存，配置完成后可在主页录音开始前一键切换；每个模型均支持就地自检。
            </p>
          </div>
        </div>
        {isRecording && (
          <span role="status" className="rounded-full bg-warning/15 px-3 py-1 text-xs font-medium text-warning">
            录音期间已锁定
          </span>
        )}
      </div>

      {/* Two-mode primary selector: Local vs Online */}
      <div
        role="tablist"
        aria-label="转写模式设置"
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={viewingMode === 'local'}
          onClick={() => {
            hasExplicitTabRef.current = true;
            setViewingMode('local');
            setStatus('');
          }}
          className={`focus-ring relative flex items-start gap-3 rounded-2xl border p-4 text-left transition-all ${
            viewingMode === 'local'
              ? 'border-primary bg-accent/70 shadow-sm ring-1 ring-primary/30'
              : 'border-border/70 bg-card/50 hover:border-primary/40 hover:bg-card/80'
          }`}
        >
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              viewingMode === 'local'
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-muted-foreground'
            }`}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">本地转写</span>
              {activeMode === 'local' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
                  <CheckCircle2 className="h-3 w-3" />
                  使用中
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              离线运行，会议音频不出本机；适合内部敏感会议与离线环境。
            </p>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={viewingMode === 'online'}
          onClick={() => {
            hasExplicitTabRef.current = true;
            setViewingMode('online');
            setStatus('');
          }}
          className={`focus-ring relative flex items-start gap-3 rounded-2xl border p-4 text-left transition-all ${
            viewingMode === 'online'
              ? 'border-primary bg-accent/70 shadow-sm ring-1 ring-primary/30'
              : 'border-border/70 bg-card/50 hover:border-primary/40 hover:bg-card/80'
          }`}
        >
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              viewingMode === 'online'
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-muted-foreground'
            }`}
          >
            <Cloud className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">联网转写</span>
              {activeMode === 'online' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
                  <CheckCircle2 className="h-3 w-3" />
                  使用中
                </span>
              ) : onlineReadyCheck.ready ? (
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
                  已配置就绪
                </span>
              ) : (
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                  未配置
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              云端实时识别，对本机几乎零负载；中文准确率与实时字幕体验最佳。
            </p>
          </div>
        </button>
      </div>

      {/* ======================== LOCAL MODE PANEL ======================== */}
      {viewingMode === 'local' && (
        <div role="tabpanel" aria-label="本地转写设置" className="space-y-5">
          {/* Two focused local engines: Qwen3-ASR & Whisper */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-border/70 bg-secondary/45 p-1">
              <button
                type="button"
                aria-pressed={localEngine === 'qwen'}
                onClick={() => setLocalEngine('qwen')}
                className={`focus-ring inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                  localEngine === 'qwen'
                    ? 'bg-card text-primary shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Qwen3-ASR（中文首选）</span>
              </button>
              <button
                type="button"
                aria-pressed={localEngine === 'localWhisper'}
                onClick={() => setLocalEngine('localWhisper')}
                className={`focus-ring inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                  localEngine === 'localWhisper'
                    ? 'bg-card text-primary shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Whisper（多语种备选）</span>
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              点击已下载的模型即可启用；可点「测试」验证本机运行是否正常。
            </p>
          </div>

          {localEngine === 'qwen' && (
            <div className="space-y-4">
              <QwenModelManager
                selectedModel={
                  transcriptModelConfig.provider === 'qwen'
                    ? transcriptModelConfig.model
                    : undefined
                }
                onModelSelect={(model) => {
                  setTranscriptModelConfig({ provider: 'qwen', model, apiKey: null });
                  onModelSelect?.();
                }}
                autoSave
              />

              {/* Live preview toggle for Qwen GPU */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-border/70 bg-card/55 p-4">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Zap className="h-4 w-4 text-primary" aria-hidden="true" />
                    <span className="text-sm font-semibold text-foreground">
                      边说边显示（实时预览字幕）
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {isQwenGpuSelected
                      ? '开启后将在发言过程中实时刷新草稿字幕，停顿后定稿保存。'
                      : '仅 NVIDIA GPU 版本支持实时预览；当前 CPU 模型将按停顿整句输出。'}
                  </p>
                </div>
                <Switch
                  aria-label="边说边显示实时预览"
                  checked={isQwenGpuSelected && qwenOutputMode === 'streaming'}
                  disabled={!isQwenGpuSelected}
                  onCheckedChange={(checked) => {
                    const nextMode = checked ? 'streaming' : 'segmented';
                    void saveSharedPreferences({ qwenOutputMode: nextMode });
                  }}
                />
              </div>
            </div>
          )}

          {localEngine === 'localWhisper' && (
            <div className="space-y-4">
              <ModelManager
                selectedModel={
                  transcriptModelConfig.provider === 'localWhisper'
                    ? transcriptModelConfig.model
                    : undefined
                }
                onModelSelect={(model) => {
                  setTranscriptModelConfig({ provider: 'localWhisper', model, apiKey: null });
                  onModelSelect?.();
                }}
                autoSave
              />

              {optionalConfig && (
                <div className="flex flex-col gap-2 rounded-2xl border border-border/70 bg-card/55 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <Label htmlFor="whisper-quick-language" className="text-sm font-semibold text-foreground">
                      Whisper 转写语言
                    </Label>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      中文会议建议固定为「简体中文」以减少误识别为繁體或其他语种。
                    </p>
                  </div>
                  <select
                    id="whisper-quick-language"
                    aria-label="Whisper 转写语言"
                    value={optionalConfig.selectedLanguage}
                    onChange={(e) => optionalConfig.setSelectedLanguage(e.target.value)}
                    className="focus-ring h-9 rounded-xl border border-input bg-card/85 px-3 text-xs font-medium text-foreground sm:w-56"
                  >
                    {QUICK_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ======================== ONLINE MODE PANEL ======================== */}
      {viewingMode === 'online' && (
        <div role="tabpanel" aria-label="联网转写设置" className="space-y-5">
          {/* Cloud advantages hint */}
          <div className="flex items-start gap-3 rounded-2xl border border-primary/25 bg-accent/55 p-4">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Cloud className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                云端算力识别 · 对本机几乎零负载
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                中文会议首选<strong>阿里云百炼 Qwen 实时转写</strong>：准确率高、延迟低、支持边说边出字幕，并可与下方本机说话人声纹模型同步运行。
              </p>
            </div>
          </div>

          {/* Online service preset cards */}
          <div
            role="group"
            aria-label="联网转写服务选择"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          >
            {ONLINE_PRESET_RECOMMENDATIONS.map((preset) => {
              const selected = selectedOnlinePreset === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => selectOnlinePreset(preset.key)}
                  className={`focus-ring relative flex flex-col justify-between rounded-2xl border p-4 text-left transition-all ${
                    selected
                      ? 'border-primary bg-accent/65 shadow-sm ring-1 ring-primary/30'
                      : 'border-border/70 bg-card/55 hover:border-primary/40 hover:bg-card/85'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {preset.displayName}
                      </span>
                      {preset.recommended && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
                          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                          推荐
                        </span>
                      )}
                      {preset.supportsLivePreview && (
                        <span className="rounded-full border border-primary/25 bg-card/80 px-2 py-0.5 text-[10px] font-medium text-primary">
                          实时字幕
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                      {preset.summary}
                    </p>
                  </div>
                  <ModelRecommendationBadges
                    compact
                    chineseCapability={preset.chineseCapability}
                    deviceLoad={preset.deviceLoad}
                  />
                </button>
              );
            })}
          </div>

          {/* Connection credentials & consent */}
          <div className="space-y-4 rounded-2xl border border-border/70 bg-card/55 p-4">
            <div className="space-y-1.5">
              <Label htmlFor="asr-key">
                {selectedOnlinePreset.startsWith('bailian')
                  ? '百炼 API 密钥（DashScope API Key）'
                  : 'API 密钥'}
              </Label>
              <div className="flex gap-2">
                <Input
                  id="asr-key"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  placeholder={
                    selectedOnlinePreset.startsWith('bailian')
                      ? '输入 sk-...（从阿里云百炼控制台获取）'
                      : '输入对应服务的 API Key'
                  }
                  value={onlineDraft.apiKey}
                  onChange={(e) => updateOnline({ apiKey: e.target.value })}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowKey(!showKey)}
                  aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
              {selectedOnlinePreset.startsWith('bailian') && (
                <div className="pt-1.5">
                  <BailianApiGuide />
                </div>
              )}
            </div>

            {/* Technical fields: collapsed for known presets, expanded for custom */}
            <details open={selectedOnlinePreset === 'custom'} className="rounded-xl border border-border/60 bg-secondary/35 px-3.5 py-2.5">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
                {selectedOnlinePreset === 'custom'
                  ? '接口地址与模型配置'
                  : `高级连接参数（当前：${onlineDraft.model || '未设置模型'}）`}
              </summary>
              <div className="mt-3 space-y-3 border-t border-border/50 pt-3">
                <div className="space-y-1.5">
                  <Label htmlFor="asr-endpoint">API 基础地址</Label>
                  <Input
                    id="asr-endpoint"
                    value={onlineDraft.endpoint}
                    onChange={(e) => updateOnline({ endpoint: e.target.value, cloudConsent: false })}
                    placeholder="https://api.example.com/v1"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>API 协议</Label>
                  <Select
                    value={onlineDraft.protocol}
                    onValueChange={(protocol) => {
                      if (protocol === 'bailian-streaming') {
                        selectOnlinePreset('bailian-streaming');
                      } else {
                        updateOnline({ protocol: protocol as MeetingApiConfig['protocol'] });
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bailian-streaming">百炼实时 WebSocket</SelectItem>
                      <SelectItem value="qwen-chat">Qwen 音频消息（/chat/completions）</SelectItem>
                      <SelectItem value="openai-audio">
                        OpenAI 音频转写（/audio/transcriptions）
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {onlineDraft.protocol === 'bailian-streaming' ? (
                  <p className="break-all text-xs text-muted-foreground">
                    模型：<span className="font-mono text-foreground">{TRANSCRIPTION_PRESETS.bailian.model}</span>
                  </p>
                ) : (
                  <ApiModelField
                    value={onlineDraft.model}
                    onChange={(model) => updateOnline({ model })}
                    models={onlineDiscovery.models}
                    loading={onlineDiscovery.loading}
                    status={onlineDiscovery.status}
                    error={onlineDiscovery.error}
                    onFetch={() => void onlineDiscovery.fetchModels()}
                    canFetch={!!onlineDraft.endpoint.trim() && !onlineDraft.endpoint.startsWith('wss:')}
                  />
                )}
              </div>
            </details>

            <label className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning/10 p-3.5 text-xs text-foreground">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={onlineDraft.cloudConsent}
                onChange={(e) => updateOnline({ cloudConsent: e.target.checked })}
              />
              <span>
                允许向{' '}
                <strong className="break-all font-medium">
                  {onlineDraft.endpoint || '所选云端服务'}
                </strong>{' '}
                发送会议音频用于语音转写
              </span>
            </label>

            {onlineDraft.protocol === 'bailian-streaming' && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                录音时由百炼实时输出字幕；若开启下方「录音时与转写同步运行」，将使用所选本机声纹模型同步标注每句说话人。
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button type="button" onClick={() => void saveOnlineConfig(true)}>
                {busy ? '保存中…' : '保存并启用'}
              </Button>
              {activeMode === 'local' && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void saveOnlineConfig(false)}
                >
                  仅保存配置（暂不切换）
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={testingOnline}
                onClick={() => void testOnlineConnection()}
              >
                {testingOnline ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FlaskConical className="mr-1.5 h-3.5 w-3.5" />
                )}
                {testingOnline ? '测试中…' : '测试连接'}
              </Button>
              {status && (
                <span role="status" className="text-xs text-muted-foreground">
                  {status}
                </span>
              )}
            </div>

            {onlineTestReport && (
              <ModelTestPanel
                report={onlineTestReport}
                onDismiss={() => setOnlineTestReport(null)}
              />
            )}
          </div>

          {/* Independent post-meeting cloud retranscription */}
          <BailianFiletransSettings
            value={storedApi.filetrans}
            onSaved={(filetrans) => {
              setStoredApi((prev) => ({ ...prev, filetrans }));
              setOnlineDraft((prev) => ({ ...prev, filetrans }));
            }}
          />
        </div>
      )}

      {/* ======================== SHARED SPEAKER RECOGNITION MANAGER ======================== */}
      <SpeakerModelManager
        liveDiarize={liveDiarize}
        autoDiarize={autoDiarize}
        speakerModel={speakerModel}
        numSpeakers={numSpeakers}
        disabled={isRecording || busy}
        onUpdatePrefs={(patch) => saveSharedPreferences(patch)}
      />
    </fieldset>
  );
}
