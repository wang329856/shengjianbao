'use client';

import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Button } from '@/components/ui/button';
import { BailianApiGuide } from '@/components/BailianApiGuide';
import { QWEN_MODEL_RECOMMENDATIONS } from '@/lib/model-recommendations';
import { BASIC_ASR, MULTILINGUAL_ASR, recommendDevice, type CudaInfo, type DeviceInfo } from '@/lib/onboarding-device';
import { getSummaryModelSizeLabel, formatSummaryModelSizeLabelFromMb } from '@/lib/onboarding-summary-model';
import { TRANSCRIPTION_PRESETS } from '@/lib/meeting-api';

interface SetupProps {
  disabled?: boolean;
  firstRun?: boolean;
  onSelection?: (choice: {asr: string; summary: string}) => void;
  onPending?: (busy: boolean) => void;
  proceed: (route: string) => void;
}

interface LocalModel {
  name: string;
  size_mb: number;
  status: {type: string};
}

interface Progress {
  model?: string;
  modelName?: string;
  progress: number;
  status?: string;
}

const basic = recommendDevice({}, {});
const local = '/settings?tab=transcription&mode=local';
const online = '/settings?tab=transcription&mode=online';
const minutes = '/settings?tab=summary';

async function detect() {
  const [hardware, cuda, models] = await Promise.all([
    invoke<DeviceInfo>('onboarding_hardware').catch(() => null),
    invoke<CudaInfo>('cuda_runtime_status').catch(() => null),
    invoke<LocalModel[]>('qwen_asr_list_models').catch(() => null),
  ]);
  const profile = recommendDevice(hardware ?? {}, cuda ?? {});
  const summaryReady = await invoke<boolean>('builtin_ai_is_model_ready', {modelName: profile.summary}).catch(() => false);
  return {profile, models: models ?? [], summaryReady};
}

