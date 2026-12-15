'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Check,
  CheckCircle2,
  RefreshCw,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { AgentIcon, useAgentIcons } from './AgentIcon';

export interface LocalAgentConfig {
  agentId: string;
  cliPath: string;
  endpointUrl: string;
  model: string;
  reasoningEffort: string;
  extraArgs: string;
  envVars: string;
}

interface DetectedLocalAgent {
  id: string;
  displayName: string;
  description: string;
  kind: 'cli' | 'desktop' | 'hybrid';
  binaryName: string;
  detectedPath?: string | null;
  desktopAppDetected: boolean;
  desktopHint?: string | null;
  defaultEndpoint?: string | null;
  available: boolean;
  defaultHint: string;
}

interface LocalAgentModelOption {
  id: string;
  label: string;
  source: 'live' | 'preset' | 'cache';
  efforts?: string[];
}

interface LocalAgentSettingsPanelProps {
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
}

const CUSTOM_MODEL_SENTINEL = '__custom__';
const SCAN_CACHE_KEY = 'shengjian.localAgent.scanCache.v3';

interface LocalAgentScanCache {
  scannedAt: number;
  agents: DetectedLocalAgent[];
  modelsByAgent: Record<string, LocalAgentModelOption[]>;
}

function readScanCache(): LocalAgentScanCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SCAN_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalAgentScanCache>;
    if (!Array.isArray(parsed.agents)) return null;
    return {
      scannedAt: typeof parsed.scannedAt === 'number' ? parsed.scannedAt : Date.now(),
      agents: parsed.agents,
      modelsByAgent:
        parsed.modelsByAgent && typeof parsed.modelsByAgent === 'object'
          ? parsed.modelsByAgent
          : {},
    };
  } catch {
    return null;
  }
}

function writeScanCache(cache: LocalAgentScanCache): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SCAN_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage write quota / SSR errors
  }
}

function sortAgents(detected: DetectedLocalAgent[]): DetectedLocalAgent[] {
  return [...detected].sort((a, b) => {
    const scoreA = a.id === 'custom' ? -1 : a.available ? 2 : a.desktopAppDetected ? 1 : 0;
    const scoreB = b.id === 'custom' ? -1 : b.available ? 2 : b.desktopAppDetected ? 1 : 0;
    return scoreB - scoreA;
  });
}

