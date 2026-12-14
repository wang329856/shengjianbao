'use client';

import * as React from 'react';
import { Check, Palette, RotateCcw, Sparkles, Type, Waves } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import {
  FONT_SCALE_OPTIONS,
  GLASS_OPTIONS,
  MOTION_OPTIONS,
  THEME_PRESETS,
  ThemePresetMeta,
} from '@/lib/appearance';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';

function PresetPreviewSwatch({
  preset,
  selected,
}: {
  preset: ThemePresetMeta;
  selected: boolean;
}) {
  return (
    <div
      className="relative h-14 w-full overflow-hidden rounded-xl border p-2 transition-transform duration-200 group-hover:scale-[1.01]"
      style={{
        background: preset.swatches.canvas,
        borderColor: selected ? preset.swatches.accent : 'rgba(148,163,184,0.28)',
      }}
      aria-hidden="true"
    >
      <div className="flex h-full gap-1.5">
        <div
          className="h-full w-6 rounded-md border"
          style={{
            background: preset.swatches.surface,
            borderColor: 'rgba(148,163,184,0.22)',
          }}
        />
        <div
          className="flex flex-1 flex-col justify-between rounded-md border p-1.5"
          style={{
            background: preset.swatches.surface,
            borderColor: 'rgba(148,163,184,0.22)',
          }}
        >
          <div className="flex items-center gap-1">
            <span
              className="h-1.5 w-8 rounded-full"
              style={{ background: preset.swatches.ink, opacity: 0.72 }}
            />
            <span
              className="ml-auto h-2 w-2 rounded-full"
              style={{ background: preset.swatches.accent }}
            />
          </div>
          <div className="flex items-center gap-1">
            <span
              className="h-2.5 flex-1 rounded"
              style={{ background: preset.swatches.accentSoft }}
            />
            <span
              className="h-2.5 w-6 rounded"
              style={{ background: preset.swatches.accent }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * AppearancePresetPanel
 * Full Bento-style appearance and inclusivity configurator used in Settings
 * and optionally in Onboarding.
 */
export function AppearancePresetPanel({ compact = false }: { compact?: boolean }) {
  const { preferences, setTheme, setGlass, setMotion, setFontScale, resetAppearance } = useTheme();

  return (
    <section aria-label="外观主题与包容性设置" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Palette className="h-5 w-5 text-primary" aria-hidden="true" />
            外观主题预设
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            为不同光线与阅读场景切换液态玻璃主题，所有控件、转写与纪要编辑器即时同步。
          </p>
        </div>
        {!compact && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={resetAppearance}
            className="gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复默认
          </Button>
        )}
      </div>

      {/* Theme Preset Bento Cards */}
      <div
        role="radiogroup"
        aria-label="选择外观主题预设"
        className={cn(
          'grid gap-3',
          compact ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
        )}
      >
        {THEME_PRESETS.map((item) => {
          const selected = preferences.theme === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setTheme(item.id)}
              className={cn(
                'group focus-ring flex flex-col gap-2.5 rounded-2xl border p-3 text-left transition-all duration-200',
                selected
                  ? 'border-primary bg-accent/60 shadow-sm ring-1 ring-primary/30'
                  : 'border-border/70 bg-card/60 hover:border-primary/40 hover:bg-card/85'
              )}
            >
              <PresetPreviewSwatch preset={item} selected={selected} />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {item.name}
                    </span>
                    <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground">
                      {item.mode === 'dark' ? '深色' : '浅色'}
                    </span>
                  </div>
                  {!compact && (
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  )}
                </div>
                <span
                  className={cn(
                    'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                    selected
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background/60 text-transparent'
                  )}
                  aria-hidden="true"
                >
                  <Check className="h-3 w-3" />
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Surface / Motion / Font Scale Bento Row */}
      {!compact && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* Glass Intensity */}
          <div className="rounded-2xl border border-border/70 bg-card/55 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
              材质通透度
            </div>
            <div role="radiogroup" aria-label="材质通透度" className="space-y-1.5">
              {GLASS_OPTIONS.map((option) => {
                const active = preferences.glass === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setGlass(option.value)}
                    className={cn(
                      'focus-ring flex w-full flex-col rounded-xl border px-3 py-2 text-left transition-colors',
                      active
                        ? 'border-primary bg-accent/70 text-foreground'
                        : 'border-transparent bg-secondary/45 text-muted-foreground hover:bg-secondary/80 hover:text-foreground'
                    )}
                  >
                    <span className="text-xs font-semibold text-foreground">{option.label}</span>
                    <span className="mt-0.5 text-[11px] text-muted-foreground">
                      {option.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Motion Preference */}
          <div className="rounded-2xl border border-border/70 bg-card/55 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Waves className="h-4 w-4 text-primary" aria-hidden="true" />
              动效与反馈
            </div>
            <div role="radiogroup" aria-label="动效偏好" className="space-y-1.5">
              {MOTION_OPTIONS.map((option) => {
                const active = preferences.motion === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMotion(option.value)}
                    className={cn(
                      'focus-ring flex w-full flex-col rounded-xl border px-3 py-2 text-left transition-colors',
                      active
                        ? 'border-primary bg-accent/70 text-foreground'
                        : 'border-transparent bg-secondary/45 text-muted-foreground hover:bg-secondary/80 hover:text-foreground'
                    )}
                  >
                    <span className="text-xs font-semibold text-foreground">{option.label}</span>
                    <span className="mt-0.5 text-[11px] text-muted-foreground">
                      {option.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Font Scale */}
          <div className="rounded-2xl border border-border/70 bg-card/55 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Type className="h-4 w-4 text-primary" aria-hidden="true" />
              阅读字号
            </div>
            <div role="radiogroup" aria-label="阅读字号" className="space-y-1.5">
              {FONT_SCALE_OPTIONS.map((option) => {
                const active = preferences.fontScale === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setFontScale(option.value)}
                    className={cn(
                      'focus-ring flex w-full flex-col rounded-xl border px-3 py-2 text-left transition-colors',
                      active
                        ? 'border-primary bg-accent/70 text-foreground'
                        : 'border-transparent bg-secondary/45 text-muted-foreground hover:bg-secondary/80 hover:text-foreground'
                    )}
                  >
                    <span className="text-xs font-semibold text-foreground">{option.label}</span>
                    <span className="mt-0.5 text-[11px] text-muted-foreground">
                      {option.description}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * ThemeQuickSwitcher
 * Compact Liquid Glass popover trigger for instant theme & accessibility switching from the sidebar.
 */
export function ThemeQuickSwitcher({ collapsed = false }: { collapsed?: boolean }) {
  const { preferences, preset, setTheme, setGlass } = useTheme();
  const [open, setOpen] = React.useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`切换外观主题，当前：${preset.name}`}
          title={`外观主题：${preset.name}`}
          className={cn(
            'focus-ring flex items-center justify-center rounded-xl transition-all duration-150',
            collapsed
              ? 'h-10 w-10 text-muted-foreground hover:bg-accent/70 hover:text-accent-foreground'
              : 'w-full justify-between px-3 py-2 text-xs font-medium text-foreground bg-secondary/60 hover:bg-secondary border border-border/60'
          )}
        >
          <span className="flex items-center gap-2">
            <Palette className={collapsed ? 'h-5 w-5' : 'h-4 w-4 text-primary'} />
            {!collapsed && <span>外观 · {preset.name}</span>}
          </span>
          {!collapsed && (
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 rounded-full border border-white/60 shadow-sm"
              style={{ background: preset.swatches.accent }}
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={collapsed ? 'right' : 'top'}
        align="start"
        className="glass-dock w-72 rounded-2xl p-3.5 text-popover-foreground"
      >
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-semibold text-foreground">外观主题预设</span>
          <span className="text-[11px] text-muted-foreground">{preset.englishName}</span>
        </div>

        <div role="radiogroup" aria-label="快捷切换主题预设" className="space-y-1.5">
          {THEME_PRESETS.map((item) => {
            const active = preferences.theme === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setTheme(item.id)}
                className={cn(
                  'focus-ring flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors',
                  active
                    ? 'border-primary bg-accent/70'
                    : 'border-transparent hover:bg-secondary/70'
                )}
              >
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-border/60 shadow-inner"
                  style={{ background: item.swatches.canvas }}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ background: item.swatches.accent }}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-foreground">{item.name}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {item.mode === 'dark' ? '深色' : '浅色'}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">{item.description}</p>
                </div>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
              </button>
            );
          })}
        </div>

        <div className="mt-3 border-t border-border/60 pt-2.5">
          <span className="mb-1.5 block text-[11px] font-medium text-muted-foreground">
            材质通透度
          </span>
          <div className="grid grid-cols-3 gap-1">
            {GLASS_OPTIONS.map((opt) => {
              const active = preferences.glass === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setGlass(opt.value)}
                  className={cn(
                    'focus-ring rounded-lg px-2 py-1 text-[11px] font-medium transition-colors',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary/70 text-secondary-foreground hover:bg-secondary'
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
