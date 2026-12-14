'use client';

import { Check } from 'lucide-react';

interface ModelSourcePickerProps {
  value: string;
  options: { value: string; label: string; detail: string }[];
  onChange(value: string): void;
  label: string;
}

export function ModelSourcePicker({
  value,
  options,
  onChange,
  label,
}: ModelSourcePickerProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`grid grid-cols-1 gap-2.5 ${
        options.length >= 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'
      }`}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`focus-ring relative min-w-0 rounded-2xl border p-3.5 text-left transition-all duration-150 ${
              selected
                ? 'border-primary bg-accent/70 text-foreground shadow-sm ring-1 ring-primary/25'
                : 'border-border/70 bg-card/55 text-foreground hover:border-primary/40 hover:bg-card/85'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="block text-sm font-semibold text-foreground">{option.label}</span>
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                  selected
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background/60 text-transparent'
                }`}
              >
                <Check className="h-2.5 w-2.5" />
              </span>
            </div>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              {option.detail}
            </span>
          </button>
        );
      })}
    </div>
  );
}
