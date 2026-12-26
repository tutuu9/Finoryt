'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, post } from '@/lib/api';
import { formatDay, formatMoney, formatNumber, formatPercent } from '@/lib/format';
import { base, button, errorCode, heading, input, line, link, note, notice, summary } from './finance-ui';
import { Prices, removePrice, type PriceSource } from './prices';
import { ValueChart, type ChartPoint } from './value-chart';

type Rate = { percent: string | null; yearly: string | null };
interface Report {
  currency: string;
  from: string;
  until: string;
  value: string;
  invested: string;
  holdings: {
    asset: string;
    quantity: string;
    price: string;
    currency: string;
    date: string;
    origin: string;
    stale: boolean;
    value: string;
    share: string | null;
    cost: string;
    result: string;
    resultPercent: string | null;
  }[];
  unpriced: { asset: string; quantity: string }[];
  points: ChartPoint[];
  returns: {
    period: 'MONTH' | 'YEAR_TO_DATE' | 'TWELVE_MONTHS' | 'ALL';
    gain: string;
    timeWeighted: Rate;
    moneyWeighted: Rate;
    stale: boolean;
    adjusted: boolean;
  }[];
  adjustments: { date: string; account: string; asset: string; quantity: string; reason: string }[];
  unmatched: number;
  missingRates: string[];
  conflicts: {
    asset: string;
    date: string;
    price: string;
    currency: string;
    origin: string;
    traded: string;
    tradedCurrency: string;
  }[];
}
interface View {
  portfolio: Report | null;
  ratesAvailable: boolean;
  assets: string[];
  sources: PriceSource[];
}
const row = 'flex flex-wrap justify-between gap-x-3';
type Update = { stored: number; missing: string[]; pending: string[] };

