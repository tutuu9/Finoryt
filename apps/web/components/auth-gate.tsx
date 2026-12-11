'use client';
/**
 * Inside Telegram: signs in with the Mini App initData (server-validated, #55).
 * In a browser: email + password (Better Auth).
 * On a fresh instance with no users: first-run setup form (one-time token from the API log).
 */
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ApiError, api, post } from '@/lib/api';
import { MIN_PASSWORD_LENGTH, readSetupForm, setupErrorKey } from '@/lib/setup';

type TelegramWebApp = {
  initData: string;
  ready(): void;
  expand(): void;
  isVersionAtLeast?(version: string): boolean;
  BackButton?: {
    show(): void;
    hide(): void;
    onClick(handler: () => void): void;
    offClick(handler: () => void): void;
  };
};
declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const t = useTranslations('login');
  const [state, setState] = useState<'checking' | 'in' | 'out' | 'setup'>('checking');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const tg = window.Telegram?.WebApp;
      if (tg?.initData) {
        document.documentElement.dataset.telegram = '1';
        tg.ready();
        tg.expand();
      }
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
      try {
        const { required } = await api<{ required: boolean }>('/api/v1/setup');
        if (required) return setState('setup');
      } catch {
        /* older API or network error: fall back to the sign-in form */
      }
      setState('out');
    })();
  }, [t]);

  if (state === 'checking') return null;
  if (state === 'in') return <>{children}</>;
  if (state === 'setup') return <SetupForm onDone={() => setState('in')} onAlreadyDone={() => setState('out')} />;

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

const inputClass = 'w-full rounded-md border border-[var(--muted)]/30 bg-transparent p-2';

function SetupForm({ onDone, onAlreadyDone }: { onDone: () => void; onAlreadyDone: () => void }) {
  const t = useTranslations('setup');
  const [error, setError] = useState<string | null>(null);

  const submit = async (form: FormData) => {
    setError(null);
    const read = readSetupForm(form);
    if ('error' in read) return setError(t(`errors.${read.error}`));
    try {
      await post('/api/v1/setup', read.input);
    } catch (e) {
      const key = setupErrorKey(e instanceof ApiError ? e.code : '');
      if (key === 'alreadyDone') return onAlreadyDone(); // someone finished setup meanwhile: show sign-in
      return setError(t(`errors.${key}`));
    }
    try {
      await post('/api/auth/sign-in/email', { email: read.input.email, password: read.input.password });
      onDone();
    } catch {
      onAlreadyDone(); // the account exists; let the owner sign in normally
    }
  };

  return (
    <form action={submit} className="mt-10 space-y-3 rounded-xl bg-[var(--card)] p-5">
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      <p className="text-sm">{t('intro')}</p>
      <code className="block overflow-x-auto rounded bg-[var(--muted)]/10 p-2 text-xs">{t('tokenCommand')}</code>
      <input name="token" required autoComplete="off" spellCheck={false} placeholder={t('token')} className={inputClass} />
      <input name="name" required autoComplete="name" placeholder={t('name')} className={inputClass} />
      <input name="email" type="email" required autoComplete="username" placeholder={t('email')} className={inputClass} />
      <input name="password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" placeholder={t('password')} className={inputClass} />
      {error && <p className="text-sm text-red-500">{error}</p>}
      <button className="w-full rounded-md bg-[var(--accent)] p-2 text-[var(--accent-fg)]">{t('submit')}</button>
    </form>
  );
}
