'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import {
  AppearancePreferences,
  DEFAULT_APPEARANCE,
  FontScalePreference,
  GlassIntensity,
  MotionPreference,
  ThemePresetId,
  ThemePresetMeta,
  applyAppearanceToDocument,
  getThemePresetMeta,
  isDarkTheme,
  loadAppearancePreferences,
  saveAppearancePreferences,
} from '@/lib/appearance';

interface ThemeContextValue {
  preferences: AppearancePreferences;
  preset: ThemePresetMeta;
  isDark: boolean;
  prefersReducedMotion: boolean;
  setTheme: (theme: ThemePresetId) => void;
  setGlass: (glass: GlassIntensity) => void;
  setMotion: (motion: MotionPreference) => void;
  setFontScale: (fontScale: FontScalePreference) => void;
  resetAppearance: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preferences, setPreferences] = useState<AppearancePreferences>(DEFAULT_APPEARANCE);
  const [systemReducedMotion, setSystemReducedMotion] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const stored = loadAppearancePreferences();
    setPreferences(stored);
    applyAppearanceToDocument(stored);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    applyAppearanceToDocument(preferences);
    saveAppearancePreferences(preferences);
  }, [preferences, hydrated]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setSystemReducedMotion(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const setTheme = useCallback((theme: ThemePresetId) => {
    setPreferences((prev) => ({ ...prev, theme }));
  }, []);
  const setGlass = useCallback((glass: GlassIntensity) => {
    setPreferences((prev) => ({ ...prev, glass }));
  }, []);
  const setMotion = useCallback((motion: MotionPreference) => {
    setPreferences((prev) => ({ ...prev, motion }));
  }, []);
  const setFontScale = useCallback((fontScale: FontScalePreference) => {
    setPreferences((prev) => ({ ...prev, fontScale }));
  }, []);
  const resetAppearance = useCallback(() => {
    setPreferences(DEFAULT_APPEARANCE);
  }, []);

  const prefersReducedMotion = preferences.motion === 'reduced' || systemReducedMotion;
  const preset = useMemo(() => getThemePresetMeta(preferences.theme), [preferences.theme]);
  const isDark = useMemo(() => isDarkTheme(preferences.theme), [preferences.theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preferences,
      preset,
      isDark,
      prefersReducedMotion,
      setTheme,
      setGlass,
      setMotion,
      setFontScale,
      resetAppearance,
    }),
    [preferences, preset, isDark, prefersReducedMotion, setTheme, setGlass, setMotion, setFontScale, resetAppearance]
  );

  return (
    <ThemeContext.Provider value={value}>
      <MotionConfig reducedMotion={preferences.motion === 'reduced' ? 'always' : 'user'}>
        {children}
      </MotionConfig>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      preferences: DEFAULT_APPEARANCE,
      preset: getThemePresetMeta(DEFAULT_APPEARANCE.theme),
      isDark: false,
      prefersReducedMotion: false,
      setTheme: () => {},
      setGlass: () => {},
      setMotion: () => {},
      setFontScale: () => {},
      resetAppearance: () => {},
    };
  }
  return ctx;
}
