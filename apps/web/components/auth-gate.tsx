'use client';
/**
 * Inside Telegram: signs in with the Mini App initData (server-validated, #55).
 * In a browser: email + password (Better Auth).
 * On a fresh instance with no users: first-run setup form (one-time token from the API log).
 */
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ApiError, api, post, SESSION_ENDED } from '@/lib/api';
import { MIN_PASSWORD_LENGTH, readSetupForm, setupErrorKey } from '@/lib/setup';
import { button, card, Field, input, Loading, Notice, submitForm, title } from './ui';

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

type State = 'checking' | 'in' | 'out' | 'setup';

export function useSession() {
  const t = useTranslations('login');
  const [state, setState] = useState<State>('checking');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const signIn = async () => {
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
    };
    // Several requests can be refused at the same moment: one new sign-in is enough for all of them.
    let checking = false;
    const check = () => {
      if (checking) return;
      checking = true;
      void signIn().finally(() => {
        checking = false;
      });
    };
    check();
    window.addEventListener(SESSION_ENDED, check);
    return () => window.removeEventListener(SESSION_ENDED, check);
  }, [t]);

  return { state, setState, error };
}

/** The screen shown instead of the page until someone signs in. */
export function AuthScreen({ state, setState, error }: ReturnType<typeof useSession>) {
  if (state === 'checking') return <Loading />;
  if (state === 'setup') return <SetupForm onDone={() => setState('in')} onAlreadyDone={() => setState('out')} />;
  return <SignInForm initialError={error} onDone={() => setState('in')} />;
}

const form = `${card} mx-auto mt-4 max-w-md space-y-4 sm:mt-12`;

function SignInForm({ initialError, onDone }: { initialError: string | null; onDone(): void }) {
  const t = useTranslations('login');
  const [error, setError] = useState(initialError);

  const submit = async (data: FormData) => {
    setError(null);
    try {
      await post('/api/auth/sign-in/email', { email: data.get('email'), password: data.get('password') });
      onDone();
    } catch (e) {
      setError(t(e instanceof ApiError && e.status === 429 ? 'tooMany' : 'failed'));
    }
  };

  return (
    <form onSubmit={submitForm(submit)} className={form}>
      <h1 className={title}>{t('title')}</h1>
      <Field label={t('email')}>
        <input name="email" type="email" required autoComplete="username" className={input} />
      </Field>
      <Field label={t('password')}>
        <input name="password" type="password" required autoComplete="current-password" className={input} />
      </Field>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button className={`${button} w-full`}>{t('submit')}</button>
    </form>
  );
}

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
    <form onSubmit={submitForm(submit)} className={form}>
      <h1 className={title}>{t('title')}</h1>
      <p className="text-sm">{t('intro')}</p>
      <code className="block overflow-x-auto rounded-lg bg-fg/6 p-3 text-xs">{t('tokenCommand')}</code>
      <Field label={t('token')}>
        <input name="token" required autoComplete="off" spellCheck={false} className={input} />
      </Field>
      <Field label={t('name')}>
        <input name="name" required autoComplete="name" className={input} />
      </Field>
      <Field label={t('email')}>
        <input name="email" type="email" required autoComplete="username" className={input} />
      </Field>
      <Field label={t('password')}>
        <input
          name="password"
          type="password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="new-password"
          className={input}
        />
      </Field>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button className={`${button} w-full`}>{t('submit')}</button>
    </form>
  );
}
