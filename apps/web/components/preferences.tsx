'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  LOCALES,
  LOCALE_COOKIE,
  THEMES,
  THEME_COOKIE,
  themePreference,
  type Locale,
  type ThemePreference,
} from '@/lib/preferences';

const selectClass =
  'min-h-11 w-full rounded-md border border-[var(--muted)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-offset-2';

function savePreference(name: typeof LOCALE_COOKIE | typeof THEME_COOKIE, value: Locale | ThemePreference) {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function Preferences({ initialTheme }: { initialTheme: ThemePreference }) {
  const t = useTranslations('app');
  const locale = useLocale();
  const router = useRouter();
  const [language, setLanguage] = useState(locale);
  const [theme, setTheme] = useState(initialTheme);
  // The Telegram theme always applies inside the Mini App, so the picker is hidden there.
  const [inTelegram, setInTelegram] = useState(false);

  useEffect(() => {
    const tg = (window as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp;
    setInTelegram(Boolean(tg?.initData));
  }, []);

  const changeLanguage = (value: string) => {
    const nextLocale = LOCALES.find((supported) => supported === value);
    if (!nextLocale) return;
    setLanguage(nextLocale);
    savePreference(LOCALE_COOKIE, nextLocale);
    router.refresh();
  };

  const changeTheme = (value: string) => {
    const nextTheme = themePreference(value);
    setTheme(nextTheme);
    savePreference(THEME_COOKIE, nextTheme);
    document.documentElement.dataset.theme = nextTheme;
  };

  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:flex sm:justify-end">
      <label className="grid min-w-0 gap-1 text-xs font-medium text-[var(--muted)]">
        {t('language')}
        <select
          className={selectClass}
          value={language}
          onChange={(event) => changeLanguage(event.currentTarget.value)}
        >
          {LOCALES.map((option) => (
            <option key={option} value={option} lang={option}>
              {t(`locales.${option}`)}
            </option>
          ))}
        </select>
      </label>
      {!inTelegram && (
        <label className="grid min-w-0 gap-1 text-xs font-medium text-[var(--muted)]">
          {t('theme.label')}
          <select className={selectClass} value={theme} onChange={(event) => changeTheme(event.currentTarget.value)}>
            {THEMES.map((option) => (
              <option key={option} value={option}>
                {t(`theme.${option}`)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
