import { z } from 'zod';
import { mapBybitEu, mapMexc, mapOkxEu } from '@finoryt/integrations';
import { assignIdempotencyKeys, FIAT_CURRENCIES, type LedgerEvent, type Leg, type SourceKind } from '@finoryt/ledger';
import { parseDecimal } from '@finoryt/shared';

type Row = Record<string, string>;
export type Account = { id: string; source: SourceKind };
export interface Entry {
  dataset: string;
  externalId?: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  legacyKey?: string;
  row: number;
  events: LedgerEvent[];
  financeKind: string | null;
}
export class RowError extends Error {
  constructor(readonly row: number) {
    super('Invalid or incomplete transaction');
  }
}
const check = (condition: unknown) => {
  if (!condition) throw new Error('Invalid field');
};
export const amount = z.string().regex(/^\d{1,20}(\.\d{1,18})?$/);
/** Above zero. One pattern, because a refinement also runs on text that is not a number. */
export const positive = z.string().regex(/^(?=[\d.]*[1-9])\d{1,20}(\.\d{1,18})?$/);
export const fiat = z.string().refine((c) => FIAT_CURRENCIES.has(c));
function decimal(value: string | undefined, signed = false) {
  const raw = (value ?? '').replace(',', '.');
  if (/\s/.test(raw)) check(/^-?\d{1,3}([ \u00a0]\d{3})+(\.\d+)?$/.test(raw));
  const text = raw.replace(/[ \u00a0]/g, '');
  amount.parse(signed ? text.replace(/^-/, '') : text);
  return parseDecimal(text, 'value');
}
function date(value: string) {
  // Date-only statements are booking days. Noon UTC preserves the Warsaw day year-round.
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return z.iso.date().parse(value) + 'T12:00:00.000Z';
  return new Date(z.iso.datetime({ offset: true }).parse(value)).toISOString();
}
function external(value: string | undefined) {
  return z
    .string()
    .regex(/^[A-Za-z0-9._/-]{1,128}$/)
    .parse(value);
}

function spot(account: Account, r: Row, row: number): Entry[] {
  const id = account.id;
  const okx = account.source === 'OKX_EU';
  const bybit = account.source === 'BYBIT_EU';
  const mexc = account.source === 'MEXC';
  check(okx || bybit || mexc);
  external(okx ? r.billId : bybit ? r.TradeID : r.id);
  const fee = okx ? r.fee : bybit ? r.TradingFee : r.commission;
  check(fee && /^-?\d{1,20}(\.\d{1,18})?$/.test(fee));
  const price = okx ? r.fillPx : bybit ? r.ExecPrice : r.price;
  const size = okx ? r.fillSz : bybit ? r.FilledQty : r.qty;
  for (const n of [price, size, ...(okx ? [] : [bybit ? r.ExecValue : r.quoteQty])]) {
    check(parseDecimal(amount.parse(n), 'amount').gt(0));
  }
  if (mexc) {
    check(['true', 'false'].includes(r.isBuyer!) && (!r.isSelfTrade || r.isSelfTrade === 'false'));
    check(r.symbol === r.baseAsset! + r.quoteAsset!);
  }
  const mapped = okx
    ? mapOkxEu(id, { 'spot-fills': [r] })
    : bybit
      ? mapBybitEu(id, { 'trade-1': [r] })
      : mapMexc(id, {
          symbols: [{ symbol: r.symbol, baseAsset: r.baseAsset, quoteAsset: r.quoteAsset }],
          'spot-trades': [{ ...r, isBuyer: r.isBuyer === 'true', isSelfTrade: false }],
        });
  check(!mapped.issues.length && mapped.events[0]?.type === 'TRADE');
  for (const event of mapped.events) {
    for (const leg of event.legs) amount.parse(leg.quantity);
    if (event.type === 'TRADE') check(event.legs[0]?.asset !== event.legs[1]?.asset);
  }
  return mapped.rawRecords.map((raw) => ({
    ...raw,
    row,
    events: mapped.events.filter((e) => e.rawKeys.includes(raw.idempotencyKey)),
    financeKind: null,
  }));
}

