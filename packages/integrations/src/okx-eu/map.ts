/**
 * OKX EU raw API records → ledger events (FIN-023, #19).
 * Field meanings: https://my.okx.com/docs-v5/en/ (checked 2026-11-29), see docs/integrations/okx-eu.md.
 *
 * Source of truth per operation (prevents double counting):
 * | Operation            | Taken from          | Ignored elsewhere                                   |
 * |----------------------|---------------------|-----------------------------------------------------|
 * | Spot trades          | spot-fills          | trading-bills (same trades as balance changes)       |
 * | Convert              | convert-history     | funding-bills 272/273/200 that match a convert trade |
 * | Crypto deposits      | deposits            | funding-bills type 1 (crypto)                        |
 * | Crypto withdrawals   | withdrawals (+fee)  | funding-bills types 2, 13, 221, 222 (crypto)         |
 * | Fiat deposits/wdr.   | funding-bills 1 / 2 | — (fiat is not in the crypto deposit/withdrawal API)  |
 * | Rewards / P2P / misc | funding-bills       | —                                                    |
 * | Derivatives P&L      | trading-bills       | — (FUTURES/SWAP/OPTION/MARGIN bills → review)        |
 * Internal moves between own OKX accounts (funding↔trading, earn subscription/redemption) create no event.
 * Verified on a real account (2026-12-01): fill `subType` does not encode the direction (a buy fill came
 * with subType 2), so the direction is taken from `side` only.
 */
import { Dec, parseDecimal } from '@finoryt/shared';
import { assignIdempotencyKeys, FIAT_CURRENCIES, type Channel, type EventType, type Leg, type LedgerEvent, type RawRecord } from '@finoryt/ledger';

export const OKX_MAPPER_VERSION = '0.3.0';

type Row = Record<string, unknown>;

export interface OkxDatasets {
  'spot-fills'?: readonly Row[];
  'convert-history'?: readonly Row[];
  deposits?: readonly Row[];
  withdrawals?: readonly Row[];
  'funding-bills'?: readonly Row[];
  'trading-bills'?: readonly Row[];
}

export interface MapIssue {
  dataset: string;
  rawKey: string;
  message: string;
}

export interface OkxMapResult {
  rawRecords: RawRecord[];
  events: LedgerEvent[];
  /** Records intentionally not turned into events, with the reason (counts only). */
  skipped: Record<string, number>;
  /** Records that could not be parsed; they never disappear silently. */
  issues: MapIssue[];
}

const EXTERNAL_ID: Record<keyof OkxDatasets, string> = {
  'spot-fills': 'billId',
  'convert-history': 'tradeId',
  deposits: 'depId',
  withdrawals: 'wdId',
  'funding-bills': 'billId',
  'trading-bills': 'billId',
};

// ---- funding bill types (GET /api/v5/asset/bills-history) --------------------------------------
/** Covered by the deposit/withdrawal datasets. */
const BILL_COVERED = new Set(['1', '2', '13', '221', '222']);
/** Moves between own OKX accounts / products: no economic change of ownership. */
const BILL_INTERNAL = new Set([
  '20', '21', '22', '23', '130', '131', '284', '285', '286', '287', '288', '289',
  '75', '76', '80', '82', '137', '160', '163', '202', '203', '205', '207', '210', '225', '226', '228',
  '240', '241', '249', '250', '252', '304', '305', '306', '339', '340', '341', '342', '348', '349',
  '175', '177', '178', '180', '212', '215',
  // 326/327 "Data migration out/in": OKX moving the same balance between its own ledgers (seen 2026-12-03).
  '326', '327',
]);
/** Income-like credits: always manual review (R6). */
const BILL_REWARD = new Set([
  '28', '48', '49', '68', '72', '77', '83', '89', '139', '150', '151', '152', '162', '172', '173', '185', '189',
  '199', '204', '209', '227', '229', '232', '233', '242', '251', '263', '265', '266', '299', '300', '307', '308',
  '309', '311', '314', '328', '333', '343', '344', '350',
]);
/** P2P / fiat orders: only the crypto side is in the bill; the fiat side must come from bank evidence. */
const BILL_P2P = new Set(['116', '117', '118']);
/** Convert-like bills: one bill per currency, paired by timestamp. */
const BILL_CONVERT = new Set(['200', '272', '273']);

/** Trading-account bills of these instrument types are derivative P&L, not spot trades. */
const DERIVATIVE_INST_TYPES = new Set(['FUTURES', 'SWAP', 'OPTION', 'MARGIN']);

