'use client';
import { BackLink } from './back-link';
import { Decision } from './decision';
import { EventLoadError } from './event-pages';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, ApiError, del, formatPln, post, type EventDetail } from '@/lib/api';
import { formatLegs } from '@/lib/codes';
import { formatAmount, formatMoment, formatNumber } from '@/lib/format';
import { errorCode } from './finance-ui';
import { Badge, button, card, danger, disclosure, Field, input, Loading, Notice, submitForm, title } from './ui';
import { useCode } from './use-code';

export function OperationDetail({ id, reviewPage }: { id: string; reviewPage: number }) {
  const t = useTranslations('detail');
  const review = useTranslations('review');
  const operations = useTranslations('operations');
  const code = useCode();
  const locale = useLocale();
  const [event, setEvent] = useState<EventDetail | null | undefined>(undefined);
  const [msg, setMsg] = useState<{ text: string; failed?: boolean } | null>(null);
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
      setMsg({ text: t('resetDone') });
      return true;
    } catch (e) {
      setMsg({ failed: true, text: `${t('failed')}: ${code('error', errorCode(e) || 'NETWORK')}` });
    }
  };

  const remove = async (form: FormData) => {
    if (!window.confirm(t('confirmDelete'))) return;
    try {
      await del(path, { reason: form.get('reason') });
      await load();
    } catch (e) {
      setMsg({ failed: true, text: `${t('failed')}: ${code('error', errorCode(e) || 'NETWORK')}` });
    }
  };

  if (failed)
    return (
      <>
        <BackLink href="/operations">{t('back')}</BackLink>
        <EventLoadError retry={load} />
      </>
    );
  if (event === undefined) return <Loading />;
  const year = event?.localDate.slice(0, 4);
  if (event === null)
    return (
      <section className="space-y-3">
        <BackLink href="/operations">{t('back')}</BackLink>
        <p className="text-muted">{t('notFound')}</p>
      </section>
    );

  const manual = event.channel === 'MANUAL';
  const time = (value: string) => formatMoment(value, locale);
  const calculated = event.lastCalculation;
  const h2 = 'mb-2 text-base font-semibold';
  return (
    <section className="space-y-4 wrap-anywhere">
      <div>
        {Number.isSafeInteger(reviewPage) && reviewPage > 0 ? (
          <BackLink href={`/review?year=${year}&page=${reviewPage}`}>{review('title')}</BackLink>
        ) : (
          <BackLink href={`/operations?year=${year}`}>{t('back')}</BackLink>
        )}
        <h1 className={title}>
          {code('type', event.type)}
          {event.channel ? ` · ${manual ? code('status', 'MANUAL') : event.channel}` : ''}
        </h1>
      </div>
      {event.status !== 'ACTIVE' && <Notice>{t('deleted')}</Notice>}
      {msg && (
        <Notice tone={msg.failed ? 'danger' : 'ok'} role={msg.failed ? 'alert' : 'status'}>
          {msg.text}
        </Notice>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-6">
        <div className="min-w-0 space-y-4">
          <div className={card}>
            <h2 className="sr-only">{t('legs')}</h2>
            <p className="text-lg font-semibold tabular-nums">
              {formatLegs(event.legs, locale, operations('fee')) || '—'}
            </p>
            <dl className="mt-3 divide-y divide-line text-sm">
              {[
                [t('date'), time(event.occurredAt)],
                [t('account'), `${event.accountLabel} (${code('source', event.source)})`],
                [t('note'), event.note],
                ['ID', event.id],
              ].map(
                ([label, value]) =>
                  value && (
                    <div key={label} className="flex justify-between gap-4 py-2">
                      <dt className="shrink-0 text-muted">{label}</dt>
                      <dd className="text-right">{value}</dd>
                    </div>
                  ),
              )}
            </dl>
          </div>

          <div className={card}>
            <h2 className={h2}>{t('conversion')}</h2>
            {!calculated || calculated.entries.length === 0 ? (
              <p className="text-sm text-muted">{t('noConversion')}</p>
            ) : (
              <>
                <ul className="divide-y divide-line text-sm tabular-nums">
                  {calculated.entries.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                      <span className="text-muted">
                        {e.conversion
                          ? `${formatAmount(e.conversion.amount, e.conversion.currency, locale)} × ${formatNumber(e.conversion.mid, locale)} (NBP ${e.conversion.table}, ${e.conversion.effectiveDate})`
                          : '—'}
                      </span>
                      <span>
                        <span className="font-semibold">{e.pln ? formatPln(e.pln, locale) : '—'}</span>
                        {!e.included && <span className="text-warn"> · {t('excluded')}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted">{t('calculated', { date: time(calculated.createdAt) })}</p>
              </>
            )}
          </div>

          <div className={card}>
            <h2 className={h2}>{t('classification')}</h2>
            <ol className="divide-y divide-line">
              {event.classificationHistory.map((c) => (
                <li key={c.id} className="space-y-1 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={c.supersededAt ? 'text-muted line-through' : 'font-semibold'}>
                      {code('kind', c.kind)}
                    </span>
                    <span className="flex gap-2">
                      <Badge tone={c.reviewStatus === 'NEEDS_REVIEW' && !c.supersededAt ? 'warn' : 'neutral'}>
                        {code('status', c.reviewStatus)}
                      </Badge>
                      <Badge tone={c.supersededAt ? 'neutral' : 'ok'}>
                        {c.supersededAt ? t('superseded') : t('current')}
                      </Badge>
                    </span>
                  </div>
                  {c.lines.map((l) => (
                    <p key={l.id} className="flex flex-wrap justify-between gap-x-4 tabular-nums">
                      <span>{code('amount', l.taxKind)}</span>
                      <span>{formatAmount(l.amount, l.currency, locale)}</span>
                    </p>
                  ))}
                  <ul className="text-xs text-muted">
                    {c.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted">
                    {time(c.createdAt)} ·{' '}
                    {c.decidedBy === 'rule' || !c.decidedBy ? t('byRule', { rule: c.ruleId }) : t('byUser')}
                  </p>
                </li>
              ))}
            </ol>
          </div>

          <details className={`${card} !py-2`}>
            <summary className={disclosure}>{`${t('raw')} (${event.rawRecords.length})`}</summary>
            {event.rawRecords.map((r) => (
              <pre key={r.idempotencyKey} className="mb-2 text-xs break-all whitespace-pre-wrap">
                {r.dataset}
                {r.externalId ? ` · ${r.externalId}` : ''}
                {'\n'}
                {JSON.stringify(r.payload, null, 2)}
              </pre>
            ))}
          </details>
        </div>

        {event.status === 'ACTIVE' && (
          <div className={`${card} min-w-0 divide-y divide-line !py-2`}>
            <details key={event.classificationHistory.length}>
              <summary className={disclosure}>{review('change')}</summary>
              <div className="pb-4">
                <Decision
                  id={event.id}
                  onDone={(updated) => {
                    setEvent(updated);
                    setMsg({ text: review('saved') });
                  }}
                />
              </div>
            </details>
            <details>
              <summary className={disclosure}>{t('reset')}</summary>
              <form onSubmit={submitForm(reset)} className="space-y-3 pb-4">
                <p className="text-sm text-muted">{t('resetHint')}</p>
                <Field label={t('reason')}>
                  <input name="reason" required minLength={3} className={input} />
                </Field>
                <button className={button}>{t('reset')}</button>
              </form>
            </details>
            {manual && (
              <details>
                <summary className={disclosure}>{t('delete')}</summary>
                <form onSubmit={submitForm(remove)} className="space-y-3 pb-4">
                  <Field label={t('reason')}>
                    <input name="reason" required minLength={3} className={input} />
                  </Field>
                  <button className={danger}>{t('delete')}</button>
                </form>
              </details>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