export function LocalAgentSettingsPanel({
  selectedAgentId,
  onSelectAgent,
}: LocalAgentSettingsPanelProps) {
  const [agents, setAgents] = useState<DetectedLocalAgent[]>([]);
  const { icons, changeIcon } = useAgentIcons();
  const [loading, setLoading] = useState(false);
  const [modelOptions, setModelOptions] = useState<LocalAgentModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelProbeError, setModelProbeError] = useState<string | null>(null);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<LocalAgentConfig>({
    agentId: selectedAgentId || 'agy',
    cliPath: '',
    endpointUrl: '',
    model: '',
    reasoningEffort: '',
    extraArgs: '',
    envVars: '',
  });

  const saveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingConfigRef = useRef<LocalAgentConfig | null>(null);
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const modelProbe = useRef(0);

  const persistConfig = useCallback(async (next: LocalAgentConfig) => {
    if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
    pendingConfigRef.current = null;
    const save = saveQueueRef.current.then(() => invoke('save_local_agent_config', { config: next }));
    saveQueueRef.current = save.catch(error => {
      console.error('Failed to auto-save local agent config:', error);
      toast.error('本地 Agent 参数保存失败', { description: String(error) });
    });
    await save;
  }, []);

  const schedulePersist = useCallback(
    (next: LocalAgentConfig) => {
      if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
      pendingConfigRef.current = next;
      saveDebounceRef.current = setTimeout(() => {
        void persistConfig(next).catch(() => {});
      }, 300);
    },
    [persistConfig]
  );

  useEffect(() => {
    return () => {
      if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
      modelProbe.current += 1;
      if (pendingConfigRef.current) {
        void persistConfig(pendingConfigRef.current).catch(() => {});
      }
    };
  }, [persistConfig]);

  const probeModels = useCallback(
    async (agentId: string, cliPath?: string, endpointUrl?: string, currentModel?: string) => {
      const request = ++modelProbe.current;
      setLoadingModels(true);
      setModelProbeError(null);
      try {
        const list = await invoke<LocalAgentModelOption[]>('list_local_agent_models', {
          agentId,
          cliPath: cliPath?.trim() || null,
          endpointUrl: endpointUrl?.trim() || null,
        });
        if (request !== modelProbe.current) return;
        setModelOptions(list);
        const existingCache = readScanCache();
        if (existingCache) {
          writeScanCache({
            ...existingCache,
            modelsByAgent: {
              ...existingCache.modelsByAgent,
              [agentId]: list,
            },
          });
        }
        if (currentModel && list.length > 0 && !list.some((m) => m.id === currentModel)) {
          setCustomModelMode(true);
        } else {
          setCustomModelMode(false);
        }
      } catch (err) {
        if (request !== modelProbe.current) return;
        setModelProbeError(String(err));
      } finally {
        if (request === modelProbe.current) setLoadingModels(false);
      }
    },
    []
  );

  const scanAgents = useCallback(
    async (options?: { silent?: boolean; probeActiveModels?: boolean }) => {
      setLoading(true);
      try {
        const [detected, saved] = await Promise.all([
          invoke<DetectedLocalAgent[]>('detect_local_agents'),
          invoke<LocalAgentConfig>('get_local_agent_config'),
        ]);
        const sorted = sortAgents(detected);
        setAgents(sorted);

        const existingCache = readScanCache();
        writeScanCache({
          scannedAt: Date.now(),
          agents: sorted,
          modelsByAgent: existingCache?.modelsByAgent ?? {},
        });

        const fallbackAvailable =
          sorted.find((a) => a.available && a.id !== 'custom')?.id || 'agy';
        const effectiveId = selectedAgentId || saved.agentId || fallbackAvailable;
        const preset = sorted.find((a) => a.id === effectiveId);
        const next: LocalAgentConfig = {
          ...saved,
          agentId: effectiveId,
          cliPath: saved.agentId === effectiveId ? saved.cliPath : '',
          model: saved.agentId === effectiveId ? saved.model : '',
          reasoningEffort: saved.agentId === effectiveId ? saved.reasoningEffort : '',
          extraArgs: saved.agentId === effectiveId ? saved.extraArgs : '',
          envVars: saved.agentId === effectiveId ? saved.envVars : '',
          endpointUrl:
            saved.agentId === effectiveId ? saved.endpointUrl : preset?.defaultEndpoint || '',
        };
        setConfig(next);
        if (!selectedAgentId) {
          onSelectAgent(effectiveId);
        }
        if (options?.probeActiveModels) {
          await probeModels(effectiveId, next.cliPath, next.endpointUrl, next.model);
        }
        if (!options?.silent) {
          toast.success('已完成本机 Agent 扫描');
        }
      } catch (error) {
        console.error('Failed to scan local agents:', error);
        if (!options?.silent) {
          toast.error('扫描本机 Agent 失败', { description: String(error) });
        }
      } finally {
        setLoading(false);
      }
    },
    [onSelectAgent, probeModels, selectedAgentId]
  );

  const loadInitial = useCallback(async () => {
    const cache = readScanCache();
    if (cache && cache.agents.length > 0) {
      setAgents(cache.agents);
      try {
        const saved = await invoke<LocalAgentConfig>('get_local_agent_config');
        const fallbackAvailable =
          cache.agents.find((a) => a.available && a.id !== 'custom')?.id || 'agy';
        const effectiveId = selectedAgentId || saved.agentId || fallbackAvailable;
        const preset = cache.agents.find((a) => a.id === effectiveId);
        const next: LocalAgentConfig = {
          ...saved,
          agentId: effectiveId,
          cliPath: saved.agentId === effectiveId ? saved.cliPath : '',
          model: saved.agentId === effectiveId ? saved.model : '',
          reasoningEffort: saved.agentId === effectiveId ? saved.reasoningEffort : '',
          extraArgs: saved.agentId === effectiveId ? saved.extraArgs : '',
          envVars: saved.agentId === effectiveId ? saved.envVars : '',
          endpointUrl:
            saved.agentId === effectiveId ? saved.endpointUrl : preset?.defaultEndpoint || '',
        };
        setConfig(next);
        setModelOptions(cache.modelsByAgent[effectiveId] ?? []);
        if (!selectedAgentId) {
          onSelectAgent(effectiveId);
        }
      } catch (error) {
        console.error('Failed to load saved local agent config:', error);
      }
      return;
    }

    // First time only: perform automatic scan of agents and current agent models
    await scanAgents({ silent: true, probeActiveModels: true });
  }, [onSelectAgent, scanAgents, selectedAgentId]);

  useEffect(() => {
    void loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chooseAgent = async (agentId: string) => {
    const targetPreset = agents.find((a) => a.id === agentId);
    const shouldKeepModel = config.agentId === agentId;
    const next: LocalAgentConfig = {
      ...config,
      agentId,
      model: shouldKeepModel ? config.model : '',
      reasoningEffort: shouldKeepModel ? config.reasoningEffort : '',
      cliPath: shouldKeepModel ? config.cliPath : '',
      extraArgs: shouldKeepModel ? config.extraArgs : '',
      envVars: shouldKeepModel ? config.envVars : '',
      endpointUrl:
        shouldKeepModel || agentId === 'custom'
          ? config.endpointUrl
          : targetPreset?.defaultEndpoint || '',
    };
    setConfig(next);
    setCustomModelMode(false);
    setModelProbeError(null);
    const cachedModels = readScanCache()?.modelsByAgent?.[agentId] ?? [];
    setModelOptions(cachedModels);
    onSelectAgent(agentId);
    await persistConfig(next);
  };

  const handleModelSelectChange = async (value: string) => {
    if (value === CUSTOM_MODEL_SENTINEL) {
      setCustomModelMode(true);
      return;
    }
    setCustomModelMode(false);
    const choices = families.get(value) || [];
    const selected = choices.find(item => item.id === value) || choices.find(item => item.id.endsWith('-medium')) || choices[0];
    const next = { ...config, model: selected?.id ?? value, reasoningEffort: '' };
    setConfig(next);
    await persistConfig(next);
  };

  const saveConfig = async () => {
    setSaving(true);
    try {
      await persistConfig(config);
      onSelectAgent(config.agentId);
      toast.success('本地 Agent 参数已应用', {
        description: '可立即点击下方「测试当前纪要模型」验证或直接保存。',
      });
    } catch (error) {
      toast.error('保存本地 Agent 配置失败', { description: String(error) });
    } finally {
      setSaving(false);
    }
  };

  const activeAgentMeta = useMemo(
    () => agents.find((a) => a.id === config.agentId),
    [agents, config.agentId]
  );

  const showEndpointField =
    config.agentId === 'lm-studio' ||
    config.agentId === 'jan' ||
    config.agentId === 'custom';

  const familyId = (id: string) => config.agentId === 'agy'
    ? id.replace(/-(none|minimal|low|medium|high|xhigh|max|ultra)$/i, '') : id;
  const families = new Map<string, LocalAgentModelOption[]>();
  for (const option of modelOptions) {
    const base = familyId(option.id);
    families.set(base, [...(families.get(base) ?? []), option]);
  }
  const selectedOption = modelOptions.find(option => option.id === config.model);
  const variants = families.get(familyId(config.model)) || [];
  const selectValue =
    customModelMode
      ? CUSTOM_MODEL_SENTINEL
      : config.model
        ? modelOptions.length === 0
          ? config.model
          : modelOptions.some((m) => m.id === config.model)
            ? familyId(config.model)
            : CUSTOM_MODEL_SENTINEL
        : '';

  return (
    <div className="space-y-4 rounded-2xl border border-border/75 bg-card/55 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Terminal className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-foreground">
              直连本机 Agent（CLI / 桌面端）
            </h4>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              自动探测本机已登录的 CLI 工具（Antigravity、Claude Code、Codex、DeepSeek Harness、Gemini）与桌面端服务（LM Studio、Jan），点选即可直出纪要与对话。
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void scanAgents({ silent: false, probeActiveModels: false })}
          aria-label="重新探测本机 Agent"
          title="重新扫描本机已安装的 Agent 与服务"
          className="h-8 shrink-0 gap-1.5 text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? '扫描中…' : '重新扫描'}</span>
        </Button>
      </div>

      {/* Agent preset cards */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {agents.map((agent) => {
          const isSelected = config.agentId === agent.id;
          return (
            <button
              key={agent.id}
              type="button"
              onClick={() => void chooseAgent(agent.id)}
              className={cn(
                'focus-ring rounded-xl border p-3 text-left transition-all',
                isSelected
                  ? 'border-primary bg-accent/70 ring-1 ring-primary/30 shadow-sm'
                  : 'border-border/65 bg-card/65 hover:border-primary/40 hover:bg-card'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <AgentIcon id={agent.id} override={icons[agent.id]}/>
                  <span className="min-w-0 break-words text-xs font-semibold text-foreground">
                    {agent.displayName}
                  </span>
                </div>

                {agent.id !== 'custom' && (
                  agent.available ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-medium text-success">
                      <CheckCircle2 className="h-2.5 w-2.5" />
                      已就绪
                    </span>
                  ) : agent.desktopAppDetected ? (
                    <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                      已装桌面端
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">
                      未检测到
                    </span>
                  )
                )}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                {agent.description}
              </p>
              <p className="mt-1.5 truncate font-mono text-[10px] text-muted-foreground/85">
                {agent.detectedPath || agent.defaultEndpoint || agent.defaultHint}
              </p>
              {isSelected && (
                <span className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-semibold text-primary">
                  <Check className="h-3 w-3" />
                  当前选择
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeAgentMeta && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{activeAgentMeta.displayName} · 图标仅保存在本机</span>
        <label className="cursor-pointer text-primary hover:underline focus-within:underline">更换图标
          <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={event=>{
            const file = event.target.files?.[0];
            if (file) void changeIcon(config.agentId,file);
            event.target.value='';
          }}/>
        </label>
        {icons[config.agentId] && <button type="button" className="text-primary" onClick={()=>void changeIcon(config.agentId)}>恢复默认</button>}
      </div>}

      {/* Desktop helper callout when desktop app is found but CLI/server needs one toggle */}
      {activeAgentMeta?.desktopHint && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {activeAgentMeta.desktopHint}
        </div>
      )}

      {/* Easy Model Discovery & Selector + Optional Path / Endpoint */}
      <div className="space-y-3 border-t border-border/55 pt-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="agent-model-select" className="text-xs font-medium">
              选择执行模型
            </Label>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={loadingModels}
              onClick={() =>
                void probeModels(
                  config.agentId,
                  config.cliPath,
                  config.endpointUrl,
                  config.model
                )
              }
              className="h-6 px-2 text-[11px] text-primary"
            >
              <RefreshCw className={`mr-1 h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
              {loadingModels ? '探测中…' : '探测可用模型'}
            </Button>
          </div>

          <select
            id="agent-model-select"
            value={selectValue}
            onChange={(e) => void handleModelSelectChange(e.target.value)}
            className="focus-ring h-9 w-full rounded-xl border border-input bg-card/90 px-3 text-xs font-medium text-foreground"
          >
            <option value="">自动（使用该 Agent 默认模型）</option>
            {config.model && modelOptions.length === 0 && (
              <option value={config.model}>{config.model} · 已保存</option>
            )}
            {Array.from(families, ([base, options]) => (
              <option key={base} value={base}>
                {config.agentId === 'agy' ? base : options[0].label} · {options[0].source === 'live' ? '实时探测' : options[0].source === 'cache' ? '本机模型目录' : '推荐预设'}
              </option>
            ))}
            <option value={CUSTOM_MODEL_SENTINEL}>手动输入其他模型名…</option>
          </select>
          {selectedOption && (config.agentId === 'agy' && variants.some(opt => opt.id !== selectValue) || !!selectedOption.efforts?.length) && (
            <label className="block space-y-1 text-xs">思考强度
              <select className="block h-9 w-full rounded-xl border border-input bg-card px-3"
                value={config.agentId === 'agy' ? config.model : config.reasoningEffort || ''}
                onChange={event => {
                  const next = config.agentId === 'agy' ? { ...config, model: event.target.value } : { ...config, reasoningEffort: event.target.value };
                  setConfig(next);
                  void persistConfig(next);
                }}>
                {config.agentId === 'agy' ? variants.map(opt => <option key={opt.id} value={opt.id}>{opt.id.slice(selectValue.length + 1) || '默认'}</option>) :
                  <><option value="">使用 Agent 默认强度</option>{selectedOption.efforts?.map(effort => <option key={effort} value={effort}>{effort}</option>)}</>}
              </select>
            </label>
          )}

          {modelProbeError && (
            <p className="text-[11px] text-muted-foreground">
              未能自动拉取模型列表（{modelProbeError}），仍可使用默认模型或手动输入。
            </p>
          )}

          {(customModelMode || selectValue === CUSTOM_MODEL_SENTINEL) && (
            <Input
              id="agent-model"
              value={config.model}
              onChange={(e) => {
                const next = { ...config, model: e.target.value, reasoningEffort: '' };
                setConfig(next);
                schedulePersist(next);
              }}
              placeholder="输入精确模型 ID，例如 gemini-4-neon-low / deepseek-reasoner"
              className="mt-1.5 h-8 text-xs font-mono"
            />
          )}
        </div>

        <div className={cn('grid grid-cols-1 gap-3', showEndpointField && 'sm:grid-cols-2')}>
          {showEndpointField && (
            <div className="space-y-1">
              <Label htmlFor="agent-endpoint-url" className="text-xs">
                桌面端本地服务地址
              </Label>
              <Input
                id="agent-endpoint-url"
                value={config.endpointUrl}
                onChange={(e) => {
                  const next = { ...config, endpointUrl: e.target.value };
                  setConfig(next);
                  schedulePersist(next);
                }}
                placeholder={activeAgentMeta?.defaultEndpoint || 'http://127.0.0.1:1234/v1'}
                className="h-8 text-xs font-mono"
              />
            </div>
          )}

          {activeAgentMeta?.kind !== 'desktop' && (
            <div className="space-y-1">
              <Label htmlFor="agent-cli-path" className="text-xs">
                CLI 可执行文件路径（留空自动探测）
              </Label>
              <Input
                id="agent-cli-path"
                value={config.cliPath}
                onChange={(e) => {
                  const next = { ...config, cliPath: e.target.value };
                  setConfig(next);
                  schedulePersist(next);
                }}
                placeholder={
                  config.agentId === 'custom'
                    ? '例如：C:\\Tools\\my-agent.exe（若填桌面端 HTTP 地址则此项留空）'
                    : '留空自动从 PATH / 常见目录查找'
                }
                className="h-8 text-xs font-mono"
              />
            </div>
          )}
        </div>

        {activeAgentMeta?.kind !== 'desktop' && (
          <details className="rounded-xl border border-border/60 bg-secondary/30 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
              高级参数（额外命令行参数 / 环境变量）
            </summary>
            <div className="mt-2.5 space-y-2.5 border-t border-border/50 pt-2.5">
              <div className="space-y-1">
                <Label htmlFor="agent-extra-args" className="text-xs">
                  额外命令行参数
                </Label>
                <Input
                  id="agent-extra-args"
                  value={config.extraArgs}
                  onChange={(e) => {
                    const next = { ...config, extraArgs: e.target.value };
                    setConfig(next);
                    schedulePersist(next);
                  }}
                  placeholder="例如：--effort low"
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="agent-env-vars" className="text-xs">
                  附加环境变量（每行一条 KEY=VALUE）
                </Label>
                <textarea
                  id="agent-env-vars"
                  rows={2}
                  value={config.envVars}
                  onChange={(e) => {
                    const next = { ...config, envVars: e.target.value };
                    setConfig(next);
                    schedulePersist(next);
                  }}
                  placeholder={'ANTHROPIC_BASE_URL=...\nHTTP_PROXY=...'}
                  className="focus-ring w-full rounded-lg border border-input bg-card/85 px-2.5 py-1.5 font-mono text-xs text-foreground"
                />
              </div>
            </div>
          </details>
        )}

        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Sparkles className="h-3 w-3 shrink-0 text-primary" />
            仅首次进入自动扫描一次，后续可按需点击「重新扫描」或「探测可用模型」手动刷新。
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => void saveConfig()}
          >
            {saving ? '应用中…' : '立即应用参数'}
          </Button>
        </div>
      </div>
    </div>
  );
}
