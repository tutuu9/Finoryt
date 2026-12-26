'use client';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ApiError, post } from '@/lib/api';
import { formatAmount, formatDay } from '@/lib/format';
import { fileBase64 } from './finance-ui';

const headers: Record<string, string> = {
  OKX_EU: 'instId,billId,subType,side,fillPx,fillSz,fee,feeCcy,ts',
  BYBIT_EU: 'TradeID,BaseCoin,QuoteCoin,Side,ExecPrice,ExecValue,FilledQty,TradeTime,TradingFee,FeeToken',
  MEXC: 'id,symbol,baseAsset,quoteAsset,isBuyer,time,qty,quoteQty,price,commission,commissionAsset',
  XTB: 'date,orderId,fillId,kind,amount,currency,fee,instrument,symbol,quantity',
};
type Preview = {
  token?: string;
  profile?: string;
  sheet?: string;
  skippedRows?: number[];
  rows: number;
  eventsInserted: number;
  duplicates: number;
  balances?: {
    asset: string;
    status: 'CONSISTENT' | 'BROKEN' | 'UNCLEAR';
    row: number | null;
    from?: string;
    to?: string;
    opening?: string;
    closing?: string;
  }[];
  sample?: { date: string; kind: string; legs: { role: string; quantity: string; asset: string }[] }[];
};
const button = 'min-h-10 rounded-md bg-[var(--accent)] px-3 text-[var(--accent-fg)] disabled:opacity-50';

export function Statement({ id, source, refresh }: { id: string; source: string; refresh: () => Promise<unknown> }) {
  const t = useTranslations('finance');
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Preview>();
  const [error, setError] = useState('');
  async function submit(data: FormData) {
    setBusy(true);
    setError('');
    try {
      const file = data.get('file') as File;
      if (file.size > 750000 || !/\.(csv|xlsx)$/i.test(file.name)) throw new Error();
      const next = await post<Preview>('/api/v1/finance/statements/' + id, {
        content: await fileBase64(file),
        format: file.name.split('.').pop()?.toLowerCase(),
        confirm: result?.token,
        offset: data.get('offset') || undefined,
        currency:
          String(data.get('currency') || '')
            .trim()
            .toUpperCase() || undefined,
      });
      setResult(next);
      if (!next.token) await refresh();
    } catch (e) {
      setError(t('failed') + ' ' + (e instanceof ApiError ? e.code : ''));
      setResult(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="text-sm">
      <summary className="cursor-pointer py-3 text-[var(--accent)]">{t('upload')}</summary>
      <p>{t('limits')}</p>
      <details className="mt-2">
        <summary>{t('template')}</summary>
        <code className="my-2 block select-all text-xs">
          {headers[source === 'TRADING_212' ? 'XTB' : source] ??
            'id,date,description,kind,amount,currency,fee,received,receivedCurrency'}
        </code>
      </details>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <input
          className="block w-full py-3"
          aria-label={t('upload')}
          type="file"
          name="file"
          accept=".csv,.xlsx"
          required
          disabled={busy}
          onChange={() => {
            setResult(undefined);
            setError('');
          }}
        />
        <div className="grid gap-2 sm:grid-cols-2">
          {['MBANK', 'ZEN', 'XTB', 'REVOLUT'].includes(source) && (
            <label>
              {t('fallback')}
              <input
                name="currency"
                className="block w-full rounded border p-2"
                placeholder="PLN"
                pattern="[A-Za-z]{3}"
                disabled={busy}
                onChange={() => setResult(undefined)}
              />
            </label>
          )}
          <label>
            {t('offset')}
            <input
              name="offset"
              defaultValue="+00:00"
              required
              className="block w-full rounded border p-2"
              pattern="(\+|-)[0-9]{2}:[0-5][0-9]"
              disabled={busy}
              onChange={() => setResult(undefined)}
            />
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        {result && (
          <div role="status">
            {result.profile && (
              <p>
                {result.profile === 'template' ? t('template') : result.profile} · {result.sheet}
              </p>
            )}
            {!!result.skippedRows?.length && (
              <p>
                {t('skipped', { count: result.skippedRows.length })} ({result.skippedRows.slice(0, 20).join(', ')})
              </p>
            )}
            {!result.token && t('done') + ' · '}
            {t('count', { rows: result.rows, added: result.eventsInserted, duplicates: result.duplicates })}
            {result.balances?.map((b) => (
              <p key={b.asset} className="my-1">
                {b.status === 'CONSISTENT'
                  ? '✓ ' + t('balanceConsistent', { asset: b.asset })
                  : '⚠ ' +
                    t(b.status === 'BROKEN' ? 'balanceBroken' : 'balanceUnclear', { asset: b.asset, row: b.row ?? 0 })}
                {b.opening && b.closing && (
                  <span className="block tabular-nums">
                    {formatDay(b.from!, locale)}: {formatAmount(b.opening, b.asset, locale)} →{' '}
                    {formatDay(b.to!, locale)}: {formatAmount(b.closing, b.asset, locale)}
                  </span>
                )}
              </p>
            ))}
            {result.sample?.map((e, i) => (
              <p key={i} className="my-1 tabular-nums">
                {e.date} · {e.kind} · {e.legs.map((l) => [l.role, l.quantity, l.asset].join(' ')).join(' / ')}
              </p>
            ))}
          </div>
        )}
        <button className={button} disabled={busy || Boolean(result?.token && !result.rows)}>
          {t(result?.token ? 'confirm' : 'preview')}
        </button>
        {result?.token && (
          <button type="button" className="ml-3" disabled={busy} onClick={() => setResult(undefined)}>
            {t('cancel')}
          </button>
        )}
      </form>
    </details>
  );
}

export function Positions({ id, refresh }: { id: string; refresh: () => Promise<unknown> }) {
  const t = useTranslations('finance');
  const [rows, setRows] =
    useState<
      { ticker: string; quantity: string; unrealizedProfitLoss: string; currency: string; currentValue: string }[]
    >();
  const [error, setError] = useState(false);
  const [history, setHistory] = useState<Preview & { nextCursor: string | null; skippedFills: number }>();
  const [busy, loading] = useState(false);
  return (
    <div>
      <button
        className={button}
        onClick={async () => {
          setError(false);
          setRows(undefined);
          try {
            setRows(await post('/api/v1/accounts/' + id + '/positions'));
          } catch {
            setError(true);
          }
        }}
      >
        {t('positions')}
      </button>
      <button
        className={button + ' mt-2'}
        disabled={busy}
        onClick={async () => {
          if (!confirm(t('fillWarning'))) return;
          loading(true);
          setError(false);
          try {
            setHistory(
              await post('/api/v1/accounts/' + id + '/fills', {
                confirm: true,
                cursor: history?.nextCursor ?? undefined,
              }),
            );
            await refresh();
          } catch {
            setError(true);
          } finally {
            loading(false);
          }
        }}
      >
        {t(history?.nextCursor ? 'moreFills' : 'fills')}
      </button>
      {history && (
        <p role="status">
          {t('count', { rows: history.rows, added: history.eventsInserted, duplicates: history.duplicates })} ·{' '}
          {t('skipped', { count: history.skippedFills })}
        </p>
      )}
      {error && <p role="alert">{t('failed')}</p>}
      {rows && (
        <>
          <p>{t('snapshot')}</p>
          {!rows.length
            ? '—'
            : rows.map((r) => (
                <p key={r.ticker}>
                  {r.quantity} × {r.ticker} · {r.currentValue} {r.currency} ({r.unrealizedProfitLoss} {r.currency})
                </p>
              ))}
        </>
      )}
    </div>
  );
}
