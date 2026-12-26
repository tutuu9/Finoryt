'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Blockers } from './blockers';
import { CarryForward } from './carry-forward';
import { Completeness } from './completeness';
import { Pit38Fields } from './pit38-fields';
import { Badge, button, card, link, LoadError, Loading, note, Notice, secondary, title } from './ui';
import { YearSwitch } from './year-switch';
import { api, ApiError, formatPln, post, type Completeness as CompletenessView, type Snapshot } from '@/lib/api';
import { formatMoment } from '@/lib/format';

/** The PIT-38 screen: the result on the left, everything that still needs attention on the right. */
export function Summary({ year, children }: { year: number; children?: ReactNode }) {
  const t = useTranslations('summary');
  const locale = useLocale();
  /** undefined = loading, null = never calculated */
  const [snapshot, setSnapshot] = useState<Snapshot | null | undefined>(undefined);
  const [review, setReview] = useState(0);
  /** undefined = loading, null = could not be checked */
  const [completeness, setCompleteness] = useState<CompletenessView | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<'load' | 'calculate'>();

  useEffect(() => {
    const request = new AbortController();
    setCompleteness(undefined);
    void api<CompletenessView>(`/api/v1/tax-years/${year}/completeness`, { signal: request.signal }).then(
      (view) => {
        if (!request.signal.aborted) setCompleteness(view);
      },
      () => {
        if (!request.signal.aborted) setCompleteness(null);
      },
    );
    return () => request.abort();
  }, [year]);

  const load = useCallback(async () => {
    setFailed(undefined);
    try {
      const [saved, queue] = await Promise.all([
        api<Snapshot>(`/api/v1/tax-years/${year}/summary`).catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        }),
        api<{ total: number }>(`/api/v1/review?year=${year}&pageSize=1`),
      ]);
      setSnapshot(saved);
      setReview(queue.total);
    } catch {
      setFailed('load');
    }
  }, [year]);

  useEffect(() => {
    void load();
  }, [load]);

  const recalc = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      setSnapshot(await post<Snapshot>(`/api/v1/tax-years/${year}/calculate`));
    } catch {
      setFailed('calculate');
    } finally {
      setBusy(false);
    }
  };

  const r = snapshot?.result;
  const due = r?.fields?.taxDue;
  return (
    <section className="wrap-anywhere">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-x-4">
        <h1 className={title}>{t('title', { year })}</h1>
        <YearSwitch year={year} path="/" />
      </header>
      {failed === 'load' && <LoadError retry={() => void load()} />}
      {failed === 'calculate' && (
        <div className="mb-4">
          <Notice tone="danger" role="alert">
            {t('calculateFailed')}
          </Notice>
        </div>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-6">
        <div className="min-w-0 space-y-4">
          {snapshot === undefined && !failed && <Loading />}
          {snapshot === null && (
            <div className={`${card} space-y-3`}>
              <p className="text-lg font-semibold">{t('none')}</p>
              <p className="text-sm text-muted">{t('start')}</p>
              <div className="flex flex-wrap gap-3">
                <button onClick={recalc} disabled={busy} className={button}>
                  {t('recalculate')}
                </button>
                <Link href={`/accounts?year=${year}`} className={secondary}>
                  {t('addData')}
                </Link>
              </div>
            </div>
          )}
          {snapshot && r && (
            <>
              <div className={card}>
                <Badge tone={snapshot.status === 'FINAL' ? 'ok' : 'warn'}>
                  {snapshot.status === 'FINAL' ? t('final') : t('preliminary')}
                </Badge>
                <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
                  {due !== undefined && (
                    <div>
                      <p className="text-sm text-muted">{t('due')}</p>
                      <p className="text-4xl font-semibold tracking-tight tabular-nums">{formatPln(due, locale)}</p>
                    </div>
                  )}
                  <button onClick={recalc} disabled={busy} className={button}>
                    {t('recalculate')}
                  </button>
                </div>
                <p className={`${note} mt-3`}>{t('calculated', { date: formatMoment(snapshot.createdAt, locale) })}</p>
              </div>
              {snapshot.stale && <Notice>{t('stale')}</Notice>}
              {completeness?.sourcesComplete === false && <Notice>{t('dataMissing')}</Notice>}
              {(r.warnings ?? []).map((w, i) => (
                <Notice key={i}>{w.code === 'CARRY_FORWARD_DISCREPANCY' ? t('carryDiscrepancy') : w.message}</Notice>
              ))}
              {r.fields ? (
                <Pit38Fields key={snapshot.id} result={r} fields={r.fields} />
              ) : (
                <p className="text-muted">{t('unavailable')}</p>
              )}
              <div className="flex flex-wrap items-center gap-x-4 text-sm">
                <span className="text-muted">{t('export')}</span>
                {(['summary', 'detail'] as const).map((kind) => (
                  <a key={kind} href={`/api/v1/snapshots/${snapshot.id}/export?kind=${kind}`} className={link}>
                    {t(kind === 'summary' ? 'exportSummary' : 'exportDetail')}
                  </a>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          {completeness === null && <Notice role="alert">{t('completenessUnknown')}</Notice>}
          <div className={`${card} divide-y divide-line !py-1`}>
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-sm font-medium">
              <span>{t('review', { count: review })}</span>
              {review > 0 && (
                <Link href={`/review?year=${year}`} className={link}>
                  {t('openReview')} →
                </Link>
              )}
            </div>
            {r && r.blockers.length > 0 && <Blockers year={year} blockers={r.blockers} />}
            {completeness && <Completeness year={year} view={completeness} />}
            <CarryForward year={year} onChange={() => void load()} />
          </div>
          {children}
        </div>
      </div>
    </section>
  );
}
