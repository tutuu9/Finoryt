'use client';
/**
 * Inside Telegram: signs in with the Mini App initData (server-validated, #55).
 * In a browser: email + password (Better Auth).
 */
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api, post } from '@/lib/api';

type TelegramWebApp = { initData: string; ready(): void; expand(): void };
declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const t = useTranslations('login');
  const [state, setState] = useState<'checking' | 'in' | 'out'>('checking');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const tg = window.Telegram?.WebApp;
      if (tg?.initData) document.documentElement.dataset.telegram = '1';
      tg?.ready();
      tg?.expand();
      try {
        await api('/api/v1/me');
        return setState('in');
      } catch {
        /* not signed in yet */
      }
      if (tg?.initData) {
        try {
          await post('/api/auth/sign-in/telegram', { initData: tg.initData });
          return setState('in');
        } catch {
          setError(t('telegramFailed'));
        }
      }
      setState('out');
    })();
  }, [t]);

  if (state === 'checking') return null;
  if (state === 'in') return <>{children}</>;

  const submit = async (form: FormData) => {
    setError(null);
    try {
      await post('/api/auth/sign-in/email', { email: form.get('email'), password: form.get('password') });
      setState('in');
    } catch {
      setError(t('failed'));
    }
  };

  return (
    <form action={submit} className="mt-10 space-y-3 rounded-xl bg-[var(--card)] p-5">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      <input name="email" type="email" required autoComplete="username" placeholder={t('email')} className="w-full rounded-md border border-[var(--muted)]/30 bg-transparent p-2" />
      <input name="password" type="password" required autoComplete="current-password" placeholder={t('password')} className="w-full rounded-md border border-[var(--muted)]/30 bg-transparent p-2" />
      {error && <p className="text-sm text-red-500">{error}</p>}
      <button className="w-full rounded-md bg-[var(--accent)] p-2 text-[var(--accent-fg)]">{t('submit')}</button>
    </form>
  );
}
