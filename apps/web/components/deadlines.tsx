'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/lib/api';
import { calendarIcs } from '@/lib/calendar-ics';

interface CalendarEvent {
  kind: 'DOWNLOAD_STATEMENTS' | 'REVIEW_OPERATIONS' | 'FILING_OPENS' | 'FILING_DEADLINE' | 'PAYMENT_DEADLINE';
  date: string;
  verified: boolean;
}

const warsawDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' });

export function Deadlines({ year }: { year: number }) {
  const t = useTranslations('calendar');
  const locale = useLocale();
  const [calendar, setCalendar] = useState<{ year: number; events: CalendarEvent[] }>();
  useEffect(() => {
    const request = new AbortController();
    void api<CalendarEvent[]>(`/api/v1/calendar?year=${year}`, { signal: request.signal }).then(
      (events) => {
        if (!request.signal.aborted) setCalendar({ year, events });
      },
      () => undefined,
    );
    return () => request.abort();
  }, [year]);
  if (calendar?.year !== year || calendar.events.length === 0) return null;

  const { events } = calendar;
  const today = warsawDate.format(new Date());

  const download = () => {
    const entries = events.map(({ kind, date, verified }) => ({
      kind,
      date,
      title: `PIT-38 ${year} — ${t(kind)}`,
      unverifiedNote: verified ? undefined : t('unverified'),
    }));
    const content = calendarIcs(year, entries);
    const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `finoryt-pit-38-${year}.ics`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="rounded-xl bg-[var(--card)] p-3 text-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="font-medium">{t('title')}</h2>
        <button
          className="min-h-11 rounded-md border border-[var(--muted)] bg-[var(--bg)] px-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 active:bg-[var(--card)]"
          type="button"
          onClick={download}
        >
          {t('downloadIcs')}
        </button>
      </div>
      <ul className="space-y-1">
        {events.map((e) => (
          <li key={e.kind} className={`flex justify-between gap-3 ${e.date < today ? 'text-[var(--muted)] line-through' : ''}`}>
            <span>{t(e.kind)}{!e.verified && <span title={t('unverified')}> *</span>}</span>
            <time className="shrink-0 tabular-nums" dateTime={e.date}>
              {new Date(`${e.date}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC' })}
            </time>
          </li>
        ))}
      </ul>
      {events.some((e) => !e.verified) && <p className="mt-2 text-xs text-[var(--muted)]">* {t('unverified')}</p>}
    </section>
  );
}
