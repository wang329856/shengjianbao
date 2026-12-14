'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BAILIAN_FILETRANS_MODEL, DEFAULT_FILETRANS_CONFIG, FiletransConfig } from '@/lib/meeting-api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { BailianApiGuide } from './BailianApiGuide';

export function BailianFiletransSettings({
  value,
  onSaved,
}: {
  value?: FiletransConfig;
  onSaved: (value: FiletransConfig) => void;
}) {
  const [draft, setDraft] = useState(value ?? DEFAULT_FILETRANS_CONFIG);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const saving = useRef(false);

  useEffect(() => {
    setDraft(value ?? DEFAULT_FILETRANS_CONFIG);
  }, [value]);

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setStatus('');
    try {
      await invoke('save_bailian_filetrans_config', { config: draft });
      onSaved(draft);
      setStatus('已保存');
      window.dispatchEvent(new Event('meeting-api-config-updated'));
    } catch (error) {
      setStatus(`保存失败：${String(error)}`);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <details className="rounded-2xl border border-border/70 bg-card/50 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-foreground">
        会后长录音云端精转（百炼 Filetrans · 可选）
      </summary>
      <div className="mt-3 space-y-3 border-t border-border/60 pt-3">
        <p className="text-xs leading-relaxed text-muted-foreground">
          独立配置，仅在会议详情页点击「重新转写」时作为云端模型选项出现，不影响日常实时录音设置。
        </p>
        <p className="break-all text-xs text-muted-foreground">
          模型：<span className="font-mono text-foreground">{BAILIAN_FILETRANS_MODEL}</span>
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="filetrans-endpoint">百炼 API 基础地址</Label>
          <Input
            id="filetrans-endpoint"
            value={draft.endpoint}
            onChange={(e) => setDraft({ ...draft, endpoint: e.target.value, cloudConsent: false })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="filetrans-key">会后转写 API 密钥</Label>
          <Input
            id="filetrans-key"
            type="password"
            autoComplete="off"
            value={draft.apiKey}
            onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
          />
          <div className="pt-1">
            <BailianApiGuide compact />
          </div>
        </div>
        <label className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-foreground">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={draft.cloudConsent}
            onChange={(e) => setDraft({ ...draft, cloudConsent: e.target.checked })}
          />
          <span>允许将完整会议录音上传至百炼进行会后转写</span>
        </label>
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !draft.endpoint.trim() || !draft.apiKey.trim()}
            onClick={save}
          >
            {busy ? '保存中…' : '保存会后转写设置'}
          </Button>
          {status && (
            <p role="status" className="text-xs text-muted-foreground">
              {status}
            </p>
          )}
        </div>
      </div>
    </details>
  );
}
