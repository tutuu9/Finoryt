'use client';
import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, post } from '@/lib/api';
import { formatDay } from '@/lib/format';
import {
  base,
  button,
  CurrencyField,
  DecimalField,
  decimalText,
  errorCode,
  fileBase64,
  heading,
  input,
  line,
  link,
  note,
  notice,
  summary,
  upperText,
} from './finance-ui';

export interface PriceSource {
  asset: string;
  origin: string;
  currency: string;
  count: number;
  from: string;
  to: string;
}
const pricePath = (asset: string, date?: string) =>
  base + '/prices/' + encodeURIComponent(asset) + (date ? '/' + date : '');

/** Removes one stored price, or every stored price of an asset. */
export const removePrice = (asset: string, date?: string) => api(pricePath(asset, date), { method: 'DELETE' });

/** Where prices come from: entered by hand, imported from a file or downloaded. */
export function Prices({
  assets,
  sources,
  today,
  refresh,
}: {
  assets: string[];
  sources: PriceSource[];
  today: string;
  refresh: () => void;
}) {
  const t = useTranslations('portfolio');
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed?: boolean }>();
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage(undefined);
    try {
      setMessage({ text: await action() });
      refresh();
    } catch (e) {
      const code = errorCode(e);
      const row = /^INVALID_ROW_(\d+)$/.exec(code)?.[1];
      setMessage({
        failed: true,
        text: row ? t('invalidRow', { row }) : code === 'INVALID_TABLE' ? t('invalidFile') : t('failed'),
      });
    } finally {
      setBusy(false);
    }
  }
  const options = assets.map((a) => (
    <option key={a} value={a}>
      {a}
    </option>
  ));
  return (
    <details className="mt-6">
      <summary className={summary}>{t('prices')}</summary>
      <p className={note}>{t('pricesHint')}</p>
      {message && (
        <p className={notice} role={message.failed ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      <h3 className={heading}>{t('enter')}</h3>
      <form
        className="grid grid-cols-2 items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const price = {
            asset: data.get('asset'),
            date: data.get('date'),
            price: decimalText(data, 'price'),
            currency: upperText(data, 'currency'),
          };
          void run(async () => {
            await api(base + '/prices', { method: 'PUT', body: JSON.stringify(price) });
            return t('saved');
          });
        }}
      >
        <label className="min-w-0">
          {t('asset')}
          <select name="asset" className={input} required>
            {options}
          </select>
        </label>
        <label className="min-w-0">
          {t('date')}
          <input name="date" type="date" className={input} required max={today} defaultValue={today} />
        </label>
        <DecimalField name="price" label={t('unitPrice')} />
        <CurrencyField label={t('currency')} />
        <button className={button} disabled={busy}>
          {t('savePrice')}
        </button>
      </form>
      <h3 className={heading}>{t('importPrices')}</h3>
      <p className={note}>{t('importHint')}</p>
      <code className="my-2 block text-xs select-all">date,asset,price,currency</code>
      <form
        className="grid grid-cols-2 items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const asset = data.get('target');
          void run(async () => {
            const result = await post<{ stored: number; manual: number; skipped: number }>(base + '/prices/import', {
              content: await fileBase64(data.get('prices') as File),
              ...(asset && { target: { asset, currency: upperText(data, 'currency') } }),
            });
            return t('imported', result);
          });
        }}
      >
        <input
          className="col-span-2 block w-full py-2"
          aria-label={t('importPrices')}
          type="file"
          name="prices"
          accept=".csv,.txt"
          required
          disabled={busy}
        />
        <label className="min-w-0">
          {t('target')}
          <select name="target" className={input}>
            <option value="">{t('fromFile')}</option>
            {options}
          </select>
        </label>
        <CurrencyField label={t('currency')} />
        <button className={button} disabled={busy}>
          {t('importFile')}
        </button>
      </form>
      {sources.length > 0 && (
        <>
          <h3 className={heading}>{t('stored')}</h3>
          {sources.map((s) => (
            <div key={[s.asset, s.origin, s.currency].join('|')} className={line}>
              <span>
                <b>{s.asset}</b> · {t('origin.' + s.origin)} · {s.count} × {s.currency}
                <span className={note + ' block'}>
                  {formatDay(s.from, locale)} – {formatDay(s.to, locale)}
                </span>
              </span>
              <button
                className={link}
                disabled={busy}
                onClick={() => {
                  if (!confirm(t('removeAll', { asset: s.asset }))) return;
                  void run(async () => {
                    await removePrice(s.asset);
                    return t('removed');
                  });
                }}
              >
                {t('remove')}
              </button>
            </div>
          ))}
        </>
      )}
    </details>
  );
}
