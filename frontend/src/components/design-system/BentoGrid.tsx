'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export function BentoGrid({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('grid grid-cols-1 gap-4 md:grid-cols-12', className)}
      {...props}
    />
  );
}

interface BentoCardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  accentGlow?: boolean;
}

export const BentoCard = React.forwardRef<HTMLDivElement, BentoCardProps>(
  ({ interactive = false, accentGlow = false, className, children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          'bento-tile p-5',
          interactive && 'bento-tile-interactive cursor-pointer',
          className
        )}
        {...props}
      >
        {accentGlow && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -top-14 h-40 w-40 rounded-full bg-primary/15 blur-3xl"
          />
        )}
        <div className="relative z-10 h-full">{children}</div>
      </div>
    );
  }
);

BentoCard.displayName = 'BentoCard';
