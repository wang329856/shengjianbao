import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_APPEARANCE,
  THEME_PRESETS,
  applyAppearanceToDocument,
  getThemePresetMeta,
  isDarkTheme,
  parseAppearancePreferences,
} from '../../src/lib/appearance';

describe('appearance theme presets', () => {
  test('provides five distinct presets covering light and dark modes', () => {
    expect(THEME_PRESETS.length).toBe(5);
    const ids = new Set(THEME_PRESETS.map((preset) => preset.id));
    expect(ids.size).toBe(5);
    expect(THEME_PRESETS.some((preset) => preset.mode === 'light')).toBe(true);
    expect(THEME_PRESETS.some((preset) => preset.mode === 'dark')).toBe(true);
  });

  test('identifies dark themes accurately', () => {
    expect(isDarkTheme('frost-daylight')).toBe(false);
    expect(isDarkTheme('warm-paper')).toBe(false);
    expect(isDarkTheme('celadon-mist')).toBe(false);
    expect(isDarkTheme('obsidian-glass')).toBe(true);
    expect(isDarkTheme('aurora-dusk')).toBe(true);
  });

  test('parses valid preferences and safely falls back on invalid data', () => {
    expect(parseAppearancePreferences(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearancePreferences('not-json')).toEqual(DEFAULT_APPEARANCE);
    expect(
      parseAppearancePreferences(
        JSON.stringify({
          theme: 'aurora-dusk',
          glass: 'solid',
          motion: 'reduced',
          fontScale: 'comfortable',
        })
      )
    ).toEqual({
      theme: 'aurora-dusk',
      glass: 'solid',
      motion: 'reduced',
      fontScale: 'comfortable',
    });

    expect(
      parseAppearancePreferences(
        JSON.stringify({
          theme: 'unknown-theme',
          glass: 'invalid',
          motion: 'reduced',
          fontScale: 'unknown',
        })
      )
    ).toEqual({
      ...DEFAULT_APPEARANCE,
      motion: 'reduced',
    });
  });

  test('applies dataset attributes, dark class, and colorScheme to documentElement', () => {
    const classes = new Set<string>();
    const fakeDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: { colorScheme: '' },
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force) classes.add(name);
            else classes.delete(name);
            return classes.has(name);
          },
        },
      },
    } as unknown as Document;

    applyAppearanceToDocument(
      {
        theme: 'obsidian-glass',
        glass: 'subtle',
        motion: 'reduced',
        fontScale: 'comfortable',
      },
      fakeDoc
    );

    expect(fakeDoc.documentElement.dataset.theme).toBe('obsidian-glass');
    expect(fakeDoc.documentElement.dataset.glass).toBe('subtle');
    expect(fakeDoc.documentElement.dataset.motion).toBe('reduced');
    expect(fakeDoc.documentElement.dataset.fontScale).toBe('comfortable');
    expect(classes.has('dark')).toBe(true);
    expect(fakeDoc.documentElement.style.colorScheme).toBe('dark');

    applyAppearanceToDocument(
      {
        theme: 'warm-paper',
        glass: 'standard',
        motion: 'system',
        fontScale: 'standard',
      },
      fakeDoc
    );

    expect(fakeDoc.documentElement.dataset.theme).toBe('warm-paper');
    expect(classes.has('dark')).toBe(false);
    expect(fakeDoc.documentElement.style.colorScheme).toBe('light');
    expect(getThemePresetMeta('warm-paper').name).toBe('纸笺暖阳');
  });
});
