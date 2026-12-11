'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CarryForward } from './carry-forward';
import { Pit38Fields } from './pit38-fields';
import { api, ApiError, post, type Snapshot } from '@/lib/api';
import { blockerOperationHrefs } from '@/lib/pit38-details';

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
    <section className="space-y-4 wrap-anywhere">
      <h1 className="text-xl font-semibold">{t('title', { year })}</h1>
      {snapshot === undefined ? null : !snapshot || !r ? (
        <p className="text-[var(--muted)]">{t('none')}</p>
      ) : (
        <>
          <p className={snapshot.status === 'FINAL' ? 'text-green-600' : 'text-amber-600'}>{snapshot.status === 'FINAL' ? t('final') : t('preliminary')}</p>
          {snapshot.stale && <p className="text-amber-600">{t('stale')}</p>}
          {r.fields ? <Pit38Fields key={snapshot.id} result={r} fields={r.fields} /> : <p className="text-[var(--muted)]">{t('unavailable')}</p>}
          {r.blockers.length > 0 && (
            <details className="rounded-xl bg-[var(--card)] p-3 text-sm">
              <summary className="min-h-11 cursor-pointer py-3">{t('blockers')} ({r.blockers.length})</summary>
              <ul className="list-disc space-y-2 pl-5">
                {r.blockers.map((blocker, index) => {
                  const hrefs = blockerOperationHrefs(blocker.entryIds);
                  return (
                    <li key={index}>
                      {blocker.message}
                      {hrefs.length > 0 && (
                        <ul>
                          {hrefs.map((href, operation) => (
                            <li key={href}>
                              <Link href={href} prefetch={false} className="inline-flex min-h-11 items-center text-[var(--accent)] underline underline-offset-2">
                                {hrefs.length === 1 ? t('openOperation') : t('openNumberedOperation', { number: operation + 1 })}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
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
      <Link href={`/accounts?year=${year}`} className="block rounded-xl bg-[var(--card)] p-3 text-[var(--accent)]">{t('accounts')}</Link>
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
