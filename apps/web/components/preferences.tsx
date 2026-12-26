'use client';

import { useEffect, useRef, useState } from 'react';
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
import { post } from '@/lib/api';
import { Field, input, secondary } from './ui';

function savePreference(name: typeof LOCALE_COOKIE | typeof THEME_COOKIE, value: Locale | ThemePreference) {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function Preferences({ initialTheme, signedIn }: { initialTheme: ThemePreference; signedIn: boolean }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const t = useTranslations('app');
  const locale = useLocale();
  const router = useRouter();
  const [language, setLanguage] = useState(locale);
  const [theme, setTheme] = useState(initialTheme);
  // The Telegram theme always applies inside the Mini App, so the picker is hidden there.
  const [inTelegram, setInTelegram] = useState(false);

  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    setInTelegram(Boolean(tg?.initData));
    const close = (event: Event) => {
      if (!menu.current?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        menu.current.querySelector('summary')?.focus();
      } else if (menu.current.contains(event.target as Node)) return;
      menu.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  const signOut = async () => {
    try {
      await post('/api/auth/sign-out');
    } finally {
      window.location.replace('/');
    }
  };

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
    <details ref={menu} className="relative ml-auto">
      <summary className="flex min-h-11 list-none items-center gap-2 rounded-lg px-2 text-sm font-medium text-muted transition-colors hover:text-fg [&::-webkit-details-marker]:hidden">
        <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          <path d="M3 6h8M15 6h2M3 14h2M9 14h8" strokeLinecap="round" />
          <circle cx="13" cy="6" r="2" />
          <circle cx="7" cy="14" r="2" />
        </svg>
        {t('settings')}
      </summary>
      <div className="absolute right-0 z-40 mt-1 w-60 space-y-3 rounded-xl border border-line bg-card p-4 shadow-lg shadow-fg/5">
        <Field label={t('language')}>
          <select className={input} value={language} onChange={(event) => changeLanguage(event.currentTarget.value)}>
            {LOCALES.map((option) => (
              <option key={option} value={option} lang={option}>
                {t(`locales.${option}`)}
              </option>
            ))}
          </select>
        </Field>
        {!inTelegram && (
          <Field label={t('theme.label')}>
            <select className={input} value={theme} onChange={(event) => changeTheme(event.currentTarget.value)}>
              {THEMES.map((option) => (
                <option key={option} value={option}>
                  {t(`theme.${option}`)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {signedIn && !inTelegram && (
          <button type="button" className={`${secondary} w-full`} onClick={() => void signOut()}>
            {t('signOut')}
          </button>
        )}
      </div>
    </details>
  );
}
