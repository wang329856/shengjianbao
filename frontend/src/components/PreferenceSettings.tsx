'use client';

import { useEffect, useRef, useState } from 'react';
import { Switch } from './ui/switch';
import { Bell, Eye, FlaskConical, FolderOpen, HardDrive, Info } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useConfig, NotificationSettings } from '@/contexts/ConfigContext';
import { AppearancePresetPanel } from '@/components/design-system/AppearancePresetPanel';
import { BentoCard, BentoGrid } from '@/components/design-system/BentoGrid';
import { Button } from '@/components/ui/button';
import { About } from '@/components/About';
import {
  BetaFeatureKey,
  BETA_FEATURE_DESCRIPTIONS,
  BETA_FEATURE_NAMES,
} from '@/types/betaFeatures';

interface PreferenceSettingsProps {
  highlightBeta?: boolean;
}

export function PreferenceSettings({ highlightBeta = false }: PreferenceSettingsProps) {
  const {
    notificationSettings,
    storageLocations,
    isLoadingPreferences,
    loadPreferences,
    updateNotificationSettings,
    showConfidenceIndicator,
    confidenceProblems: problems,
    toggleConfidenceIndicator,
    betaFeatures,
    toggleBetaFeature,
  } = useConfig();

  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean | null>(null);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [previousNotificationsEnabled, setPreviousNotificationsEnabled] = useState<boolean | null>(
    null
  );
  const betaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadPreferences();
  }, [loadPreferences]);

  useEffect(() => {
    if (highlightBeta && betaRef.current) {
      betaRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightBeta]);

  useEffect(() => {
    if (notificationSettings) {
      const enabled =
        notificationSettings.notification_preferences.show_recording_started &&
        notificationSettings.notification_preferences.show_recording_stopped;
      setNotificationsEnabled(enabled);
      if (isInitialLoad) {
        setPreviousNotificationsEnabled(enabled);
        setIsInitialLoad(false);
      }
    } else if (!isLoadingPreferences) {
      setNotificationsEnabled(true);
      if (isInitialLoad) {
        setPreviousNotificationsEnabled(true);
        setIsInitialLoad(false);
      }
    }
  }, [notificationSettings, isLoadingPreferences, isInitialLoad]);

  useEffect(() => {
    if (
      isInitialLoad ||
      notificationsEnabled === null ||
      notificationsEnabled === previousNotificationsEnabled
    ) {
      return;
    }
    if (!notificationSettings) return;
    const handleUpdateNotificationSettings = async () => {
      try {
        const updatedSettings: NotificationSettings = {
          ...notificationSettings,
          notification_preferences: {
            ...notificationSettings.notification_preferences,
            show_recording_started: notificationsEnabled,
            show_recording_stopped: notificationsEnabled,
          },
        };
        await updateNotificationSettings(updatedSettings);
        setPreviousNotificationsEnabled(notificationsEnabled);
      } catch (error) {
        console.error('Failed to update notification settings:', error);
      }
    };
    void handleUpdateNotificationSettings();
  }, [
    notificationsEnabled,
    notificationSettings,
    isInitialLoad,
    previousNotificationsEnabled,
    updateNotificationSettings,
  ]);

  const handleOpenFolder = async (folderType: 'database' | 'models' | 'recordings') => {
    try {
      switch (folderType) {
        case 'database':
          await invoke('open_database_folder');
          break;
        case 'models':
          await invoke('open_models_folder');
          break;
        case 'recordings':
          await invoke('open_recordings_folder');
          break;
      }
    } catch (error) {
      console.error(`Failed to open ${folderType} folder:`, error);
    }
  };

  const notificationsEnabledValue = notificationsEnabled ?? true;
  const featureOrder: BetaFeatureKey[] = ['importAndRetranscribe'];

  return (
    <div className="space-y-5">
      {/* Appearance Presets */}
      <BentoCard accentGlow className="p-6">
        <AppearancePresetPanel />
      </BentoCard>

      {/* Notifications & Display Preferences + Storage */}
      <BentoGrid>
        <BentoCard className="md:col-span-6 space-y-5 p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-foreground">系统桌面通知</h3>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                会议录音开始与结束时发送操作系统通知提醒
              </p>
            </div>
            <Switch
              aria-label="启用会议开始与结束通知"
              checked={notificationsEnabledValue}
              onCheckedChange={setNotificationsEnabled}
              disabled={isLoadingPreferences && notificationsEnabled === null}
            />
          </div>

          <div className="h-px bg-border/60" />

          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-primary" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-foreground">转写置信度提示</h3>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                正式段落时间旁显示圆点。绿 ≥80%，黄 ≥70%，橙 ≥40%，红低于 40%。灰色空心表示未评分，不代表识别错误。仅低分模式不显示未评分段落。
              </p>
            </div>
            <select aria-label="显示置信度" className="rounded border bg-background p-1 text-sm" value={!showConfidenceIndicator?'off':problems?'problems':'all'} onChange={event=>{
              const mode=event.target.value;
              toggleConfidenceIndicator(mode!=='off',mode==='problems');
            }}><option value="all">全部</option><option value="problems">仅低于 80%</option><option value="off">关闭</option></select>
          </div>
        </BentoCard>

        <BentoCard className="md:col-span-6 p-6">
          <div className="mb-3 flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-primary" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-foreground">本机数据与模型目录</h3>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
            所有会议记录、录音音频与离线模型均保存在本机，可一键打开目录进行备份或清理空间。
          </p>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-secondary/40 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">会议录音目录</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {storageLocations?.recordings || '正在加载…'}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleOpenFolder('recordings')}
                className="shrink-0 gap-1.5"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开
              </Button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-secondary/40 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">离线模型目录</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {storageLocations?.models || '正在加载…'}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleOpenFolder('models')}
                className="shrink-0 gap-1.5"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开
              </Button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border/65 bg-secondary/40 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">会议数据库目录</div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {storageLocations?.database || '正在加载…'}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleOpenFolder('database')}
                className="shrink-0 gap-1.5"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开
              </Button>
            </div>
          </div>
        </BentoCard>
      </BentoGrid>

      {/* Experimental / Beta Features (consolidated from standalone top-level tab) */}
      <div ref={betaRef}>
        <BentoCard
          className={`p-6 transition-all ${
            highlightBeta ? 'ring-2 ring-primary/50 border-primary/50' : ''
          }`}
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-primary" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-foreground">实验功能</h3>
            </div>
            <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-[11px] font-semibold text-warning">
              可随时开关
            </span>
          </div>

          <div className="space-y-3">
            {featureOrder.map((featureKey) => (
              <div
                key={featureKey}
                className="flex items-start justify-between gap-4 rounded-xl border border-border/65 bg-secondary/35 p-4"
              >
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-foreground">
                    {BETA_FEATURE_NAMES[featureKey]}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {BETA_FEATURE_DESCRIPTIONS[featureKey]}
                  </p>
                </div>
                <Switch
                  aria-label={BETA_FEATURE_NAMES[featureKey]}
                  checked={betaFeatures[featureKey]}
                  onCheckedChange={(checked) => toggleBetaFeature(featureKey, checked)}
                />
              </div>
            ))}
          </div>
        </BentoCard>
      </div>

      {/* About Section */}
      <BentoCard className="p-6">
        <div className="mb-2 flex items-center gap-2">
          <Info className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-foreground">关于生煎包</h3>
        </div>
        <About />
      </BentoCard>
    </div>
  );
}
