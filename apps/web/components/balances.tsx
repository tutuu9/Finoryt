'use client';
import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/lib/api';
import { formatAmount, formatDay } from '@/lib/format';
import { button, decimalText, DecimalField, heading, input, link, note, summary, upperText } from './finance-ui';

export interface BalanceCheck {
  id: string;
  account: string;
  asset: string;
  date: string;
  amount: string;
  origin: string;
  status: 'OPENING' | 'MATCHED' | 'DIFFERENCE';
  since: string | null;
  opening: string | null;
  expected: string | null;
  difference: string | null;
  suspects: { id: string; date: string; description: string; amount: string }[];
}
type Save = (path: string, data: object, method?: string) => Promise<boolean>;
const FIRST = 6;

/** Stated balances against recorded operations. A difference points to missing, extra or repeated operations. */
export function Balances({
  checks,
  assets,
  day,
  today,
  save,
}: {
  checks: BalanceCheck[];
  assets: string[];
  /** Suggested day: the end of the chosen month. */
  day: string;
  today: string;
  save: Save;
}) {
  const t = useTranslations('balances');
  const locale = useLocale();
  const [accounts, setAccounts] = useState<{ id: string; label: string }[]>([]);
  const [all, showAll] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<{ id: string; label: string }[]>('/api/v1/accounts').then(setAccounts, () => undefined);
  }, []);
  const change = async (path: string, data: object, method?: string) => {
    setBusy(true);
    const done = await save(path, data, method);
    setBusy(false);
    return done;
  };
  const list = [...checks].sort((a, b) => Number(b.status === 'DIFFERENCE') - Number(a.status === 'DIFFERENCE'));
  const amount = (value: string | null, asset: string, signed = false) =>
    formatAmount(value ?? '0', asset, locale, signed);
  return (
    <section>
      <h2 className={heading + ' !mt-0'}>{t('title')}</h2>
      <p className={note}>{t('hint')}</p>
      {!list.length && <p className="py-3">{t('empty')}</p>}
      <ul>
        {list.slice(0, all ? undefined : FIRST).map((c) => (
          <li key={c.id} className="border-b border-[var(--muted)]/20 py-2">
            <div className="flex justify-between gap-x-3">
              <span>
                {formatDay(c.date, locale)} · {c.account}{' '}
                <span className={note + ' whitespace-nowrap'}>({t('origin.' + c.origin)})</span>
              </span>
              <b>{amount(c.amount, c.asset)}</b>
            </div>
            <div className="flex items-center justify-between gap-x-3">
              <div className="min-w-0 flex-1">
                {c.status === 'DIFFERENCE' ? (
                  <>
                    <p>
                      ⚠ {t('difference')} <b>{amount(c.difference, c.asset, true)}</b>
                    </p>
                    <p className={note}>
                      {t('expected', { amount: amount(c.expected, c.asset), date: formatDay(c.since!, locale) })}
                    </p>
                  </>
                ) : (
                  <p className={note}>
                    {c.status === 'MATCHED'
                      ? '✓ ' + t('matched', { date: formatDay(c.since!, locale) })
                      : t('opening', { amount: amount(c.opening, c.asset) })}
                  </p>
                )}
                {c.suspects.length > 0 && (
                  <div className={note + ' mt-1'}>
                    {t('suspects')}
                    {c.suspects.map((s) => (
                      <p key={s.id}>
                        {formatDay(s.date, locale)} · {s.description} · {amount(s.amount, c.asset, true)}
                      </p>
                    ))}
                  </div>
                )}
              </div>
              <button
                className={link}
                disabled={busy}
                aria-label={t('remove') + ': ' + c.account + ', ' + c.asset + ', ' + c.date}
                onClick={() => {
                  if (confirm(t('confirmRemove'))) void change('/balances/' + c.id, {}, 'DELETE');
                }}
              >
                {t('remove')}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {!all && list.length > FIRST && (
        <button className={link} onClick={() => showAll(true)}>
          {t('more', { count: list.length - FIRST })}
        </button>
      )}
      <details>
        <summary className={summary}>{t('add')}</summary>
        <p className={note}>{t('addHint')}</p>
        <form
          className="grid grid-cols-2 items-end gap-3 py-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            const done = await change('/balances', {
              accountId: data.get('accountId'),
              asset: upperText(data, 'asset'),
              date: data.get('date'),
              amount: decimalText(data, 'balance'),
            });
            if (done) form.reset();
          }}
        >
          <label className="min-w-0">
            {t('account')}
            <select name="accountId" required className={input}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0">
            {t('asset')}
            <input
              name="asset"
              required
              list="balance-assets"
              maxLength={40}
              defaultValue="PLN"
              className={input + ' uppercase'}
              autoCapitalize="characters"
            />
          </label>
          <datalist id="balance-assets">
            {assets.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
          <label className="min-w-0">
            {t('date')}
            <input name="date" type="date" required max={today} defaultValue={day} className={input} />
          </label>
          <DecimalField name="balance" label={t('amount')} signed />
          <button className={button} disabled={busy || !accounts.length}>
            {t('save')}
          </button>
        </form>
      </details>
    </section>
  );
}
