'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type GlassVariant = 'surface' | 'panel' | 'dock' | 'subtle' | 'header';

interface GlassSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: GlassVariant;
  scrolled?: boolean;
}

const VARIANT_CLASSES: Record<GlassVariant, string> = {
  surface: 'glass-surface',
  panel: 'glass-panel',
  dock: 'glass-dock',
  subtle: 'glass-subtle',
  header: 'glass-header',
};

export const GlassSurface = React.forwardRef<HTMLDivElement, GlassSurfaceProps>(
  ({ variant = 'surface', scrolled = false, className, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          VARIANT_CLASSES[variant],
          variant === 'header' && scrolled && 'glass-header-scrolled',
          className
        )}
        {...props}
      />
    );
  }
);

GlassSurface.displayName = 'GlassSurface';