/** Value history, returns and holdings of the investments up to the end of the chosen month. */
export function Portfolio({ month, today }: { month: string; today: string }) {
  const t = useTranslations('portfolio');
  const [currency, setCurrency] = useState('PLN');
  const [view, setView] = useState<View>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [update, setUpdate] = useState<Update | { error: string }>();
  const refresh = () => setRevision((n) => n + 1);
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setFailed(false);
    api<View>(base + '/portfolio', {
      method: 'POST',
      body: JSON.stringify({ month, currency }),
      signal: request.signal,
    })
      .then((data) => {
        if (!request.signal.aborted) setView(data);
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [month, currency, revision]);
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label>
          {t('reportCurrency')}
          <select className={input} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {['PLN', 'EUR', 'USD'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <button
          className={button}
          disabled={updating || !view?.assets.length}
          onClick={async () => {
            setUpdating(true);
            setUpdate(undefined);
            try {
              setUpdate(await post<Update>(base + '/prices/update'));
              refresh();
            } catch (e) {
              setUpdate({ error: errorCode(e) });
            } finally {
              setUpdating(false);
            }
          }}
        >
          {t(updating ? 'updating' : 'update')}
        </button>
      </div>
      <p className={note + ' mt-2'}>{t('updateHint')}</p>
      {update && (
        <div role="status" className="my-2 space-y-1">
          {'error' in update ? (
            <p>{t(update.error === 'UPDATE_RUNNING' ? 'running' : 'failed')}</p>
          ) : (
            <>
              <p>{t('updated', { count: update.stored })}</p>
              {update.missing.length > 0 && <p>{t('notListed', { assets: update.missing.join(', ') })}</p>}
              {update.pending.length > 0 && <p>{t('pending', { assets: update.pending.join(', ') })}</p>}
            </>
          )}
        </div>
      )}
      {failed && (
        <p role="alert" className={notice}>
          {t('failed')}
        </p>
      )}
      {!view && loading && <p className="my-3">{t('loading')}</p>}
      {view && (
        <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={loading}>
          {!view.ratesAvailable && (
            <p role="alert" className="my-3">
              {t('ratesUnavailable')}
            </p>
          )}
          {view.portfolio ? (
            <Details
              report={view.portfolio}
              remove={(asset, date) => void removePrice(asset, date).then(refresh, () => setFailed(true))}
            />
          ) : (
            <p className="my-4">{t('empty')}</p>
          )}
          {view.assets.length + view.sources.length > 0 && (
            <Prices assets={view.assets} sources={view.sources} today={today} refresh={refresh} />
          )}
        </div>
      )}
    </section>
  );
}

function Details({ report: r, remove }: { report: Report; remove: (asset: string, date: string) => void }) {
  const t = useTranslations('portfolio');
  const locale = useLocale();
  const money = (value: string, signed = false) => formatMoney(value, r.currency, locale, signed);
  const day = (date: string) => formatDay(date, locale);
  const all = r.returns.at(-1)!;
  const names = (list: Report['returns']) => ({ periods: list.map((p) => t('periods.' + p.period)).join(', ') });
  const stale = r.returns.filter((p) => p.stale);
  const adjusted = r.returns.filter((p) => p.adjusted);
  const rate = ({ percent, yearly }: Rate) => (
    <td className="py-2 pl-2 text-right">
      {percent === null ? '—' : formatPercent(percent, locale)}
      {yearly !== null && yearly !== percent && (
        <span className={note + ' block'}>{t('yearly', { percent: formatPercent(yearly, locale) })}</span>
      )}
    </td>
  );
  return (
    <>
      <div className="mt-4 mb-3">
        <p className="text-[var(--muted)]">{t('value', { date: day(r.until) })}</p>
        <p className="text-3xl font-semibold tracking-tight proportional-nums">{money(r.value)}</p>
        <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
          <div>
            <dt className={note}>{t('invested')}</dt>
            <dd>{money(r.invested)}</dd>
          </div>
          <div>
            <dt className={note}>{t('gain')}</dt>
            <dd>{money(all.gain, true)}</dd>
          </div>
        </dl>
      </div>
      <ValueChart points={r.points} currency={r.currency} />

      <h2 className={heading}>{t('returns')}</h2>
      <p className={note}>{t('returnsHint')}</p>
      <table className="mt-2 w-full wrap-normal">
        <thead className={note}>
          <tr>
            <th className="py-1 text-left font-normal">{t('period')}</th>
            <th className="py-1 pl-2 text-right font-normal">{t('gain')}</th>
            <th className="py-1 pl-2 text-right font-normal">{t('timeWeighted')}</th>
            <th className="py-1 pl-2 text-right font-normal">{t('moneyWeighted')}</th>
          </tr>
        </thead>
        <tbody>
          {r.returns.map((p) => (
            <tr key={p.period} className="border-t border-[var(--muted)]/20 align-top">
              <th className="py-2 text-left font-normal">{t('periods.' + p.period)}</th>
              <td className="py-2 pl-2 text-right">{money(p.gain, true)}</td>
              {rate(p.timeWeighted)}
              {rate(p.moneyWeighted)}
            </tr>
          ))}
        </tbody>
      </table>
      {stale.length > 0 && <p className={note}>⚠ {t('staleReturns', names(stale))}</p>}
      {adjusted.length > 0 && <p className={note}>⚠ {t('adjustedReturns', names(adjusted))}</p>}

      <h2 className={heading}>{t('holdings')}</h2>
      {!r.holdings.length && <p>{t('noHoldings')}</p>}
      {r.holdings.map((h) => (
        <div key={h.asset} className="border-b border-[var(--muted)]/20 py-2">
          <div className={row}>
            <span>
              <b>{h.asset}</b> · {formatNumber(h.quantity, locale)}
            </span>
            <span>
              <b>{money(h.value)}</b>
              {h.share !== null && ' · ' + formatPercent(h.share, locale, false)}
            </span>
          </div>
          <div className={row + ' ' + note}>
            <span>
              {t('price')} {formatNumber(h.price, locale)} {h.currency} · {day(h.date)} · {t('origin.' + h.origin)}
            </span>
            <span>
              {t('unrealized')} {money(h.result, true)}
              {h.resultPercent !== null && ` (${formatPercent(h.resultPercent, locale)})`}
            </span>
          </div>
          {h.stale && <p className="text-xs">⚠ {t('stale')}</p>}
        </div>
      ))}

      {r.unpriced.length > 0 && (
        <p className="mt-3">
          ⚠{' '}
          {t('unpriced', {
            assets: r.unpriced.map((u) => formatNumber(u.quantity, locale) + ' ' + u.asset).join(', '),
          })}
        </p>
      )}
      {r.missingRates.length > 0 && <p className="mt-3">⚠ {t('missingRates', { codes: r.missingRates.join(', ') })}</p>}
      {r.conflicts.map((c) => (
        <div key={c.asset + c.date} className={line}>
          <span className="min-w-0 flex-1">
            ⚠{' '}
            {t('conflict', {
              asset: c.asset,
              date: day(c.date),
              price: formatNumber(c.price, locale) + ' ' + c.currency,
              traded: formatNumber(c.traded, locale) + ' ' + c.tradedCurrency,
            })}
          </span>
          <button className={link} onClick={() => remove(c.asset, c.date)}>
            {t('removePrice')}
          </button>
        </div>
      ))}
      {r.unmatched > 0 && <p className={note + ' mt-3'}>{t('unmatched', { count: r.unmatched })}</p>}
      {r.adjustments.length > 0 && (
        <details className="mt-3">
          <summary className={summary}>{t('adjustments', { count: r.adjustments.length })}</summary>
          <p className={note}>{t('adjustmentsHint')}</p>
          {r.adjustments.map((a, i) => (
            <p key={i} className={line}>
              <span>
                {day(a.date)} · {a.account} · {t('reasons.' + a.reason)}
              </span>
              <b>
                {formatNumber(a.quantity, locale)} {a.asset}
              </b>
            </p>
          ))}
        </details>
      )}
      <p className={note + ' mt-3'}>{t('estimate')}</p>
    </>
  );
}
