'use client';

import React from 'react';
import { Info as InfoIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog';
import { VisuallyHidden } from './ui/visually-hidden';
import { About } from './About';

interface InfoProps {
  isCollapsed: boolean;
}

const Info = React.forwardRef<HTMLButtonElement, InfoProps>(({ isCollapsed }, ref) => {
  return (
    <Dialog aria-describedby={undefined}>
      <DialogTrigger asChild>
        <button
          ref={ref}
          type="button"
          className={`focus-ring flex items-center justify-center rounded-xl transition-colors ${
            isCollapsed
              ? 'h-10 w-10 text-muted-foreground hover:bg-accent/70 hover:text-accent-foreground'
              : 'w-full justify-start gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-secondary/80 hover:text-foreground'
          }`}
          title="关于生煎包"
          aria-label="关于生煎包"
        >
          <InfoIcon className={isCollapsed ? 'h-5 w-5' : 'h-4 w-4'} aria-hidden="true" />
          {!isCollapsed && <span>关于生煎包</span>}
        </button>
      </DialogTrigger>
      <DialogContent>
        <VisuallyHidden>
          <DialogTitle>关于生煎包</DialogTitle>
        </VisuallyHidden>
        <About />
      </DialogContent>
    </Dialog>
  );
});

Info.displayName = 'About';

export default Info;
