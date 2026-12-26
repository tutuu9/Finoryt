'use client';
import { BackLink } from './back-link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { post, type EventDetail } from '@/lib/api';
import { errorCode } from './finance-ui';
import { button, card, Field, input, Notice, submitForm, title } from './ui';
import { useCode } from './use-code';

const TYPES = ['ADJUSTMENT', 'CRYPTO_PAYMENT', 'TRADE'] as const;
const LINE_KINDS = ['VC_ACQUISITION_COST', 'VC_DISPOSAL_REVENUE', 'VC_DISPOSAL_COST'] as const;
const dec = (v: FormDataEntryValue | null) =>
  String(v ?? '')
    .trim()
    .replace(',', '.');
const up = (v: FormDataEntryValue | null) =>
  String(v ?? '')
    .trim()
    .toUpperCase();

export function ManualOperation({ year }: { year?: string }) {
  const t = useTranslations('manual');
  const code = useCode();
  const router = useRouter();
  const [type, setType] = useState<(typeof TYPES)[number]>('ADJUSTMENT');
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async (form: FormData) => {
    setMsg(null);
    const body: Record<string, unknown> = {
      type,
      occurredAt: new Date(String(form.get('occurredAt'))).toISOString(),
      reason: form.get('reason'),
    };
    const note = String(form.get('note') ?? '').trim();
    if (note) body.note = note;
    if (type === 'ADJUSTMENT')
      body.lines = [
        { taxKind: form.get('lineKind'), amount: dec(form.get('amount')), currency: up(form.get('currency')) },
      ];
    if (type === 'CRYPTO_PAYMENT') {
      body.legs = [{ role: 'OUT', asset: up(form.get('outAsset')), quantity: dec(form.get('outQty')) }];
      body.counterValue = { amount: dec(form.get('amount')), currency: up(form.get('currency')) };
    }
    if (type === 'TRADE') {
      body.legs = [
        { role: 'OUT', asset: up(form.get('outAsset')), quantity: dec(form.get('outQty')) },
        { role: 'IN', asset: up(form.get('inAsset')), quantity: dec(form.get('inQty')) },
      ];
      if (dec(form.get('feeQty')))
        (body.legs as unknown[]).push({
          role: 'FEE',
          asset: up(form.get('feeAsset')),
          quantity: dec(form.get('feeQty')),
        });
    }
    try {
      const created = await post<EventDetail>('/api/v1/events/manual', body);
      router.push(`/operations/detail?id=${encodeURIComponent(created.id)}`);
    } catch (e) {
      setMsg(`${t('failed')}: ${code('error', errorCode(e) || 'NETWORK')}`);
    }
  };

  const decimal = { inputMode: 'decimal', pattern: '\\d+([.,]\\d+)?', className: input } as const;
  return (
    <section className="max-w-2xl space-y-4">
      <div>
        <BackLink href={year ? `/operations?year=${encodeURIComponent(year)}` : '/operations'}>{t('back')}</BackLink>
        <h1 className={title}>{t('title')}</h1>
        <p className="mt-1 text-sm text-muted">{t('hint')}</p>
      </div>
      <form onSubmit={submitForm(submit)} className={`${card} space-y-4`}>
        <Field label={t('type')}>
          <select value={type} onChange={(e) => setType(e.target.value as (typeof TYPES)[number])} className={input}>
            {TYPES.map((v) => (
              <option key={v} value={v}>
                {t(`types.${v}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('date')}>
          <input name="occurredAt" type="datetime-local" required className={input} />
        </Field>
        {type !== 'ADJUSTMENT' && (
          <div className="grid grid-cols-3 items-end gap-3">
            <Field label={t('outQty')} className="col-span-2">
              <input name="outQty" required {...decimal} />
            </Field>
            <Field label={t('asset')}>
              <input name="outAsset" required placeholder="BTC" className={input} />
            </Field>
          </div>
        )}
        {type === 'TRADE' && (
          <>
            <div className="grid grid-cols-3 items-end gap-3">
              <Field label={t('inQty')} className="col-span-2">
                <input name="inQty" required {...decimal} />
              </Field>
              <Field label={t('asset')}>
                <input name="inAsset" required placeholder="PLN" className={input} />
              </Field>
            </div>
            <div className="grid grid-cols-3 items-end gap-3">
              <Field label={t('feeQty')} className="col-span-2">
                <input name="feeQty" {...decimal} />
              </Field>
              <Field label={t('asset')}>
                <input name="feeAsset" placeholder="PLN" className={input} />
              </Field>
            </div>
          </>
        )}
        {type === 'ADJUSTMENT' && (
          <Field label={t('lineKind')}>
            <select name="lineKind" className={input}>
              {LINE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {code('amount', k)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {type !== 'TRADE' && (
          <div className="grid grid-cols-3 items-end gap-3">
            <Field label={type === 'CRYPTO_PAYMENT' ? t('counterValue') : t('amount')} className="col-span-2">
              <input name="amount" required {...decimal} />
            </Field>
            <Field label={t('currency')}>
              <input name="currency" defaultValue="PLN" maxLength={3} required className={input} />
            </Field>
          </div>
        )}
        <Field label={t('reason')}>
          <textarea name="reason" required minLength={3} maxLength={1000} className={input} rows={3} />
        </Field>
        <Field label={t('note')}>
          <input name="note" maxLength={500} className={input} />
        </Field>
        {msg && (
          <Notice tone="danger" role="alert">
            {msg}
          </Notice>
        )}
        <button className={button}>{t('save')}</button>
      </form>
    </section>
  );
}