export function ModelSetup({ disabled, firstRun, proceed: go, onSelection, onPending }: SetupProps) {
  const [cloud, setCloud] = useState(false);
  const [profile, setProfile] = useState(basic);
  const [checked, setChecked] = useState(false);
  const [asr, setAsr] = useState(BASIC_ASR);
  const [models, setModels] = useState<LocalModel[]>([]);
  const [installed, setInstalled] = useState<string[]>([]);
  const [pending, setPending] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const timeout = setTimeout(() => {
      active = false;
      setChecked(true);
    }, 8000);
    void detect().then(({profile, models, summaryReady}) => {
      if (!active) return;
      clearTimeout(timeout);
      setProfile(profile);
      setModels(models);
      const ready = models.filter(item => item.status?.type === 'available').map(item => item.name);
      if (summaryReady) ready.push(profile.summary);
      setInstalled(ready);
      setAsr(profile.asr);
      setChecked(true);
    });
    return () => { active = false; clearTimeout(timeout); };
  }, []);

  useEffect(() => {
    if (checked) onSelection?.({asr, summary: profile.summary});
  }, [asr, profile.summary, checked, onSelection]);

  const download = async (modelName: string) => {
    onPending?.(true);
    setPending(modelName);
    setProgress(0);
    setError('');
    const summary = modelName === profile.summary;
    const whisper = modelName === MULTILINGUAL_ASR;
    const event = summary ? 'builtin-ai-download-progress' : whisper ? 'model-download-progress' : 'qwen-asr-download-progress';
    const command = summary ? 'builtin_ai_download_model' : whisper ? 'whisper_download_model' : 'qwen_asr_download_model';
    let stop: (() => void) | undefined;
    try {
      stop = await listen<Progress>(event, ({payload}) => {
        if ((payload.model ?? payload.modelName) === modelName) setProgress(Math.round(payload.progress));
      });
      if (whisper) await invoke('whisper_init');
      await invoke(command, {modelName});
      if (whisper) {
        const available = await invoke<{name: string; status: string}[]>('whisper_get_available_models');
        if (!available.some(model => model.name === modelName && model.status === 'Available')) return;
      }
      setInstalled(previous => [...previous, modelName]);
    } catch (reason) {
      if (!String(reason).includes('CANCELLED')) setError('下载失败，可重试或稍后在设置中下载。' + String(reason));
    } finally {
      stop?.();
      onPending?.(false);
      setPending('');
    }
  };

  const cancel = async () => {
    const command = pending === profile.summary ? 'builtin_ai_cancel_download'
      : pending === MULTILINGUAL_ASR ? 'whisper_cancel_download' : 'qwen_asr_cancel_download';
    try {
      await invoke(command, {modelName: pending});
    } catch (reason) {
      setError('暂时无法取消：' + String(reason));
    }
  };

  const locked = !!pending || disabled;
  const action = (label: string, model: string, size: string) => (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-background/65 p-3">
      <div><p className="text-xs text-muted-foreground">{label} · {size}</p>
        <p className="mt-1 text-sm font-medium">{QWEN_MODEL_RECOMMENDATIONS[model]?.displayName ?? (model === MULTILINGUAL_ASR ? 'Whisper Large V3 Turbo' : model.replace('qwen3.5:', 'Qwen3.5 ').replace('b', 'B'))}</p>
      </div>
      {installed.includes(model) ? <span className="text-xs text-primary">已就绪</span> :
        <Button size="sm" variant="outline" disabled={locked} onClick={() => void download(model)}>
          {pending === model ? '下载中 ' + progress + '%' : '下载' + label}
        </Button>}
    </div>
  );
  const options = [...new Set([profile.asr, BASIC_ASR, MULTILINGUAL_ASR])];
  return <section className="mt-4 space-y-3 text-sm" aria-label="模型配置引导">
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
      {['本地离线', '联网 API'].map((name, index) => <button key={name} type="button" aria-pressed={cloud === !!index}
        className="rounded-lg px-2 py-2 aria-pressed:bg-background aria-pressed:text-primary aria-pressed:shadow-sm" onClick={() => setCloud(!!index)}>{name}</button>)}
    </div>
    {cloud ? <>
      <BailianApiGuide compact />
      <div className="space-y-2 text-xs leading-relaxed">
        <p><strong>实时转写 · 发送音频</strong>　选择百炼实时转写，粘贴 API Key。核对服务地址并同意发送音频，再点「测试连接」→「保存并启用」。</p>
        <p><strong>智能纪要 · 发送文本</strong>　另选「API 接口」，填入百炼兼容地址和密钥，模型可填已开通的 qwen-plus，测试后保存。</p>
        <code className="block select-text break-all rounded-lg bg-muted p-2">{TRANSCRIPTION_PRESETS.qwen.endpoint}</code>
        <p className="text-muted-foreground">两项可独立使用，调用可能产生费用。打开设置不会自动启用联网。如果已有密钥测试通过，无需重新创建。</p>
      </div>
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={locked} onClick={() => go(online)}>配置联网转写</Button>
        <Button size="sm" variant="outline" disabled={locked} onClick={() => go(minutes)}>配置智能纪要</Button></div>
    </> : !checked ? <p role="status">正在本机检测内存、CPU 和显卡…</p> : <>
      <div className="rounded-xl bg-accent/60 p-3 text-xs leading-relaxed">
        <p className="font-medium">{profile.specs}</p>
        <p className="mt-1 text-muted-foreground">{profile.reason} {profile.warning}</p>
      </div>
      <select aria-label="选择离线转写模型" className="w-full rounded-lg border bg-background p-2 text-xs" disabled={locked} value={asr} onChange={event => {setAsr(event.target.value); setError('');}}>
        {options.map(model => <option value={model} key={model}>{model === profile.asr ? '中文会议推荐 · ' : ''}{QWEN_MODEL_RECOMMENDATIONS[model]?.shortName ?? 'Whisper · 多语种备选'}</option>)}
      </select>
      {action('转写模型', asr, asr === MULTILINGUAL_ASR ? '~1.5 GiB' : formatSummaryModelSizeLabelFromMb(models.find(model => model.name === asr)?.size_mb ?? 0) || '按需下载')}
      {action('纪要模型', profile.summary, getSummaryModelSizeLabel(profile.summary))}
      <p className="text-xs text-muted-foreground">只需把语音变成文字？只下载转写模型即可。{firstRun ? '进入设置后可测试模型。' : '下载不改变当前配置，需在设置中选择启用。'}</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={locked} onClick={() => go(local)}>{firstRun ? '继续到语音转写设置' : '设置本地转写'}</Button>
        <Button size="sm" variant="outline" disabled={locked} onClick={() => go(minutes)}>设置智能纪要</Button></div>
    </>}
    {pending && <div className="flex items-center gap-2">
      <progress aria-label="模型下载进度" className="min-w-0 flex-1" value={progress} max={100}/>
      <Button size="sm" variant="ghost" onClick={() => void cancel()}>取消下载</Button>
    </div>}
    {error && <p role="alert" className="break-all text-xs text-destructive">{error}</p>}
  </section>;
}
