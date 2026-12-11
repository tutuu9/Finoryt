'use client';
import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { post, type EventDetail } from '@/lib/api';

const kinds = [
  'VC_BUY',
  'VC_SELL',
  'VC_TO_VC',
  'VC_PAYMENT',
  'OWN_TRANSFER',
  'FIAT_MOVEMENT',
  'FIAT_EXCHANGE',
  'DERIVATIVE',
  'MANUAL_ADJUSTMENT',
] as const;
const lineKinds = ['VC_ACQUISITION_COST', 'VC_DISPOSAL_REVENUE', 'VC_DISPOSAL_COST'] as const;
const needsAmount = new Set(['VC_BUY', 'VC_SELL', 'VC_PAYMENT', 'MANUAL_ADJUSTMENT']);
const input = 'min-h-11 w-full min-w-0 rounded-md border border-[var(--muted)]/50 bg-[var(--bg)] px-2';

export function Decision({ id, onDone }: { id: string; onDone(updated: EventDetail): void }) {
  const t = useTranslations('review');
  const lineLabel = useTranslations('summary.entryKind');
  const [kind, setKind] = useState('');
  const [rows, setRows] = useState([0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const defaultLine = kind === 'VC_SELL' || kind === 'VC_PAYMENT' ? 'VC_DISPOSAL_REVENUE' : 'VC_ACQUISITION_COST';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason')).trim();
    const lines = needsAmount.has(kind)
      ? rows.map((row) => ({
          taxKind: form.get(`lineKind-${row}`),
          amount: String(form.get(`amount-${row}`)).replace(',', '.'),
          currency: String(form.get(`currency-${row}`)).toUpperCase(),
        }))
      : undefined;
    setError(false);
    setBusy(true);
    try {
      const updated = await post<EventDetail>(`/api/v1/events/${encodeURIComponent(id)}/classification`, {
        kind,
        reason,
        lines,
      });
      onDone(updated);
    } catch {
      setError(true);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-2 text-sm">
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <label className="grid gap-1">
          {t('kind')}
          <select
            required
            value={kind}
            className={input}
            onChange={(e) => {
              setKind(e.target.value);
              setRows([0]);
            }}
          >
            <option value="" disabled>
              {t('choose')}
            </option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </select>
        </label>
        {needsAmount.has(kind) && (
          <div key={kind} className="divide-y divide-[var(--muted)]/30">
            {rows.map((row, index) => (
              <div key={row} className="grid grid-cols-3 gap-2 py-2">
                <label className="col-span-3 grid gap-1">
                  {t('lineKind')}
                  <select
                    name={`lineKind-${row}`}
                    defaultValue={index === 0 ? defaultLine : 'VC_DISPOSAL_COST'}
                    className={input}
                  >
                    {lineKinds.map((k) => (
                      <option key={k} value={k}>
                        {lineLabel(k)}
                      </option>
                    ))}
                  </select>
                </label>
                <input
                  name={`amount-${row}`}
                  required
                  inputMode="decimal"
                  pattern="\d+([.,]\d+)?"
                  aria-label={t('amount')}
                  placeholder={t('amount')}
                  className={`col-span-2 tabular-nums ${input}`}
                />
                <input
                  name={`currency-${row}`}
                  required
                  defaultValue="PLN"
                  pattern="[a-zA-Z]{3}"
                  maxLength={3}
                  aria-label={t('currency')}
                  className={`uppercase ${input}`}
                />
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="col-span-3 min-h-11 justify-self-end text-[var(--accent)]"
                    onClick={() => setRows(rows.filter((r) => r !== row))}
                  >
                    {t('removeLine', { number: index + 1 })}
                  </button>
                )}
              </div>
            ))}
            {rows.length < 20 && (
              <button
                type="button"
                className="min-h-11 text-[var(--accent)]"
                onClick={() => setRows([...rows, Math.max(...rows) + 1])}
              >
                + {t('addLine')}
              </button>
            )}
          </div>
        )}
        <input
          name="reason"
          required
          minLength={3}
          maxLength={1000}
          aria-label={t('reason')}
          placeholder={t('reason')}
          className={input}
        />
        <button className="min-h-11 rounded-md bg-[var(--accent)] px-4 font-medium text-[var(--accent-fg)] disabled:opacity-50">
          {t('save')}
        </button>
      </fieldset>
      {error && (
        <p role="alert" className="mt-2 text-red-600">
          {t('failed')}
        </p>
      )}
    </form>
  );
}
