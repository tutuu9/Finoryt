'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CarryForward } from './carry-forward';
import { api, ApiError, formatPln, post, type Field, type Snapshot } from '@/lib/api';

const FIELDS: Field[] = ['revenue', 'costsYear', 'costsPrior', 'income', 'excessCosts', 'taxDue'];

export function Summary({ year }: { year: number }) {
  const t = useTranslations('summary');
  const locale = useLocale();
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>(undefined);
  const [review, setReview] = useState(0);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setSnapshot(await api<Snapshot>(`/api/v1/tax-years/${year}/summary`));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setSnapshot(null);
      else throw e;
    }
    setReview((await api<{ total: number }>(`/api/v1/review?year=${year}&pageSize=1`)).total);
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  const recalc = async () => {
    setBusy(true);
    try {
      setSnapshot(await post<Snapshot>(`/api/v1/tax-years/${year}/calculate`));
    } finally {
      setBusy(false);
    }
  };

  const r = snapshot?.result;
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold">{t('title', { year })}</h1>
      {snapshot === undefined ? null : !snapshot || !r?.fields ? (
        <p className="text-[var(--muted)]">{t('none')}</p>
      ) : (
        <>
          <p className={snapshot.status === 'FINAL' ? 'text-green-600' : 'text-amber-600'}>{snapshot.status === 'FINAL' ? t('final') : t('preliminary')}</p>
          {snapshot.stale && <p className="text-amber-600">{t('stale')}</p>}
          <dl className="divide-y divide-[var(--muted)]/20 rounded-xl bg-[var(--card)] px-4">
            {FIELDS.map((f) => (
              <div key={f} className="flex justify-between gap-4 py-2">
                <dt className="text-sm">
                  {r.fieldNumbers?.[f] && <span className="text-[var(--muted)]">poz. {r.fieldNumbers[f]} · </span>}
                  {r.labelsPl[f]}
                </dt>
                <dd className="whitespace-nowrap font-medium tabular-nums">{formatPln(r.fields![f], locale)}</dd>
              </div>
            ))}
          </dl>
          {r.blockers.length > 0 && (
            <details className="rounded-xl bg-[var(--card)] p-3 text-sm">
              <summary>{t('blockers')} ({r.blockers.length})</summary>
              <ul className="mt-2 list-disc pl-5">{r.blockers.slice(0, 20).map((b, i) => <li key={i}>{b.message}</li>)}</ul>
            </details>
          )}
          {(r.warnings ?? []).length > 0 && (
            <ul className="rounded-xl bg-[var(--card)] p-3 text-sm text-amber-600">{r.warnings!.map((w, i) => <li key={i}>{w.code === 'CARRY_FORWARD_DISCREPANCY' ? t('carryDiscrepancy') : w.message}</li>)}</ul>
          )}
          <p className="text-xs text-[var(--muted)]">{t('calculated', { date: new Date(snapshot.createdAt).toLocaleString(locale) })}</p>
        </>
      )}
      <CarryForward year={year} onChange={() => void load()} />
      <div className="flex items-center justify-between rounded-xl bg-[var(--card)] p-3">
        <span>{t('review', { count: review })}</span>
        {review > 0 && <Link href={`/review?year=${year}`} className="text-[var(--accent)]">{t('openReview')} →</Link>}
      </div>
      <Link href={`/operations?year=${year}`} className="block rounded-xl bg-[var(--card)] p-3 text-[var(--accent)]">{t('operations')}</Link>
      <Link href="/accounts" className="block rounded-xl bg-[var(--card)] p-3 text-[var(--accent)]">{t('accounts')}</Link>
      {snapshot?.id && (
        <div className="flex gap-3 rounded-xl bg-[var(--card)] p-3 text-sm">
          <span>{t('export')}:</span>
          <a href={`/api/v1/snapshots/${snapshot.id}/export?kind=summary`} className="text-[var(--accent)]">{t('exportSummary')}</a>
          <a href={`/api/v1/snapshots/${snapshot.id}/export?kind=detail`} className="text-[var(--accent)]">{t('exportDetail')}</a>
        </div>
      )}
      <button onClick={recalc} disabled={busy} className="w-full rounded-md bg-[var(--accent)] p-2 text-[var(--accent-fg)] disabled:opacity-50">
        {t('recalculate')}
      </button>
    </section>
  );
}
