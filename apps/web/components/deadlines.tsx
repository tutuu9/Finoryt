'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/lib/api';

interface CalendarEvent {
  kind: 'DOWNLOAD_STATEMENTS' | 'REVIEW_OPERATIONS' | 'FILING_OPENS' | 'FILING_DEADLINE' | 'PAYMENT_DEADLINE';
  date: string;
  verified: boolean;
}

export function Deadlines({ year }: { year: number }) {
  const t = useTranslations('calendar');
  const locale = useLocale();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  useEffect(() => {
    void api<CalendarEvent[]>(`/api/v1/calendar?year=${year}`).then(setEvents);
  }, [year]);
  if (events.length === 0) return null;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <section className="rounded-xl bg-[var(--card)] p-3 text-sm">
      <h2 className="mb-2 font-medium">{t('title')}</h2>
      <ul className="space-y-1">
        {events.map((e) => (
          <li key={e.kind} className={`flex justify-between gap-3 ${e.date < today ? 'text-[var(--muted)] line-through' : ''}`}>
            <span>{t(e.kind)}{!e.verified && <span title={t('unverified')}> *</span>}</span>
            <span className="tabular-nums">{new Date(`${e.date}T12:00:00Z`).toLocaleDateString(locale)}</span>
          </li>
        ))}
      </ul>
      {events.some((e) => !e.verified) && <p className="mt-2 text-xs text-[var(--muted)]">* {t('unverified')}</p>}
    </section>
  );
}
