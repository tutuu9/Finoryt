'use client';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, formatPln, post, type CarryForward as View } from '@/lib/api';
import { disclosure, Field, input, link, Notice, secondary, submitForm } from './ui';
import { errorCode } from './finance-ui';
import { useCode } from './use-code';

/** Carry-forward of excess costs from the previous year (#34); changes mark the calculation stale. */
export function CarryForward({ year, onChange }: { year: number; onChange(): void }) {
  const t = useTranslations('carry');
  const locale = useLocale();
  const code = useCode();
  const [view, setView] = useState<View | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await api<View>(`/api/v1/tax-years/${year}/carry-forward`));
    } catch {
      setView(null); // the summary above reports that the data did not load
    }
  }, [year]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = async (body: unknown) => {
    setMsg(null);
    try {
      setView(await post<View>(`/api/v1/tax-years/${year}/carry-forward`, body));
      onChange();
      return true;
    } catch (e) {
      setMsg(`${t('failed')}: ${code('error', errorCode(e) || 'NETWORK')}`);
    }
  };

  if (!view) return null;
  const hasSnapshotCandidate = view.candidates.some(
    (c) => c.origin === 'FINORYT_SNAPSHOT' && c.amount === view.snapshotSuggestion?.amount,
  );
  return (
    <details id="carry-forward" className="scroll-m-20 text-sm" open={view.discrepancy || undefined}>
      <summary className={disclosure}>{t('title', { year: view.fromYear })}</summary>
      <div className="space-y-3 pb-3">
        <p className="text-xs text-muted">{t('hint')}</p>
        {view.discrepancy && <Notice>{t('discrepancy')}</Notice>}
        <ul className="space-y-1">
          {view.candidates.map((c) => (
            <li key={c.id}>
              <label className="flex min-h-11 items-start gap-2 py-2">
                <input
                  type="radio"
                  name={`carry-${year}`}
                  checked={c.selected}
                  onChange={() => void change({ action: 'select', id: c.id })}
                />
                <span>
                  <span className="font-medium tabular-nums">{formatPln(c.amount, locale)}</span> ·{' '}
                  {t(`origin.${c.origin}`)}
                  {c.evidence && <span className="block text-xs text-muted">{c.evidence}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {view.snapshotSuggestion && !hasSnapshotCandidate && (
          <button onClick={() => void change({ action: 'snapshot' })} className={link}>
            {t('useSnapshot', { amount: formatPln(view.snapshotSuggestion.amount, locale) })}
          </button>
        )}
        <form
          onSubmit={submitForm((f) =>
            change({
              action: 'manual',
              amount: String(f.get('amount') ?? '')
                .trim()
                .replace(',', '.'),
              evidence: f.get('evidence'),
            }),
          )}
          className="space-y-2"
        >
          <Field label={t('amount')}>
            <input name="amount" required inputMode="decimal" pattern="\d+([.,]\d{1,2})?" className={input} />
          </Field>
          <Field label={t('evidence')}>
            <input name="evidence" required minLength={3} className={input} />
          </Field>
          <button className={secondary}>{t('add')}</button>
        </form>
        {msg && (
          <Notice tone="danger" role="alert">
            {msg}
          </Notice>
        )}
      </div>
    </details>
  );
}
