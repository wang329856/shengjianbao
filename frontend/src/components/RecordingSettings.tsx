'use client';

import React, { useState, useEffect } from 'react';
import { Switch } from '@/components/ui/switch';
import { FolderOpen, Mic, Save, ShieldAlert } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { DeviceSelection, SelectedDevices } from '@/components/DeviceSelection';
import { toast } from 'sonner';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useConfig } from '@/contexts/ConfigContext';

export interface RecordingPreferences {
  save_folder: string;
  auto_save: boolean;
  file_format: string;
  preferred_mic_device: string | null;
  preferred_system_device: string | null;
}

interface RecordingSettingsProps {
  onSave?: (preferences: RecordingPreferences) => void;
}

export function RecordingSettings({ onSave }: RecordingSettingsProps) {
  const [preferences, setPreferences] = useState<RecordingPreferences>({
    save_folder: '',
    auto_save: true,
    file_format: 'mp4',
    preferred_mic_device: null,
    preferred_system_device: null,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showRecordingNotification, setShowRecordingNotification] = useState(true);
  const { isRecording } = useRecordingState();
  const { setSelectedDevices } = useConfig();

  useEffect(() => {
    const loadPreferences = async () => {
      try {
        const prefs = await invoke<RecordingPreferences>('get_recording_preferences');
        setPreferences(prefs);
      } catch (error) {
        console.error('Failed to load recording preferences:', error);
        try {
          const defaultPath = await invoke<string>('get_default_recordings_folder_path');
          setPreferences((prev) => ({ ...prev, save_folder: defaultPath }));
        } catch (defaultError) {
          console.error('Failed to get default folder path:', defaultError);
        }
      } finally {
        setLoading(false);
      }
    };

    void loadPreferences();
  }, []);

  useEffect(() => {
    const loadNotificationPref = async () => {
      try {
        const { Store } = await import('@tauri-apps/plugin-store');
        const store = await Store.load('preferences.json');
        const show = (await store.get<boolean>('show_recording_notification')) ?? true;
        setShowRecordingNotification(show);
      } catch (error) {
        console.error('Failed to load notification preference:', error);
      }
    };
    void loadNotificationPref();
  }, []);

  const savePreferences = async (prefs: RecordingPreferences, toastTitle?: string) => {
    setSaving(true);
    try {
      await invoke('set_recording_preferences', { preferences: prefs });
      onSave?.(prefs);
      if (toastTitle) {
        toast.success(toastTitle);
      } else {
        const micDevice = prefs.preferred_mic_device || '默认设备';
        const systemDevice = prefs.preferred_system_device || '默认设备';
        toast.success('设备偏好已保存', {
          description: `麦克风：${micDevice}，系统声音：${systemDevice}`,
        });
      }
    } catch (error) {
      console.error('Failed to save recording preferences:', error);
      toast.error('保存设置失败', {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAutoSaveToggle = async (enabled: boolean) => {
    const newPreferences = { ...preferences, auto_save: enabled };
    setPreferences(newPreferences);
    await savePreferences(newPreferences, enabled ? '已开启自动保存录音' : '已关闭自动保存录音');
  };

  const handleDeviceChange = async (devices: SelectedDevices) => {
    const newPreferences = {
      ...preferences,
      preferred_mic_device: devices.micDevice,
      preferred_system_device: devices.systemDevice,
    };
    setPreferences(newPreferences);
    setSelectedDevices(devices);
    await savePreferences(newPreferences);
  };

  const handleOpenFolder = async () => {
    try {
      await invoke('open_recordings_folder');
    } catch (error) {
      console.error('Failed to open recordings folder:', error);
    }
  };

  const handleNotificationToggle = async (enabled: boolean) => {
    try {
      setShowRecordingNotification(enabled);
      const { Store } = await import('@tauri-apps/plugin-store');
      const store = await Store.load('preferences.json');
      await store.set('show_recording_notification', enabled);
      await store.save();
      toast.success('录音提醒偏好已保存');
    } catch (error) {
      console.error('Failed to save notification preference:', error);
      toast.error('保存偏好设置失败');
    }
  };

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        <div className="h-5 w-1/3 rounded bg-secondary" />
        <div className="h-28 rounded-2xl bg-secondary/70" />
        <div className="h-20 rounded-2xl bg-secondary/70" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Audio Devices (most frequently adjusted pre-recording setting) */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Mic className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-foreground">默认采集设备</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          选择常用麦克风与系统声音设备，开始会议录音时将自动使用。
        </p>

        {isRecording && (
          <p
            role="status"
            aria-live="polite"
            className="rounded-xl border border-warning/35 bg-warning/10 p-3 text-xs text-warning"
          >
            录音期间设备选择锁定，新连接设备不会自动替换当前设备，请停止录音后再修改。
          </p>
        )}

        <div className="rounded-2xl border border-border/70 bg-secondary/35 p-4">
          <DeviceSelection
            selectedDevices={{
              micDevice: preferences.preferred_mic_device,
              systemDevice: preferences.preferred_system_device,
            }}
            onDeviceChange={handleDeviceChange}
            disabled={saving || isRecording}
          />
        </div>
      </div>

      {/* 2. Audio Recording File Persistence */}
      <div className="space-y-3 border-t border-border/60 pt-6">
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-border/70 bg-card/55 p-4">
          <div className="flex items-start gap-2.5">
            <Save className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold text-foreground">自动保存会议录音</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                停止录音时保存原声音频（{preferences.file_format.toUpperCase()}），支持会后回听、重新转写与说话人区分
              </div>
            </div>
          </div>
          <Switch
            aria-label="保存会议录音"
            checked={preferences.auto_save}
            onCheckedChange={handleAutoSaveToggle}
            disabled={saving}
          />
        </div>

        {preferences.auto_save ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/65 bg-secondary/35 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-foreground">当前录音保存目录</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                {preferences.save_folder || '默认目录'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleOpenFolder()}
              className="focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-border/80 bg-card/80 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent/60"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              打开目录
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border border-warning/30 bg-warning/10 p-3.5 text-xs text-warning">
            录音保存已关闭。如需会后原声回听或自动区分说话人，建议开启「自动保存会议录音」。
          </div>
        )}
      </div>

      {/* 3. Recording Consent Reminder */}
      <div className="border-t border-border/60 pt-6">
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-border/70 bg-card/55 p-4">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <div className="text-sm font-semibold text-foreground">录音开始合规提醒</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                点击开始录音时在界面内提示告知参会者本次会议正在录音
              </div>
            </div>
          </div>
          <Switch
            aria-label="录音开始提醒"
            checked={showRecordingNotification}
            onCheckedChange={handleNotificationToggle}
          />
        </div>
      </div>
    </div>
  );
}