// Finoryt v1 statement columns and selected bank header variants. Monetary values are gross.
function personal(account: Account, r: Row) {
  const broker = ['XTB', 'TRADING_212'].includes(account.source);
  check(broker || ['MBANK', 'REVOLUT', 'ZEN'].includes(account.source));
  const booking = r.date ?? r.Date ?? r['Completed Date']?.split(' ')[0] ?? r['#Data operacji'];
  const occurredAt = date(booking!);
  if ('State' in r) check(r.State === 'COMPLETED');
  const note = r.description ?? r.Description ?? r['#Opis operacji'] ?? '';
  const action = r.kind?.toUpperCase();
  if (action && ['SPLIT', 'REVERSE_SPLIT', 'RENAME', 'MERGER', 'SPINOFF', 'STOCK_DIVIDEND'].includes(action)) {
    check(
      broker &&
        (!r.amount || decimal(r.amount, true).isZero()) &&
        (!r.fee || decimal(r.fee).isZero()) &&
        !r.received &&
        !r.receivedCurrency,
    );
    const instrument = z.enum(['STOCK', 'ETF', 'SECURITY']).parse(r.instrument);
    const asset = (symbol?: string) =>
      instrument +
      ':' +
      z
        .string()
        .regex(/^[A-Z0-9._-]{1,30}$/)
        .parse(symbol);
    const old = asset(r.symbol);
    const next = r.newSymbol ? asset(r.newSymbol) : old;
    const target = decimal(r.newQuantity);
    check(target.gt(0));
    const legs: Leg[] = [];
    if (action === 'STOCK_DIVIDEND' || action === 'SPINOFF') {
      check(!r.quantity && (action === 'SPINOFF') === (old !== next));
    } else {
      const before = decimal(r.quantity);
      check(before.gt(0));
      if (action === 'SPLIT') check(old === next && before.lt(target));
      if (action === 'REVERSE_SPLIT') check(old === next && before.gt(target));
      if (action === 'RENAME') check(old !== next && before.eq(target));
      if (action === 'MERGER') check(old !== next);
      legs.push({ role: 'OUT', asset: old, quantity: before.toFixed() });
    }
    legs.push({ role: 'IN', asset: next, quantity: target.toFixed() });
    const event = {
      type: 'ADJUSTMENT' as const,
      occurredAt,
      legs,
      note,
      ...(action === 'SPINOFF' && { relatedAsset: old }),
    };
    return { event, kind: action, externalId: external(r.fillId || r.id || r.ID) };
  }
  const raw = r.amount ?? r.Amount ?? r['#Kwota'];
  const suffix = account.source === 'MBANK' ? raw?.match(/\s+([A-Z]{3})$/) : null;
  const currency = fiat.parse(r.currency ?? r.Currency ?? r['#Waluta'] ?? suffix?.[1]);
  if (suffix) check(suffix[1] === currency);
  const money = decimal(suffix ? raw!.slice(0, suffix.index) : raw, true);
  const fee = decimal(r.fee ?? r.Fee ?? '0');
  check(!money.isZero());
  const legs: Leg[] = [{ role: money.gt(0) ? 'IN' : 'OUT', asset: currency, quantity: money.abs().toFixed() }];
  let kind = r.kind?.toUpperCase();
  if (!kind && r.Type && /TRANSFER|EXCHANGE|TOPUP/i.test(r.Type)) kind = 'TRANSFER';
  if (!kind) {
    check(!broker);
    kind = money.gt(0) ? 'INCOME' : 'EXPENSE';
  }
  let type: LedgerEvent['type'] = money.gt(0) ? 'FIAT_DEPOSIT' : 'FIAT_WITHDRAWAL';
  if (kind === 'BUY' || kind === 'SELL') {
    check(broker && (kind === 'BUY') === money.lt(0) && !r.received && !r.receivedCurrency);
    const instrument = z.enum(['STOCK', 'ETF', 'SECURITY']).parse(r.instrument);
    const symbol = z
      .string()
      .regex(/^[A-Z0-9._-]{1,30}$/)
      .parse(r.symbol);
    const quantity = decimal(r.quantity);
    check(quantity.gt(0));
    legs.push({ role: kind === 'BUY' ? 'IN' : 'OUT', asset: instrument + ':' + symbol, quantity: quantity.toFixed() });
    type = 'TRADE';
  } else if (kind === 'FX') {
    const received = decimal(r.received);
    const asset = fiat.parse(r.receivedCurrency);
    check(money.lt(0) && received.gt(0) && asset !== currency && !r.symbol && !r.quantity);
    legs.push({ role: 'IN', asset, quantity: received.toFixed() });
    type = 'TRADE';
  } else {
    check(
      kind === 'TRANSFER' ||
        kind === 'EXCHANGE' ||
        (!broker && kind === 'BANK_TRANSFER') ||
        (kind === 'INCOME' && money.gt(0)) ||
        (kind === 'EXPENSE' && money.lt(0)),
    );
    check(!r.quantity && !r.symbol && !r.received && !r.receivedCurrency);
  }
  if (fee.gt(0)) legs.push({ role: 'FEE', asset: fiat.parse(r.feeCurrency || currency), quantity: fee.toFixed() });
  const id = r.fillId || r.id || r.ID || r['Transaction ID'];
  if (broker && type === 'TRADE' && kind !== 'FX') check(id);
  const event = { type, occurredAt, legs, note };
  return { event, kind, ...(id && { externalId: external(id) }) };
}

export function normalize(account: Account, rows: Row[]): Entry[] {
  const isSpot = ['OKX_EU', 'BYBIT_EU', 'MEXC'].includes(account.source);
  const parsed = rows.map((r, i) => {
    try {
      if (isSpot) return { entries: spot(account, r, i + 2) };
      return { data: personal(account, r), row: i + 2, payload: r };
    } catch {
      throw new RowError(i + 2);
    }
  });
  const dataset = 'statement-v1';
  const keys = assignIdempotencyKeys(
    parsed.map((p) => ({ dataset, externalId: p.data?.externalId, payload: { ...p.data?.event, kind: p.data?.kind } })),
  );
  return parsed.flatMap((p, i): Entry[] => {
    if (p.entries) return p.entries;
    const { event, kind, externalId } = p.data;
    const idempotencyKey = keys[i]!;
    return [
      {
        dataset,
        idempotencyKey,
        ...(externalId && { externalId }),
        payload: p.payload,
        row: p.row,
        financeKind: kind,
        events: [
          {
            ...event,
            accountId: account.id,
            source: account.source,
            id: account.id + ':' + idempotencyKey,
            rawKeys: [idempotencyKey],
          },
        ],
      },
    ];
  });
}
