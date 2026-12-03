'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api, post, type EventSummary } from '@/lib/api';

const KINDS = ['VC_BUY', 'VC_SELL', 'VC_TO_VC', 'VC_PAYMENT', 'OWN_TRANSFER', 'FIAT_MOVEMENT', 'DERIVATIVE', 'MANUAL_ADJUSTMENT'] as const;
const LINE_KINDS = ['VC_ACQUISITION_COST', 'VC_DISPOSAL_REVENUE', 'VC_DISPOSAL_COST'] as const;
const NEEDS_AMOUNT = new Set(['VC_BUY', 'VC_SELL', 'VC_PAYMENT', 'MANUAL_ADJUSTMENT']);

function Decision({ event, onDone }: { event: EventSummary; onDone(): void }) {
  const t = useTranslations('review');
  const [kind, setKind] = useState<string>('OWN_TRANSFER');
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async (form: FormData) => {
    setMsg(null);
    const amount = String(form.get('amount') ?? '').trim().replace(',', '.');
    const lines = NEEDS_AMOUNT.has(kind) && amount ? [{ taxKind: form.get('lineKind'), amount, currency: String(form.get('currency') ?? 'PLN').toUpperCase() }] : undefined;
    try {
      await post(`/api/v1/events/${encodeURIComponent(event.id)}/classification`, { kind, reason: form.get('reason'), ...(lines && { lines }) });
      setMsg(t('saved'));
      onDone();
    } catch (e) {
      setMsg(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  return (
    <form action={submit} className="mt-2 space-y-2 text-sm">
      <select value={kind} onChange={(e) => setKind(e.target.value)} className="w-full rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30" aria-label={t('kind')}>
        {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
      </select>
      {NEEDS_AMOUNT.has(kind) && (
        <div className="grid grid-cols-3 gap-2">
          <select name="lineKind" className="col-span-3 rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30" aria-label={t('lineKind')}>
            {LINE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <input name="amount" inputMode="decimal" pattern="\d+([.,]\d+)?" placeholder={t('amount')} className="col-span-2 rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30" />
          <input name="currency" defaultValue="PLN" maxLength={3} placeholder={t('currency')} className="rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30" />
        </div>
      )}
      <input name="reason" required minLength={3} placeholder={t('reason')} className="w-full rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30" />
      <button className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-[var(--accent-fg)]">{t('save')}</button>
      {msg && <p className="text-[var(--muted)]">{msg}</p>}
    </form>
  );
}

export function Review({ year }: { year: number }) {
  const t = useTranslations('review');
  const [items, setItems] = useState<EventSummary[] | null>(null);
  const load = useCallback(async () => setItems((await api<{ items: EventSummary[] }>(`/api/v1/review?year=${year}&pageSize=100`)).items), [year]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-3">
      <Link href="/" className="text-sm text-[var(--accent)]">← {t('back')}</Link>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      {items?.length === 0 && <p className="text-[var(--muted)]">{t('empty')}</p>}
      {items?.map((e) => (
        <article key={e.id} className="rounded-xl bg-[var(--card)] p-3">
          <div className="flex justify-between text-sm">
            <span className="font-medium">{e.type}{e.channel ? ` · ${e.channel}` : ''}</span>
            <span className="text-[var(--muted)]">{e.occurredAt.slice(0, 10)} · {e.accountLabel}</span>
          </div>
          <p className="text-sm tabular-nums">{e.legs.map((l) => `${l.role} ${l.quantity} ${l.asset}`).join(' · ')}</p>
          <Link href={`/operations/detail?id=${encodeURIComponent(e.id)}`} className="text-xs text-[var(--accent)]">{t('details')} →</Link>
          <ul className="list-disc pl-5 text-xs text-[var(--muted)]">{e.classification?.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          <Decision event={e} onDone={load} />
        </article>
      ))}
    </section>
  );
}
