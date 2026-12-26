'use client';
import { useTranslations } from 'next-intl';
import type { FormEvent, ReactNode } from 'react';

const buttonBase =
  'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition active:translate-y-px disabled:pointer-events-none disabled:opacity-50';
export const button = `${buttonBase} bg-accent text-accent-fg hover:opacity-90`;
export const secondary = `${buttonBase} ring-1 ring-line ring-inset hover:bg-fg/5`;
export const danger = `${buttonBase} text-danger ring-1 ring-danger/40 ring-inset hover:bg-danger/10`;
export const link =
  'inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-50';
/** 16px text: iOS zooms the page when a smaller field gets focus. */
export const input =
  'block min-h-11 w-full min-w-0 rounded-lg border border-line bg-bg px-3 py-2 text-base transition-colors placeholder:text-muted hover:border-muted disabled:opacity-50';
export const card = 'rounded-2xl bg-card p-4 sm:p-5';
export const title = 'text-2xl font-semibold tracking-tight';
export const heading = 'mt-8 mb-2 text-base font-semibold';
export const note = 'text-xs leading-relaxed text-muted';
export const line = 'flex flex-wrap justify-between gap-x-3 gap-y-1 border-b border-line py-2.5 last:border-b-0';
/** Row that opens a <details>: the text, then a chevron. */
export const disclosure =
  'flex min-h-11 list-none items-center justify-between gap-3 rounded-sm py-2 text-sm font-medium transition-colors hover:text-accent [&::-webkit-details-marker]:hidden after:mr-1 after:size-2 after:shrink-0 after:-translate-y-0.5 after:rotate-45 after:border-r-2 after:border-b-2 after:border-muted after:content-[""] [details[open]>&]:after:translate-y-0.5 [details[open]>&]:after:-rotate-135';

/**
 * Submit handler for a form. React clears a form with an `action` even when the request fails, so the user would have
 * to type everything again. Here the form is cleared only when the action answers `true`. A second submit is ignored
 * while the first one is running, so that a double click does not add the same entry twice.
 */
export const submitForm =
  (action: (data: FormData) => Promise<unknown>) =>
  async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.ariaBusy === 'true') return;
    form.ariaBusy = 'true';
    try {
      if ((await action(new FormData(form))) === true) form.reset();
    } finally {
      form.ariaBusy = null;
    }
  };

export type Tone = 'ok' | 'warn' | 'danger' | 'neutral';
const badgeTone: Record<Tone, string> = {
  ok: 'bg-ok/12 text-ok',
  warn: 'bg-warn/12 text-warn',
  danger: 'bg-danger/12 text-danger',
  neutral: 'bg-fg/7 text-muted',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium wrap-normal ${badgeTone[tone]}`}>
      {children}
    </span>
  );
}

const noticeTone: Record<Tone, string> = {
  ok: 'border-ok bg-ok/8',
  warn: 'border-warn bg-warn/8',
  danger: 'border-danger bg-danger/8',
  neutral: 'border-muted bg-fg/4',
};

/** A message that belongs to the page. `role` is set only for messages that appear after an action. */
export function Notice({
  tone = 'warn',
  role,
  children,
}: {
  tone?: Tone;
  role?: 'alert' | 'status';
  children: ReactNode;
}) {
  return (
    <div role={role} className={`rounded-r-lg border-l-3 px-3 py-2 text-sm ${noticeTone[tone]}`}>
      {children}
    </div>
  );
}

export function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <label className={`grid min-w-0 content-start gap-1 text-sm ${className}`}>
      <span className="text-muted">{label}</span>
      {children}
    </label>
  );
}

/** Placeholder rows while a screen loads. */
export function Loading({ rows = 3 }: { rows?: number }) {
  const t = useTranslations('app');
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">{t('loading')}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="h-20 animate-pulse rounded-2xl bg-fg/6" />
      ))}
    </div>
  );
}

export function LoadError({ message, retry }: { message?: string; retry(): void }) {
  const t = useTranslations('app');
  return (
    <Notice tone="danger" role="alert">
      <p>{message ?? t('loadError')}</p>
      <button type="button" onClick={retry} className={link}>
        {t('retry')}
      </button>
    </Notice>
  );
}
