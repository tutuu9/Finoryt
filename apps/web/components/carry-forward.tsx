'use client';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { api, formatPln, post, type CarryForward as View } from '@/lib/api';

const input = 'w-full rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30';

/** Carry-forward of excess costs from the previous year (#34); changes mark the calculation stale. */
export function CarryForward({ year, onChange }: { year: number; onChange(): void }) {
  const t = useTranslations('carry');
  const locale = useLocale();
  const [view, setView] = useState<View | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => setView(await api<View>(`/api/v1/tax-years/${year}/carry-forward`)), [year]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = async (body: unknown) => {
    setMsg(null);
    try {
      setView(await post<View>(`/api/v1/tax-years/${year}/carry-forward`, body));
      onChange();
    } catch (e) {
      setMsg(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  if (!view) return null;
  const hasSnapshotCandidate = view.candidates.some((c) => c.origin === 'FINORYT_SNAPSHOT' && c.amount === view.snapshotSuggestion?.amount);
  return (
    <details id="carry-forward" className="scroll-m-4 space-y-2 rounded-xl bg-[var(--card)] p-3 text-sm" open={view.discrepancy || undefined}>
      <summary>{t('title', { year: view.fromYear })}</summary>
      <p className="mt-2 text-xs text-[var(--muted)]">{t('hint')}</p>
      {view.discrepancy && <p className="text-amber-600">{t('discrepancy')}</p>}
      <ul className="space-y-1">
        {view.candidates.map((c) => (
          <li key={c.id}>
            <label className="flex items-start gap-2">
              <input type="radio" name={`carry-${year}`} checked={c.selected} onChange={() => void change({ action: 'select', id: c.id })} />
              <span>
                <span className="font-medium tabular-nums">{formatPln(c.amount, locale)}</span> · {t(`origin.${c.origin}`)}
                {c.evidence && <span className="block text-xs text-[var(--muted)]">{c.evidence}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {view.snapshotSuggestion && !hasSnapshotCandidate && (
        <button onClick={() => void change({ action: 'snapshot' })} className="text-[var(--accent)]">
          {t('useSnapshot', { amount: formatPln(view.snapshotSuggestion.amount, locale) })}
        </button>
      )}
      <form action={(f) => void change({ action: 'manual', amount: String(f.get('amount') ?? '').trim().replace(',', '.'), evidence: f.get('evidence') })} className="space-y-2">
        <input name="amount" required inputMode="decimal" pattern="\d+([.,]\d{1,2})?" placeholder={t('amount')} className={input} />
        <input name="evidence" required minLength={3} placeholder={t('evidence')} className={input} />
        <button className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-[var(--accent-fg)]">{t('add')}</button>
      </form>
      {msg && <p className="text-[var(--muted)]">{msg}</p>}
    </details>
  );
}
