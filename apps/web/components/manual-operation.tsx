'use client';
import { BackLink } from './back-link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { post, type EventDetail } from '@/lib/api';

const TYPES = ['ADJUSTMENT', 'CRYPTO_PAYMENT', 'TRADE'] as const;
const LINE_KINDS = ['VC_ACQUISITION_COST', 'VC_DISPOSAL_REVENUE', 'VC_DISPOSAL_COST'] as const;
const input = 'w-full rounded-md bg-transparent p-2 ring-1 ring-[var(--muted)]/30';
const dec = (v: FormDataEntryValue | null) => String(v ?? '').trim().replace(',', '.');
const up = (v: FormDataEntryValue | null) => String(v ?? '').trim().toUpperCase();

export function ManualOperation({ year }: { year?: string }) {
  const t = useTranslations('manual');
  const router = useRouter();
  const [type, setType] = useState<(typeof TYPES)[number]>('ADJUSTMENT');
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async (form: FormData) => {
    setMsg(null);
    const body: Record<string, unknown> = { type, occurredAt: new Date(String(form.get('occurredAt'))).toISOString(), reason: form.get('reason') };
    const note = String(form.get('note') ?? '').trim();
    if (note) body.note = note;
    if (type === 'ADJUSTMENT') body.lines = [{ taxKind: form.get('lineKind'), amount: dec(form.get('amount')), currency: up(form.get('currency')) }];
    if (type === 'CRYPTO_PAYMENT') {
      body.legs = [{ role: 'OUT', asset: up(form.get('outAsset')), quantity: dec(form.get('outQty')) }];
      body.counterValue = { amount: dec(form.get('amount')), currency: up(form.get('currency')) };
    }
    if (type === 'TRADE') {
      body.legs = [
        { role: 'OUT', asset: up(form.get('outAsset')), quantity: dec(form.get('outQty')) },
        { role: 'IN', asset: up(form.get('inAsset')), quantity: dec(form.get('inQty')) },
      ];
      if (dec(form.get('feeQty'))) (body.legs as unknown[]).push({ role: 'FEE', asset: up(form.get('feeAsset')), quantity: dec(form.get('feeQty')) });
    }
    try {
      const created = await post<EventDetail>('/api/v1/events/manual', body);
      router.push(`/operations/detail?id=${encodeURIComponent(created.id)}`);
    } catch (e) {
      setMsg(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  return (
    <section className="space-y-3">
      <BackLink href={year ? `/operations?year=${encodeURIComponent(year)}` : '/operations'}>{t('back')}</BackLink>
      <h1 className="text-xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-[var(--muted)]">{t('hint')}</p>
      <form action={submit} className="space-y-2 text-sm">
        <select value={type} onChange={(e) => setType(e.target.value as (typeof TYPES)[number])} className={input} aria-label={t('type')}>
          {TYPES.map((v) => <option key={v} value={v}>{t(`types.${v}`)}</option>)}
        </select>
        <label className="block">
          <span className="text-[var(--muted)]">{t('date')}</span>
          <input name="occurredAt" type="datetime-local" required className={input} />
        </label>
        {type !== 'ADJUSTMENT' && (
          <div className="grid grid-cols-3 gap-2">
            <input name="outQty" required inputMode="decimal" pattern="\d+([.,]\d+)?" placeholder={t('outQty')} className={`${input} col-span-2`} />
            <input name="outAsset" required placeholder="BTC" className={input} />
          </div>
        )}
        {type === 'TRADE' && (
          <>
            <div className="grid grid-cols-3 gap-2">
              <input name="inQty" required inputMode="decimal" pattern="\d+([.,]\d+)?" placeholder={t('inQty')} className={`${input} col-span-2`} />
              <input name="inAsset" required placeholder="PLN" className={input} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input name="feeQty" inputMode="decimal" pattern="\d+([.,]\d+)?" placeholder={t('feeQty')} className={`${input} col-span-2`} />
              <input name="feeAsset" placeholder="PLN" className={input} />
            </div>
          </>
        )}
        {type === 'ADJUSTMENT' && (
          <select name="lineKind" className={input} aria-label={t('lineKind')}>
            {LINE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        )}
        {type !== 'TRADE' && (
          <div className="grid grid-cols-3 gap-2">
            <input name="amount" required inputMode="decimal" pattern="\d+([.,]\d+)?" placeholder={type === 'CRYPTO_PAYMENT' ? t('counterValue') : t('amount')} className={`${input} col-span-2`} />
            <input name="currency" defaultValue="PLN" maxLength={3} required className={input} aria-label={t('currency')} />
          </div>
        )}
        <textarea name="reason" required minLength={3} maxLength={1000} placeholder={t('reason')} className={input} rows={3} />
        <input name="note" maxLength={500} placeholder={t('note')} className={input} />
        <button className="w-full rounded-md bg-[var(--accent)] p-2 text-[var(--accent-fg)]">{t('save')}</button>
        {msg && <p className="text-[var(--muted)]">{msg}</p>}
      </form>
    </section>
  );
}
