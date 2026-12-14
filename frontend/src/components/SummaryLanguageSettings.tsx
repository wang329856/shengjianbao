'use client';

import { useState } from 'react';
import { Globe, Pin } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { LanguagePickerPopover } from '@/components/LanguagePickerPopover';
import { useRecentLanguages } from '@/hooks/useRecentLanguages';
import { labelForCode } from '@/lib/summary-languages';
import { BentoCard } from '@/components/design-system/BentoGrid';

export function SummaryLanguageSettings() {
  const { recents, pinned, addRecent, removeRecent, setPinned } = useRecentLanguages();
  const [pickerOpen, setPickerOpen] = useState(false);

  const togglePin = (code: string) => {
    setPinned(pinned === code ? null : code);
  };

  return (
    <BentoCard className="relative p-5 sm:p-6">
      <div className="mb-1.5 flex items-center gap-2">
        <Globe size={16} className="text-primary" aria-hidden="true" />
        <h3 className="text-sm font-semibold text-foreground">默认纪要语言</h3>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        设置新会议的默认纪要语言。未固定的语言仍可快捷切换；自动模式将跟随会议转写语言。
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {recents.map((code) => {
          const isPinned = pinned === code;
          return (
            <span
              key={code}
              className={`inline-flex items-center overflow-hidden rounded-full border text-xs font-medium ${
                isPinned
                  ? 'border-primary/40 bg-accent/80 text-primary'
                  : 'border-border/70 bg-secondary/65 text-foreground'
              }`}
            >
              <button
                type="button"
                aria-label={
                  isPinned
                    ? `取消默认语言：${labelForCode(code)}`
                    : `设为默认语言：${labelForCode(code)}`
                }
                aria-pressed={isPinned}
                title={isPinned ? '取消默认语言' : '设为默认语言'}
                onClick={() => togglePin(code)}
                className="flex items-center gap-1.5 py-1.5 pl-3 pr-2 transition-opacity hover:opacity-85"
              >
                <Pin
                  size={13}
                  className={isPinned ? 'text-primary' : 'text-muted-foreground'}
                  fill={isPinned ? 'currentColor' : 'none'}
                />
                {labelForCode(code)}
              </button>
              <button
                type="button"
                aria-label={`移除 ${labelForCode(code)}`}
                onClick={() => removeRecent(code)}
                className="py-1.5 pl-0.5 pr-2.5 leading-none text-muted-foreground hover:text-destructive"
              >
                ×
              </button>
            </span>
          );
        })}

        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={recents.length >= 5}
              className="focus-ring inline-flex items-center gap-1 rounded-full border border-dashed border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              ＋ 添加语言
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-auto border-0 bg-transparent p-0 shadow-none">
            <LanguagePickerPopover
              mode="settings"
              value={null}
              onChange={(code) => {
                if (code) addRecent(code);
                setPickerOpen(false);
              }}
              onClose={() => setPickerOpen(false)}
            />
          </PopoverContent>
        </Popover>
      </div>

      <p className="mt-3 text-[11px] text-muted-foreground">
        {pinned
          ? `当前默认：${labelForCode(pinned)}，再次点击可取消。最多保留 5 个快捷语言。`
          : '点击语言可设为默认，最多保留 5 个快捷语言选项。'}
      </p>
    </BentoCard>
  );
}
