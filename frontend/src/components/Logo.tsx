'use client';

import React from 'react';
import { BrandMark } from './BrandMark';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog';
import { VisuallyHidden } from './ui/visually-hidden';
import { About } from './About';

interface LogoProps {
  isCollapsed: boolean;
}

const Logo = React.forwardRef<HTMLButtonElement, LogoProps>(({ isCollapsed }, ref) => {
  return (
    <Dialog aria-describedby={undefined}>
      {isCollapsed ? (
        <DialogTrigger asChild>
          <button
            ref={ref}
            type="button"
            className="focus-ring flex h-10 w-10 items-center justify-center rounded-xl transition-transform duration-150 hover:scale-105 active:scale-95"
            aria-label="关于生煎包"
            title="生煎包 · 关于"
          >
            <BrandMark className="h-9 w-9 shadow-sm" />
          </button>
        </DialogTrigger>
      ) : (
        <DialogTrigger asChild>
          <button
            ref={ref}
            type="button"
            className="focus-ring group flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-accent/60"
            aria-label="关于生煎包"
          >
            <BrandMark className="h-9 w-9 shrink-0 shadow-sm transition-transform duration-200 group-hover:scale-[1.03]" />
            <span className="min-w-0">
              <span className="block text-base font-semibold tracking-[0.14em] text-foreground">
                生煎包
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                小包记陪你，留住好会
              </span>
            </span>
          </button>
        </DialogTrigger>
      )}
      <DialogContent>
        <VisuallyHidden>
          <DialogTitle>关于生煎包</DialogTitle>
        </VisuallyHidden>
        <About />
      </DialogContent>
    </Dialog>
  );
});

Logo.displayName = 'Logo';

export default Logo;
