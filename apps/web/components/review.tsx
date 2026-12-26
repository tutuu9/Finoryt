'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatLegs } from '@/lib/codes';
import { formatDay } from '@/lib/format';
import { BackLink } from './back-link';
import { Decision } from './decision';
import { EventLoadError, EventNavigation, useEventPage } from './event-pages';
import { card, link, Loading, title } from './ui';
import { useCode } from './use-code';

export function Review({ year, initialPage }: { year: number; initialPage: number }) {
  const t = useTranslations('review');
  const summary = useTranslations('summary');
  const operations = useTranslations('operations');
  const locale = useLocale();
  const code = useCode();
  const [page, setPage] = useState(initialPage);
  const { data, pages, failed, refresh } = useEventPage(`/api/v1/review?year=${year}`, page, setPage);

  return (
    <section className="max-w-3xl space-y-4">
      <div>
        <BackLink href={`/?year=${year}`}>PIT-38</BackLink>
        <h1 className={title}>
          {t('title')} · {year}
        </h1>
        {data && (
          <p role="status" className="mt-1 text-sm text-muted">
            {data.total ? summary('review', { count: data.total }) : t('empty')}
          </p>
        )}
      </div>
      {failed && <EventLoadError retry={refresh} />}
      {!data && !failed && <Loading />}
      {data?.items.map((e) => (
        <article key={e.id} className={`${card} space-y-2 wrap-anywhere`}>
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <h2 className="font-semibold">
              {code('type', e.type)}
              {e.channel ? ` · ${e.channel}` : ''}
            </h2>
            <Link href={`/operations/detail?id=${encodeURIComponent(e.id)}&reviewPage=${page}`} className={link}>
              {t('details')} →
            </Link>
          </div>
          {e.legs.length > 0 && (
            <p className="text-lg font-medium tabular-nums">{formatLegs(e.legs, locale, operations('fee'))}</p>
          )}
          <p className="text-sm text-muted">
            {formatDay(e.localDate, locale)} · {e.accountLabel}
          </p>
          <ul className="list-disc pl-5 text-xs text-muted" lang="en">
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
