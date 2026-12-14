'use client';

import * as React from 'react';
import { motion, useScroll, useSpring, useTransform } from 'framer-motion';
import { cn } from '@/lib/utils';
import { useTheme } from '@/contexts/ThemeContext';

/**
 * ScrollProgressBar
 * Driven by a scrollable container's scroll position, providing subtle
 * spatial awareness for long transcripts, summaries, settings, and onboarding.
 */
export function ScrollProgressBar({
  containerRef,
  className,
}: {
  containerRef: React.RefObject<HTMLElement>;
  className?: string;
}) {
  const { prefersReducedMotion } = useTheme();
  const { scrollYProgress } = useScroll({ container: containerRef });
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 260,
    damping: 34,
    mass: 0.25,
  });

  return (
    <div
      aria-hidden="true"
      className={cn('h-[2px] w-full overflow-hidden bg-border/40', className)}
    >
      <motion.div
        className="h-full origin-left bg-gradient-to-r from-primary/80 via-primary to-primary/70"
        style={{ scaleX: prefersReducedMotion ? scrollYProgress : smoothProgress }}
      />
    </div>
  );
}

/**
 * useScrolledContainer
 * Tracks whether a scroll container has been scrolled past a threshold so sticky
 * Liquid Glass headers smoothly intensify refraction and elevation.
 */
export function useScrolledContainer(
  containerRef: React.RefObject<HTMLElement>,
  threshold = 12
): boolean {
  const [scrolled, setScrolled] = React.useState(false);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onScroll = () => {
      const next = el.scrollTop > threshold;
      setScrolled((prev) => (prev === next ? prev : next));
    };
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [containerRef, threshold]);

  return scrolled;
}

/**
 * ScrollReveal
 * Purposeful scroll-driven reveal with automatic reduced-motion bypass.
 */
export function ScrollReveal({
  children,
  className,
  delay = 0,
  y = 18,
  scrollRoot,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  scrollRoot?: React.RefObject<HTMLElement>;
}) {
  const { prefersReducedMotion } = useTheme();

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2, root: scrollRoot }}
      transition={{ duration: 0.45, delay, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export interface StoryStep {
  number: string;
  title: string;
  subtitle: string;
  description: string;
  badge: string;
  icon: React.ReactNode;
}

/**
 * WorkflowStoryTimeline
 * Scroll-driven storytelling narrative that smoothly links vertical scroll progress
 * inside the parent scroll container to a luminous vertical progress rail and
 * staggered chapter reveals.
 */
export function WorkflowStoryTimeline({
  steps,
  scrollContainerRef,
  heading,
  subheading,
}: {
  steps: StoryStep[];
  scrollContainerRef?: React.RefObject<HTMLElement>;
  heading: string;
  subheading: string;
}) {
  const sectionRef = React.useRef<HTMLElement>(null);
  const { prefersReducedMotion } = useTheme();
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    container: scrollContainerRef,
    offset: ['start 85%', 'end 65%'],
  });
  const railScale = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 28,
    mass: 0.3,
  });
  const headerY = useTransform(scrollYProgress, [0, 0.35], prefersReducedMotion ? [0, 0] : [14, 0]);
  const headerOpacity = useTransform(scrollYProgress, [0, 0.25], prefersReducedMotion ? [1, 1] : [0.75, 1]);

  return (
    <section
      ref={sectionRef}
      aria-label={heading}
      className="relative py-8"
    >
      <motion.div
        style={{ y: headerY, opacity: headerOpacity }}
        className="mb-6 flex flex-col gap-1.5"
      >
        <span className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
          Workflow Story
        </span>
        <h2 className="text-xl font-semibold tracking-tight text-foreground">
          {heading}
        </h2>
        <p className="text-sm text-muted-foreground max-w-2xl">
          {subheading}
        </p>
      </motion.div>

      <div className="relative pl-7 md:pl-9">
        {/* Static track */}
        <div
          aria-hidden="true"
          className="absolute bottom-3 left-2.5 top-3 w-[2px] rounded-full bg-border/70 md:left-3.5"
        />
        {/* Scroll-driven active spine */}
        <motion.div
          aria-hidden="true"
          className="absolute bottom-3 left-2.5 top-3 w-[2px] origin-top rounded-full bg-gradient-to-b from-primary via-primary to-primary/40 md:left-3.5"
          style={{ scaleY: prefersReducedMotion ? 1 : railScale }}
        />

        <ol className="space-y-4">
          {steps.map((step, index) => (
            <li key={step.number} className="relative">
              <span
                aria-hidden="true"
                className="absolute -left-7 top-5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-primary bg-background text-[10px] font-bold text-primary shadow-sm md:-left-9 md:h-7 md:w-7 md:text-xs"
              >
                {step.number}
              </span>
              <ScrollReveal
                delay={index * 0.05}
                scrollRoot={scrollContainerRef}
                className="bento-tile p-4 md:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                      {step.icon}
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-foreground">
                          {step.title}
                        </h3>
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
                          {step.badge}
                        </span>
                      </div>
                      <p className="text-xs font-medium text-primary/90">
                        {step.subtitle}
                      </p>
                      <p className="text-sm leading-relaxed text-muted-foreground">
                        {step.description}
                      </p>
                    </div>
                  </div>
                </div>
              </ScrollReveal>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
