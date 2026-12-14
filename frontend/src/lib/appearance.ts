export type ThemePresetId =
  | 'frost-daylight'
  | 'obsidian-glass'
  | 'warm-paper'
  | 'celadon-mist'
  | 'aurora-dusk';

export type GlassIntensity = 'standard' | 'subtle' | 'solid';
export type MotionPreference = 'system' | 'reduced';
export type FontScalePreference = 'standard' | 'comfortable';

export interface AppearancePreferences {
  theme: ThemePresetId;
  glass: GlassIntensity;
  motion: MotionPreference;
  fontScale: FontScalePreference;
}

export interface ThemePresetMeta {
  id: ThemePresetId;
  name: string;
  englishName: string;
  description: string;
  mode: 'light' | 'dark';
  swatches: {
    canvas: string;
    surface: string;
    accent: string;
    accentSoft: string;
    ink: string;
  };
}

export const APPEARANCE_STORAGE_KEY = 'shengjian.appearance.v1';

export const DEFAULT_APPEARANCE: AppearancePreferences = {
  theme: 'frost-daylight',
  glass: 'standard',
  motion: 'system',
  fontScale: 'standard',
};

export const THEME_PRESETS: readonly ThemePresetMeta[] = [
  {
    id: 'frost-daylight',
    name: '晴空琉璃',
    englishName: 'Frost Daylight',
    description: '清透浅色液态玻璃，适合白天专注记录与校对',
    mode: 'light',
    swatches: {
      canvas: '#eef3fb',
      surface: 'rgba(255, 255, 255, 0.78)',
      accent: '#2563eb',
      accentSoft: '#dbeafe',
      ink: '#0f172a',
    },
  },
  {
    id: 'obsidian-glass',
    name: '墨玉深空',
    englishName: 'Obsidian Glass',
    description: '深邃石墨半透质感，降低夜间长时间整理眼部疲劳',
    mode: 'dark',
    swatches: {
      canvas: '#0b101b',
      surface: 'rgba(23, 30, 46, 0.78)',
      accent: '#38bdf8',
      accentSoft: '#162842',
      ink: '#f1f5f9',
    },
  },
  {
    id: 'warm-paper',
    name: '纸笺暖阳',
    englishName: 'Warm Paper',
    description: '温润宣纸米白色调，贴近纸质笔记的柔和长文阅读体验',
    mode: 'light',
    swatches: {
      canvas: '#f6f1e7',
      surface: 'rgba(255, 252, 245, 0.82)',
      accent: '#c2410c',
      accentSoft: '#ffedd5',
      ink: '#292118',
    },
  },
  {
    id: 'celadon-mist',
    name: '青瓷微光',
    englishName: 'Celadon Mist',
    description: '淡雅天青雾面琉璃，为会议与访谈营造静谧秩序感',
    mode: 'light',
    swatches: {
      canvas: '#ebf5f2',
      surface: 'rgba(249, 254, 252, 0.8)',
      accent: '#0f766e',
      accentSoft: '#ccfbf1',
      ink: '#0f2926',
    },
  },
  {
    id: 'aurora-dusk',
    name: '暮紫极光',
    englishName: 'Aurora Dusk',
    description: '微光暗夜星云层次，柔紫极光折射呈现层次通透感',
    mode: 'dark',
    swatches: {
      canvas: '#120e1f',
      surface: 'rgba(30, 24, 52, 0.78)',
      accent: '#a78bfa',
      accentSoft: '#2d2152',
      ink: '#f5f3ff',
    },
  },
] as const;

export const GLASS_OPTIONS: readonly {
  value: GlassIntensity;
  label: string;
  description: string;
}[] = [
  { value: 'standard', label: '液态琉璃', description: '高通透毛玻璃与高光折射边缘' },
  { value: 'subtle', label: '柔和雾面', description: '轻度半透明，平衡层次与可读性' },
  { value: 'solid', label: '实体高对比', description: '纯实底高对比，适合强光与无障碍阅读' },
];

export const MOTION_OPTIONS: readonly {
  value: MotionPreference;
  label: string;
  description: string;
}[] = [
  { value: 'system', label: '跟随系统', description: '默认启用有目的弹簧动效，自动尊重系统减弱动画设置' },
  { value: 'reduced', label: '减弱动效', description: '关闭视差与位移动画，仅保留温和的状态切换' },
];

export const FONT_SCALE_OPTIONS: readonly {
  value: FontScalePreference;
  label: string;
  description: string;
}[] = [
  { value: 'standard', label: '标准密度', description: '适合桌面同屏浏览大段转写与纪要' },
  { value: 'comfortable', label: '舒适大字', description: '略微放大正文与行距，减轻阅读负担' },
];

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return typeof value === 'string' && THEME_PRESETS.some((preset) => preset.id === value);
}

export function isGlassIntensity(value: unknown): value is GlassIntensity {
  return value === 'standard' || value === 'subtle' || value === 'solid';
}

export function isMotionPreference(value: unknown): value is MotionPreference {
  return value === 'system' || value === 'reduced';
}

export function isFontScalePreference(value: unknown): value is FontScalePreference {
  return value === 'standard' || value === 'comfortable';
}

export function getThemePresetMeta(id: ThemePresetId): ThemePresetMeta {
  return THEME_PRESETS.find((preset) => preset.id === id) ?? THEME_PRESETS[0];
}

export function isDarkTheme(id: ThemePresetId): boolean {
  return getThemePresetMeta(id).mode === 'dark';
}

export function parseAppearancePreferences(raw: string | null | undefined): AppearancePreferences {
  if (!raw) return DEFAULT_APPEARANCE;
  try {
    const parsed = JSON.parse(raw) as Partial<AppearancePreferences> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_APPEARANCE;
    return {
      theme: isThemePresetId(parsed.theme) ? parsed.theme : DEFAULT_APPEARANCE.theme,
      glass: isGlassIntensity(parsed.glass) ? parsed.glass : DEFAULT_APPEARANCE.glass,
      motion: isMotionPreference(parsed.motion) ? parsed.motion : DEFAULT_APPEARANCE.motion,
      fontScale: isFontScalePreference(parsed.fontScale)
        ? parsed.fontScale
        : DEFAULT_APPEARANCE.fontScale,
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function loadAppearancePreferences(): AppearancePreferences {
  if (typeof window === 'undefined') return DEFAULT_APPEARANCE;
  try {
    return parseAppearancePreferences(window.localStorage.getItem(APPEARANCE_STORAGE_KEY));
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearancePreferences(preferences: AppearancePreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Ignore storage quota or private mode failures.
  }
}

export function applyAppearanceToDocument(
  preferences: AppearancePreferences,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined
): void {
  if (!doc) return;
  const root = doc.documentElement;
  const dark = isDarkTheme(preferences.theme);
  root.dataset.theme = preferences.theme;
  root.dataset.glass = preferences.glass;
  root.dataset.motion = preferences.motion;
  root.dataset.fontScale = preferences.fontScale;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}