class MapError extends Error {}

function text(row: Row, field: string): string {
  const value = row[field];
  if (typeof value === 'number') throw new MapError(`${field} is a JSON number; expected a string`);
  if (typeof value !== 'string' || value === '') throw new MapError(`missing ${field}`);
  return value;
}

function decimal(row: Row, field: string): InstanceType<typeof Dec> {
  return parseDecimal(text(row, field), field);
}

function instant(row: Row, field: string): string {
  const ms = text(row, field);
  if (!/^\d{13}$/.test(ms)) throw new MapError(`${field} is not a millisecond timestamp`);
  return new Date(Number(ms)).toISOString();
}

function asset(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z0-9]{2,20}$/.test(upper)) throw new MapError(`unexpected currency code`);
  return upper;
}

const str = (d: InstanceType<typeof Dec>): string => d.abs().toString();

export function mapOkxEu(accountId: string, datasets: OkxDatasets): OkxMapResult {
  const rawRecords: RawRecord[] = [];
  const events: LedgerEvent[] = [];
  const skipped: Record<string, number> = {};
  const issues: MapIssue[] = [];
  const skip = (reason: string, count = 1): void => void (skipped[reason] = (skipped[reason] ?? 0) + count);

  const raw = (dataset: keyof OkxDatasets): { row: Row; key: string }[] => {
    const rows = datasets[dataset] ?? [];
    const idField = EXTERNAL_ID[dataset];
    const keys = assignIdempotencyKeys(
      rows.map((payload) => {
        const id = payload[idField];
        return { dataset, externalId: typeof id === 'string' && id !== '' ? id : undefined, payload };
      }),
    );
    return rows.map((row, i) => {
      const key = keys[i] as string;
      const id = row[idField];
      rawRecords.push({
        source: 'OKX_EU',
        accountId,
        origin: 'API',
        dataset,
        ...(typeof id === 'string' && id !== '' && { externalId: id }),
        payload: row,
        idempotencyKey: key,
      });
      return { row, key };
    });
  };

  const event = (key: string, type: EventType, occurredAt: string, legs: Leg[], channel?: Channel, note?: string, rawKeys: string[] = [key]): LedgerEvent => ({
    id: `${accountId}:${key}`,
    source: 'OKX_EU',
    accountId,
    type,
    ...(channel && { channel }),
    occurredAt,
    legs,
    rawKeys,
    ...(note && { note }),
  });

  const guard = (dataset: string, key: string, fn: () => void): void => {
    try {
      fn();
    } catch (error) {
      if (!(error instanceof MapError) && !(error instanceof TypeError)) throw error;
      issues.push({ dataset, rawKey: key, message: (error as Error).message });
    }
  };

  // ---- spot fills ----------------------------------------------------------------------------
  for (const { row, key } of raw('spot-fills')) {
    guard('spot-fills', key, () => {
      const [baseCode, quoteCode, extra] = text(row, 'instId').split('-');
      if (!baseCode || !quoteCode || extra) throw new MapError('instId is not BASE-QUOTE');
      const base = asset(baseCode);
      const quote = asset(quoteCode);
      const size = decimal(row, 'fillSz');
      const price = decimal(row, 'fillPx');
      const quoteAmount = size.times(price); // exact: gross value of the fill in the quote currency
      const side = text(row, 'side');
      const subType = text(row, 'subType');
      const at = instant(row, typeof row.fillTime === 'string' && row.fillTime !== '' ? 'fillTime' : 'ts');

      // subType 1/2 = ordinary trade; real data showed subType 2 on a buy, so `side` decides the direction.
      if ((subType !== '1' && subType !== '2') || (side !== 'buy' && side !== 'sell')) {
        events.push(event(key, 'UNKNOWN', at, [], 'SPOT', `Fill with subType ${subType} (${side}) needs review.`));
        return;
      }
      const legs: Leg[] =
        side === 'buy'
          ? [{ role: 'OUT', asset: quote, quantity: str(quoteAmount) }, { role: 'IN', asset: base, quantity: str(size) }]
          : [{ role: 'OUT', asset: base, quantity: str(size) }, { role: 'IN', asset: quote, quantity: str(quoteAmount) }];

      const fee = typeof row.fee === 'string' && row.fee !== '' ? decimal(row, 'fee') : new Dec(0);
      if (fee.isNegative() && !fee.isZero()) {
        legs.push({ role: 'FEE', asset: asset(text(row, 'feeCcy')), quantity: str(fee) });
      }
      events.push(event(key, 'TRADE', at, legs, 'SPOT'));
      if (fee.greaterThan(0)) {
        // maker rebate: income-like, never netted into the trade
        events.push({ ...event(`${key}:rebate`, 'REWARD', at, [{ role: 'IN', asset: asset(text(row, 'feeCcy')), quantity: str(fee) }], 'BONUS', 'Trading fee rebate.'), rawKeys: [key] });
      }
    });
  }

  // ---- convert history -----------------------------------------------------------------------
  const converts: { at: number; pair: string }[] = [];
  for (const { row, key } of raw('convert-history')) {
    guard('convert-history', key, () => {
      if (text(row, 'state') !== 'fullyFilled') return skip('convert-history: not fullyFilled');
      const base = asset(text(row, 'baseCcy'));
      const quote = asset(text(row, 'quoteCcy'));
      const baseSz = decimal(row, 'fillBaseSz');
      const quoteSz = decimal(row, 'fillQuoteSz');
      const side = text(row, 'side');
      const at = instant(row, 'ts');
      if (side !== 'buy' && side !== 'sell') throw new MapError(`unexpected side ${side}`);
      const legs: Leg[] =
        side === 'buy'
          ? [{ role: 'OUT', asset: quote, quantity: str(quoteSz) }, { role: 'IN', asset: base, quantity: str(baseSz) }]
          : [{ role: 'OUT', asset: base, quantity: str(baseSz) }, { role: 'IN', asset: quote, quantity: str(quoteSz) }];
      events.push(event(key, 'TRADE', at, legs, 'CONVERT'));
      converts.push({ at: Date.parse(at), pair: [base, quote].sort().join('/') });
    });
  }

  // ---- deposits / withdrawals -----------------------------------------------------------------
  for (const { row, key } of raw('deposits')) {
    guard('deposits', key, () => {
      const state = text(row, 'state');
      if (state !== '1' && state !== '2') return skip(`deposits: state ${state} (not credited)`);
      const ccy = asset(text(row, 'ccy'));
      const fiat = FIAT_CURRENCIES.has(ccy);
      events.push(event(key, fiat ? 'FIAT_DEPOSIT' : 'TRANSFER_IN', instant(row, 'ts'), [{ role: 'IN', asset: ccy, quantity: str(decimal(row, 'amt')) }], 'NETWORK'));
    });
  }
  for (const { row, key } of raw('withdrawals')) {
    guard('withdrawals', key, () => {
      const state = text(row, 'state');
      if (state !== '2') return skip(`withdrawals: state ${state} (not successful)`);
      const ccy = asset(text(row, 'ccy'));
      const legs: Leg[] = [{ role: 'OUT', asset: ccy, quantity: str(decimal(row, 'amt')) }];
      const fee = typeof row.fee === 'string' && row.fee !== '' ? decimal(row, 'fee') : new Dec(0);
      if (!fee.isZero()) legs.push({ role: 'FEE', asset: asset(typeof row.feeCcy === 'string' && row.feeCcy ? row.feeCcy : ccy), quantity: str(fee) });
      const fiat = FIAT_CURRENCIES.has(ccy);
      events.push(event(key, fiat ? 'FIAT_WITHDRAWAL' : 'TRANSFER_OUT', instant(row, 'ts'), legs, 'NETWORK'));
    });
  }

  // ---- funding bills ---------------------------------------------------------------------------
  const convertBills: { row: Row; key: string }[] = [];
  for (const { row, key } of raw('funding-bills')) {
    guard('funding-bills', key, () => {
      const type = text(row, 'type');
      const billCcy = asset(text(row, 'ccy'));
      if ((type === '1' || type === '2') && FIAT_CURRENCIES.has(billCcy)) {
        const chg = decimal(row, 'balChg');
        if (chg.isZero()) return skip('funding-bills: fiat bill with zero balance change');
        events.push(event(key, chg.isNegative() ? 'FIAT_WITHDRAWAL' : 'FIAT_DEPOSIT', instant(row, 'ts'), [{ role: chg.isNegative() ? 'OUT' : 'IN', asset: billCcy, quantity: str(chg) }], 'NETWORK'));
        return;
      }
      if (BILL_COVERED.has(type)) return skip(`funding-bills: type ${type} covered by deposit/withdrawal history`);
      if (BILL_INTERNAL.has(type)) return skip(`funding-bills: type ${type} internal move between own accounts`);
      if (BILL_CONVERT.has(type)) return void convertBills.push({ row, key });

      const change = decimal(row, 'balChg');
      if (change.isZero()) return skip('funding-bills: zero balance change');
      const leg: Leg = { role: change.isNegative() ? 'OUT' : 'IN', asset: asset(text(row, 'ccy')), quantity: str(change) };
      const at = instant(row, 'ts');
      if (BILL_REWARD.has(type) && leg.role === 'IN') {
        events.push(event(key, 'REWARD', at, [leg], type === '229' || type === '28' ? 'AIRDROP' : 'EARN', `OKX bill type ${type}.`));
      } else if (BILL_P2P.has(type)) {
        events.push(event(key, 'UNKNOWN', at, [leg], 'P2P', `P2P order (bill type ${type}): the fiat side is not in OKX data — link the bank payment and confirm as buy or sell.`));
      } else {
        events.push(event(key, 'UNKNOWN', at, [leg], undefined, `OKX bill type ${type} has no mapping yet.`));
      }
    });
  }

  // Convert-like bills: pair one debit and one credit with the same timestamp.
  const byTs = new Map<string, { row: Row; key: string }[]>();
  for (const bill of convertBills) {
    const ts = typeof bill.row.ts === 'string' ? bill.row.ts : '';
    byTs.set(ts, [...(byTs.get(ts) ?? []), bill]);
  }
  for (const [ts, bills] of byTs) {
    guard('funding-bills', bills[0]!.key, () => {
      const debit = bills.filter((b) => decimal(b.row, 'balChg').isNegative());
      const credit = bills.filter((b) => decimal(b.row, 'balChg').greaterThan(0));
      const at = instant(bills[0]!.row, 'ts');
      if (debit.length !== 1 || credit.length !== 1 || bills.length !== 2) {
        for (const b of bills) {
          const change = decimal(b.row, 'balChg');
          events.push(event(b.key, 'UNKNOWN', at, change.isZero() ? [] : [{ role: change.isNegative() ? 'OUT' : 'IN', asset: asset(text(b.row, 'ccy')), quantity: str(change) }], 'CONVERT', `Convert bill at ${ts} could not be paired.`));
        }
        return;
      }
      const out = debit[0]!;
      const inn = credit[0]!;
      const outCcy = asset(text(out.row, 'ccy'));
      const inCcy = asset(text(inn.row, 'ccy'));
      const pair = [outCcy, inCcy].sort().join('/');
      const covered = converts.some((c) => c.pair === pair && Math.abs(c.at - Date.parse(at)) <= 5000);
      if (covered) {
        return skip('funding-bills: convert bill covered by convert history', 2);
      }
      events.push(
        event(
          `${out.key}+${inn.key}`,
          'TRADE',
          at,
          [{ role: 'OUT', asset: outCcy, quantity: str(decimal(out.row, 'balChg')) }, { role: 'IN', asset: inCcy, quantity: str(decimal(inn.row, 'balChg')) }],
          'CONVERT',
          undefined,
          [out.key, inn.key],
        ),
      );
    });
  }

  // ---- trading bills: reconciliation only ------------------------------------------------------
  // Derivative bills (futures/perpetual P&L, funding fees, liquidations) have no other source: never drop them.
  for (const { row, key } of raw('trading-bills')) {
    guard('trading-bills', key, () => {
      const instType = typeof row.instType === 'string' ? row.instType : '';
      if (!DERIVATIVE_INST_TYPES.has(instType)) return skip('trading-bills: kept for reconciliation (trades come from spot-fills)');
      const change = decimal(row, 'balChg');
      if (change.isZero()) return skip('trading-bills: derivative bill with zero balance change');
      const type = text(row, 'type');
      const subType = typeof row.subType === 'string' ? row.subType : '';
      events.push(
        event(
          key,
          'UNKNOWN',
          instant(row, 'ts'),
          [{ role: change.isNegative() ? 'OUT' : 'IN', asset: asset(text(row, 'ccy')), quantity: str(change) }],
          'DERIVATIVE',
          `OKX ${instType} bill (type ${type}, subType ${subType}): derivative P&L, funding fee or fee — not calculated automatically; review its tax treatment.`,
        ),
      );
    });
  }

  events.sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : a.id < b.id ? -1 : 1));
  return { rawRecords, events, skipped, issues };
}
