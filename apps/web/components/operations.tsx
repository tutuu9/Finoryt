'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BackLink } from './back-link';
import { EventLoadError, EventNavigation, useEventPage } from './event-pages';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/lib/api';

const TYPES = ['', 'TRADE', 'TRANSFER_IN', 'TRANSFER_OUT', 'FIAT_DEPOSIT', 'FIAT_WITHDRAWAL', 'CRYPTO_PAYMENT', 'REWARD', 'FEE', 'ADJUSTMENT', 'UNKNOWN'];
const REVIEW = ['', 'NEEDS_REVIEW', 'AUTO', 'MANUAL'];
const field = 'min-h-11 min-w-0 rounded-md bg-[var(--bg)] p-2 ring-1 ring-[var(--muted)]/30';

const known = (values: readonly string[], value: string | undefined): string => (value !== undefined && values.includes(value) ? value : '');

export interface OperationFilters {
  type?: string;
  review?: string;
  q?: string;
}

export function Operations({ year, initial = {} }: { year: number; initial?: OperationFilters }) {
  const t = useTranslations('operations');
  const locale = useLocale();
  const [filters, setFilters] = useState({ type: known(TYPES, initial.type), review: known(REVIEW, initial.review), accountId: '', q: typeof initial.q === 'string' ? initial.q.slice(0, 100) : '', sort: '-occurredAt' });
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

  return (
    <section className="space-y-3">
      <BackLink href={`/?year=${year}`}>PIT-38</BackLink>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t('title', { year })}</h1>
        <Link href={`/operations/new?year=${year}`} className="text-sm text-[var(--accent)]">+ {t('add')}</Link>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <select className={field} value={filters.type} onChange={(e) => set({ type: e.target.value })} aria-label={t('type')}>
          {TYPES.map((v) => <option key={v} value={v}>{v || t('allTypes')}</option>)}
        </select>
        <select className={field} value={filters.review} onChange={(e) => set({ review: e.target.value })} aria-label={t('review')}>
          {REVIEW.map((v) => <option key={v} value={v}>{v || t('allStatuses')}</option>)}
        </select>
        {accounts.length > 0 && (
          <select className={`col-span-2 ${field}`} value={filters.accountId} onChange={(e) => set({ accountId: e.target.value })} aria-label={t('account')}>
            <option value="">{t('allAccounts')}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label} · {a.source}</option>)}
          </select>
        )}
        <input className={field} maxLength={100} aria-label={t('search')} placeholder={t('search')} value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        <select className={field} value={filters.sort} onChange={(e) => set({ sort: e.target.value })} aria-label={t('sort')}>
          <option value="-occurredAt">{t('newest')}</option>
          <option value="occurredAt">{t('oldest')}</option>
        </select>
      </div>
      {failed && <EventLoadError retry={refresh} />}
      {data && <p role="status" className="text-sm text-[var(--muted)]">{t('count', { count: data.total })}</p>}
      <ul className="space-y-2">
        {data?.items.map((e) => (
          <li key={e.id}>
            <Link href={`/operations/detail?id=${encodeURIComponent(e.id)}`} className="block wrap-anywhere rounded-xl bg-[var(--card)] p-3 text-sm">
            <div className="flex justify-between gap-2">
              <span className="font-medium">{e.type}{e.channel ? ` · ${e.channel}` : ''}</span>
              <span className="text-[var(--muted)]">{new Date(e.occurredAt).toLocaleString(locale)}</span>
            </div>
            <p className="tabular-nums">{e.legs.map((l) => `${l.role} ${l.quantity} ${l.asset}`).join(' · ')}</p>
            <p className="text-xs text-[var(--muted)]">{e.accountLabel} · {e.classification ? `${e.classification.kind} (${e.classification.reviewStatus})` : '—'}</p>
            </Link>
          </li>
        ))}
      </ul>
      <EventNavigation page={page} pages={pages} setPage={setPage} />
    </section>
  );
}
