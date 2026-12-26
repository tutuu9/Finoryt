'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTelegramBack } from './back-link';
import { EventLoadError, EventNavigation, useEventPage } from './event-pages';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/lib/api';
import { formatLegs } from '@/lib/codes';
import { formatDay, formatMoment } from '@/lib/format';
import { Badge, card, input, Loading, secondary, title } from './ui';
import { useCode } from './use-code';
import { YearSwitch } from './year-switch';

const TYPES = [
  '',
  'TRADE',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'FIAT_DEPOSIT',
  'FIAT_WITHDRAWAL',
  'CRYPTO_PAYMENT',
  'REWARD',
  'FEE',
  'ADJUSTMENT',
  'UNKNOWN',
];
const REVIEW = ['', 'NEEDS_REVIEW', 'AUTO', 'MANUAL'];

const known = (values: readonly string[], value: string | undefined): string =>
  value !== undefined && values.includes(value) ? value : '';

export interface OperationFilters {
  type?: string;
  review?: string;
  q?: string;
}

export function Operations({ year, initial = {} }: { year: number; initial?: OperationFilters }) {
  const t = useTranslations('operations');
  const locale = useLocale();
  const code = useCode();
  useTelegramBack(`/?year=${year}`);
  const [filters, setFilters] = useState({
    type: known(TYPES, initial.type),
    review: known(REVIEW, initial.review),
    accountId: '',
    q: typeof initial.q === 'string' ? initial.q.slice(0, 100) : '',
    sort: '-occurredAt',
  });
  const [page, setPage] = useState(1);
  const [accounts, setAccounts] = useState<{ id: string; label: string; source: string }[]>([]);
  useEffect(() => {
    const request = new AbortController();
    void api<typeof accounts>('/api/v1/accounts', { signal: request.signal }).then(setAccounts, () => undefined);
    return () => request.abort();
  }, []);
  const params = new URLSearchParams({ year: String(year), sort: filters.sort });
  if (filters.type) params.set('type', filters.type);
  if (filters.review) params.set('review', filters.review);
  if (filters.accountId) params.set('accountId', filters.accountId);
  if (filters.q.trim()) params.set('q', filters.q.trim());
  const { data, pages, failed, refresh } = useEventPage(`/api/v1/events?${params}`, page, setPage);

  const set = (patch: Partial<typeof filters>) => {
    setPage(1);
    setFilters({ ...filters, ...patch });
  };

  // The list is sorted by time, so operations of one month stand together.
  const months: { month: string; items: NonNullable<typeof data>['items'] }[] = [];
  for (const event of data?.items ?? []) {
    const month = event.localDate.slice(0, 7);
    const last = months.at(-1);
    if (last?.month === month) last.items.push(event);
    else months.push({ month, items: [event] });
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-x-4">
        <h1 className={title}>{t('title', { year })}</h1>
        <YearSwitch year={year} path="/operations" />
      </header>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <input
          className={`${input} col-span-2`}
          type="search"
          maxLength={100}
          aria-label={t('search')}
          placeholder={t('search')}
          value={filters.q}
          onChange={(e) => set({ q: e.target.value })}
        />
        <select
          className={input}
          value={filters.type}
          onChange={(e) => set({ type: e.target.value })}
          aria-label={t('type')}
        >
          {TYPES.map((v) => (
            <option key={v} value={v}>
              {v ? code('type', v) : t('allTypes')}
            </option>
          ))}
        </select>
        <select
          className={input}
          value={filters.review}
          onChange={(e) => set({ review: e.target.value })}
          aria-label={t('review')}
        >
          {REVIEW.map((v) => (
            <option key={v} value={v}>
              {v ? code('status', v) : t('allStatuses')}
            </option>
          ))}
        </select>
        {accounts.length > 0 && (
          <select
            className={input}
            value={filters.accountId}
            onChange={(e) => set({ accountId: e.target.value })}
            aria-label={t('account')}
          >
            <option value="">{t('allAccounts')}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} · {code('source', a.source)}
              </option>
            ))}
          </select>
        )}
        <select
          className={input}
          value={filters.sort}
          onChange={(e) => set({ sort: e.target.value })}
          aria-label={t('sort')}
        >
          <option value="-occurredAt">{t('newest')}</option>
          <option value="occurredAt">{t('oldest')}</option>
        </select>
      </div>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-muted">
          {data && t('count', { count: data.total })}
        </p>
        <Link href={`/operations/new?year=${year}`} className={secondary}>
          + {t('add')}
        </Link>
      </div>
      {failed && <EventLoadError retry={refresh} />}
      {!data && !failed && <Loading />}
      {data?.total === 0 && <p className="text-sm text-muted">{t('empty')}</p>}
      {months.map(({ month, items }) => (
        <section key={month}>
          <h2 className="mb-2 text-sm font-medium text-muted first-letter:uppercase">
            {formatDay(month + '-01', locale, { month: 'long', year: 'numeric' })}
          </h2>
          <ul className={`${card} divide-y divide-line !p-0`}>
            {items.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/operations/detail?id=${encodeURIComponent(e.id)}`}
                  className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm wrap-anywhere transition-colors hover:bg-fg/4 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-5"
                >
                  <span className="font-medium tabular-nums">
                    {formatLegs(e.legs, locale, t('fee')) || code('type', e.type)}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 sm:justify-end">
                    {e.classification ? (
                      <>
                        <span>{code('kind', e.classification.kind)}</span>
                        <Badge tone={e.classification.reviewStatus === 'NEEDS_REVIEW' ? 'warn' : 'neutral'}>
                          {code('status', e.classification.reviewStatus)}
                        </Badge>
                      </>
                    ) : (
                      '—'
                    )}
                  </span>
                  <span className="text-xs text-muted sm:col-span-2">
                    {formatMoment(e.occurredAt, locale)} · {code('type', e.type)}
                    {e.channel && e.channel !== 'MANUAL' ? ` · ${e.channel}` : ''} · {e.accountLabel}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <EventNavigation page={page} pages={pages} setPage={setPage} />
    </section>
  );
}
