'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Blockers } from './blockers';
import { CarryForward } from './carry-forward';
import { Completeness } from './completeness';
import { Pit38Fields } from './pit38-fields';
import { api, ApiError, post, type Completeness as CompletenessView, type Snapshot } from '@/lib/api';

export function Summary({ year }: { year: number }) {
  const t = useTranslations('summary');
  const finance=useTranslations('finance');
  const locale = useLocale();
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>(undefined);
  const [review, setReview] = useState(0);
  /** undefined = loading, null = could not be checked */
  const [completeness, setCompleteness] = useState<CompletenessView | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    setCompleteness(undefined);
    void api<CompletenessView>(`/api/v1/tax-years/${year}/completeness`, { signal: request.signal }).then(
      (view) => { if (!request.signal.aborted) setCompleteness(view); },
      () => { if (!request.signal.aborted) setCompleteness(null); },
    );
    return () => request.abort();
  }, [year]);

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
      <Link className="inline-block py-2 font-medium text-[var(--accent)]" href="/finance">{finance('title')} →</Link>
      <h1 className="text-xl font-semibold">{t('title', { year })}</h1>
      {snapshot === undefined ? null : !snapshot || !r ? (
        <p className="text-[var(--muted)]">{t('none')}</p>
      ) : (
        <>
          <p className={snapshot.status === 'FINAL' ? 'text-green-600' : 'text-amber-600'}>{snapshot.status === 'FINAL' ? t('final') : t('preliminary')}</p>
          {snapshot.stale && <p className="text-amber-600">{t('stale')}</p>}
          {completeness === null && <p role="alert" className="text-amber-600">{t('completenessUnknown')}</p>}
          {completeness?.sourcesComplete === false && <p className="text-amber-600">{t('dataMissing')}</p>}
          {r.fields ? <Pit38Fields key={snapshot.id} result={r} fields={r.fields} /> : <p className="text-[var(--muted)]">{t('unavailable')}</p>}
          {r.blockers.length > 0 && <Blockers year={year} blockers={r.blockers} />}
          {(r.warnings ?? []).length > 0 && (
            <ul className="rounded-xl bg-[var(--card)] p-3 text-sm text-amber-600">{r.warnings!.map((w, i) => <li key={i}>{w.code === 'CARRY_FORWARD_DISCREPANCY' ? t('carryDiscrepancy') : w.message}</li>)}</ul>
          )}
          <p className="text-xs text-[var(--muted)]">{t('calculated', { date: new Date(snapshot.createdAt).toLocaleString(locale) })}</p>
        </>
      )}
      {completeness && <Completeness year={year} view={completeness} />}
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
