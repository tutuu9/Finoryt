export const LOCALES = ['pl', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const THEMES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEMES)[number];

export const LOCALE_COOKIE = 'locale';
export const THEME_COOKIE = 'theme';

export function themePreference(value?: string): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}
