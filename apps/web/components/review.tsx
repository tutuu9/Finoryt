'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { BackLink } from './back-link';
import { Decision } from './decision';
import { EventLoadError, EventNavigation, useEventPage } from './event-pages';

export function Review({ year, initialPage }: { year: number; initialPage: number }) {
  const t = useTranslations('review');
  const summary = useTranslations('summary');
  const [page, setPage] = useState(initialPage);
  const { data, pages, failed, refresh } = useEventPage(`/api/v1/review?year=${year}`, page, setPage);

  return (
    <section className="space-y-3">
      <BackLink href={`/?year=${year}`}>{t('back')}</BackLink>
      <h1 className="text-xl font-semibold">
        {t('title')} · {year}
      </h1>
      {failed && <EventLoadError retry={refresh} />}
      {data && (
        <p role="status" className="text-sm text-[var(--muted)]">
          {data.total ? summary('review', { count: data.total }) : t('empty')}
        </p>
      )}
      {data?.items.map((e) => (
        <article key={e.id} className="space-y-1 rounded-xl bg-[var(--card)] p-3 wrap-anywhere">
          <div className="flex flex-wrap justify-between gap-1 text-sm">
            <span className="font-medium">
              {e.type}
              {e.channel ? ` · ${e.channel}` : ''}
            </span>
            <span className="text-[var(--muted)]">
              {e.localDate} · {e.accountLabel}
            </span>
          </div>
          <p className="text-sm tabular-nums">{e.legs.map((l) => `${l.role} ${l.quantity} ${l.asset}`).join(' · ')}</p>
          <Link
            href={`/operations/detail?id=${encodeURIComponent(e.id)}&reviewPage=${page}`}
            className="inline-flex min-h-11 items-center text-sm text-[var(--accent)]"
          >
            {t('details')} →
          </Link>
          <ul className="list-disc pl-5 text-xs text-[var(--muted)]">
            {e.classification?.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
          <Decision id={e.id} onDone={refresh} />
        </article>
      ))}
      <EventNavigation page={page} pages={pages} setPage={setPage} />
    </section>
  );
}
