'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, type EventSummary } from '@/lib/api';

const TYPES = ['', 'TRADE', 'TRANSFER_IN', 'TRANSFER_OUT', 'FIAT_DEPOSIT', 'FIAT_WITHDRAWAL', 'CRYPTO_PAYMENT', 'REWARD', 'ADJUSTMENT', 'UNKNOWN'];
const REVIEW = ['', 'NEEDS_REVIEW', 'AUTO', 'MANUAL'];
const PAGE = 50;
const field = 'rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30';

export function Operations({ year }: { year: number }) {
  const t = useTranslations('operations');
  const locale = useLocale();
  const [filters, setFilters] = useState({ type: '', review: '', q: '', sort: '-occurredAt' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; items: EventSummary[] } | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ year: String(year), page: String(page), pageSize: String(PAGE), sort: filters.sort });
    if (filters.type) params.set('type', filters.type);
    if (filters.review) params.set('review', filters.review);
    if (filters.q.trim()) params.set('q', filters.q.trim());
    setData(await api(`/api/v1/events?${params}`));
  }, [year, page, filters]);
  useEffect(() => {
    void load();
  }, [load]);

  const set = (patch: Partial<typeof filters>) => {
    setPage(1);
    setFilters({ ...filters, ...patch });
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

  return (
    <section className="space-y-3">
      <Link href={`/?year=${year}`} className="text-sm text-[var(--accent)]">← PIT-38</Link>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t('title', { year })}</h1>
        <Link href="/operations/new" className="text-sm text-[var(--accent)]">+ {t('add')}</Link>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <select className={field} value={filters.type} onChange={(e) => set({ type: e.target.value })} aria-label={t('type')}>
          {TYPES.map((v) => <option key={v} value={v}>{v || t('allTypes')}</option>)}
        </select>
        <select className={field} value={filters.review} onChange={(e) => set({ review: e.target.value })} aria-label={t('review')}>
          {REVIEW.map((v) => <option key={v} value={v}>{v || t('allStatuses')}</option>)}
        </select>
        <input className={field} placeholder={t('search')} value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        <select className={field} value={filters.sort} onChange={(e) => set({ sort: e.target.value })} aria-label={t('sort')}>
          <option value="-occurredAt">{t('newest')}</option>
          <option value="occurredAt">{t('oldest')}</option>
        </select>
      </div>
      <p className="text-sm text-[var(--muted)]">{t('count', { count: data?.total ?? 0 })}</p>
      <ul className="space-y-2">
        {data?.items.map((e) => (
          <li key={e.id}>
            <Link href={`/operations/detail?id=${encodeURIComponent(e.id)}`} className="block rounded-xl bg-[var(--card)] p-3 text-sm">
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
      <div className="flex items-center justify-between text-sm">
        <button className="text-[var(--accent)] disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(page - 1)}>← {t('prev')}</button>
        <span>{page} / {pages}</span>
        <button className="text-[var(--accent)] disabled:opacity-40" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('next')} →</button>
      </div>
    </section>
  );
}
