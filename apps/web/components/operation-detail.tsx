'use client';
import { BackLink } from './back-link';
import { Decision } from './decision';
import { EventLoadError } from './event-pages';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError, del, formatPln, post, type EventDetail } from '@/lib/api';

const input = 'w-full rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30';

export function OperationDetail({ id, reviewPage }: { id: string; reviewPage: number }) {
  const t = useTranslations('detail');
  const review = useTranslations('review');
  const locale = useLocale();
  const [event, setEvent] = useState<EventDetail | null | undefined>(undefined);
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const path = `/api/v1/events/${encodeURIComponent(id)}`;

  const load = useCallback(async () => {
    setFailed(false);
    if (!id) return setEvent(null);
    try {
      setEvent(await api<EventDetail>(path));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setEvent(null);
      else setFailed(true);
    }
  }, [id, path]);
  useEffect(() => {
    void load();
  }, [load]);

  const reset = async (form: FormData) => {
    setMsg(null);
    try {
      setEvent(await post<EventDetail>(`${path}/classification/reset`, { reason: form.get('reason') }));
      setMsg(t('resetDone'));
    } catch (e) {
      setMsg(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  const remove = async (form: FormData) => {
    if (!window.confirm(t('confirmDelete'))) return;
    try {
      await del(path, { reason: form.get('reason') });
      await load();
    } catch (e) {
      setMsg(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  if (failed) return (
    <>
      <BackLink href="/operations">{t('back')}</BackLink>
      <EventLoadError retry={load} />
    </>
  );
  if (event === undefined) return null;
  const year = event?.localDate.slice(0, 4);
  if (event === null)
    return (
      <section className="space-y-3">
        <BackLink href="/operations">{t('back')}</BackLink>
        <p className="text-[var(--muted)]">{t('notFound')}</p>
      </section>
    );

  const manual = event.channel === 'MANUAL';
  return (
    <section className="space-y-3 wrap-anywhere">
      {Number.isSafeInteger(reviewPage) && reviewPage > 0 ? (
        <BackLink href={`/review?year=${year}&page=${reviewPage}`}>{review('title')}</BackLink>
      ) : (
        <BackLink href={`/operations?year=${year}`}>{t('back')}</BackLink>
      )}
      <h1 className="text-xl font-semibold">
        {event.type}
        {event.channel ? ` · ${event.channel}` : ''}
      </h1>
      {event.status !== 'ACTIVE' && <p className="text-amber-600">{t('deleted')}</p>}
      <dl className="space-y-1 rounded-xl bg-[var(--card)] p-3 text-sm">
        <div className="flex justify-between gap-2"><dt className="text-[var(--muted)]">{t('date')}</dt><dd>{new Date(event.occurredAt).toLocaleString(locale)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-[var(--muted)]">{t('account')}</dt><dd>{event.accountLabel} ({event.source})</dd></div>
        {event.note && <div className="flex justify-between gap-2"><dt className="text-[var(--muted)]">{t('note')}</dt><dd>{event.note}</dd></div>}
        <div className="break-all text-xs text-[var(--muted)]">{event.id}</div>
      </dl>

      <h2 className="font-medium">{t('legs')}</h2>
      <ul className="rounded-xl bg-[var(--card)] p-3 text-sm tabular-nums">
        {event.legs.length === 0 && <li className="text-[var(--muted)]">—</li>}
        {event.legs.map((l, i) => <li key={i}>{l.role} {l.quantity} {l.asset}</li>)}
      </ul>

      <h2 className="font-medium">{t('classification')}</h2>
      <ol className="space-y-2">
        {event.classificationHistory.map((c) => (
          <li key={c.id} className={`rounded-xl bg-[var(--card)] p-3 text-sm ${c.supersededAt ? 'opacity-60' : ''}`}>
            <div className="flex justify-between gap-2">
              <span className="font-medium">{c.kind} ({c.reviewStatus})</span>
              <span className="text-xs text-[var(--muted)]">{c.supersededAt ? t('superseded') : t('current')}</span>
            </div>
            <p className="text-xs text-[var(--muted)]">{new Date(c.createdAt).toLocaleString(locale)} · {c.decidedBy === 'rule' || !c.decidedBy ? t('byRule', { rule: c.ruleId }) : t('byUser')}</p>
            <ul className="list-disc pl-5 text-xs">{c.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
            {c.lines.length > 0 && <p className="tabular-nums">{c.lines.map((l) => `${l.taxKind} ${l.amount} ${l.currency}`).join(' · ')}</p>}
          </li>
        ))}
      </ol>

      {event.status === 'ACTIVE' && (
        <details key={event.classificationHistory.length} className="rounded-xl bg-[var(--card)] px-3 pb-2 text-sm">
          <summary className="min-h-11 cursor-pointer pt-3 font-medium text-[var(--accent)]">{review('change')}</summary>
          <Decision id={event.id} onDone={(updated) => {
            setEvent(updated);
            setMsg(review('saved'));
          }} />
        </details>
      )}
      {msg && <p role="status" className="text-sm text-[var(--muted)]">{msg}</p>}

      <h2 className="font-medium">{t('conversion')}</h2>
      <div className="rounded-xl bg-[var(--card)] p-3 text-sm">
        {!event.lastCalculation || event.lastCalculation.entries.length === 0 ? (
          <p className="text-[var(--muted)]">{t('noConversion')}</p>
        ) : (
          <ul className="space-y-1">
            {event.lastCalculation.entries.map((e) => (
              <li key={e.id}>
                {e.conversion ? `${e.conversion.amount} ${e.conversion.currency} × ${e.conversion.mid} (NBP ${e.conversion.table}, ${e.conversion.effectiveDate})` : '—'}
                {' = '}
                <span className="font-medium">{e.pln ? formatPln(e.pln, locale) : '—'}</span>
                {!e.included && <span className="text-amber-600"> · {t('excluded')}</span>}
              </li>
            ))}
            <li className="text-xs text-[var(--muted)]">{t('calculated', { date: new Date(event.lastCalculation.createdAt).toLocaleString(locale) })}</li>
          </ul>
        )}
      </div>

      <details className="rounded-xl bg-[var(--card)] p-3 text-sm">
        <summary>{t('raw')} ({event.rawRecords.length})</summary>
        {event.rawRecords.map((r) => (
          <pre key={r.idempotencyKey} className="mt-2 overflow-x-auto whitespace-pre-wrap break-all text-xs">{r.dataset}{r.externalId ? ` · ${r.externalId}` : ''}{'\n'}{JSON.stringify(r.payload, null, 2)}</pre>
        ))}
      </details>

      {event.status === 'ACTIVE' && (
        <>
          <form action={reset} className="space-y-2 rounded-xl bg-[var(--card)] p-3 text-sm">
            <p>{t('resetHint')}</p>
            <input name="reason" required minLength={3} placeholder={t('reason')} className={input} />
            <button className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-[var(--accent-fg)]">{t('reset')}</button>
          </form>
          {manual && (
            <form action={remove} className="space-y-2 rounded-xl bg-[var(--card)] p-3 text-sm">
              <input name="reason" required minLength={3} placeholder={t('reason')} className={input} />
              <button className="rounded-md px-3 py-1.5 text-red-600 ring-1 ring-red-600/40">{t('delete')}</button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
