/**
 * Bybit EU Tax API v3 report records → ledger events (#26).
 * Field meanings: https://bybit-exchange.github.io/eu-docs/tax/explain (checked 2026-12-01), see docs/integrations/bybit-eu.md.
 * Status: confirmed-docs, not verified on a real file. Rows are expected as produced by scripts/orc-to-jsonl.py
 * (every value a string); JSON numbers are reported as issues to protect decimal precision.
 *
 * Source of truth per operation (each report is the only source for its operation, so nothing is double counted):
 * | Operation                    | Report (dataset)                         |
 * |------------------------------|------------------------------------------|
 * | Spot trades                  | TRADE/1 (trade-1)                        |
 * | Crypto deposits              | DEPOSIT&WITHDRAWAL/1 (depositandwithdrawal-1) |
 * | P2P buy/sell                 | DEPOSIT&WITHDRAWAL/2                     |
 * | Fiat deposit/withdraw        | DEPOSIT&WITHDRAWAL/3                     |
 * | Express (card) buy           | DEPOSIT&WITHDRAWAL/4                     |
 * | Third-party deposit (buy)    | DEPOSIT&WITHDRAWAL/5                     |
 * | Crypto withdrawals (+fee)    | DEPOSIT&WITHDRAWAL/6                     |
 * | Earn / bonus / airdrop       | EARN/*, BONUS/*, AIRDROP/1 → REWARD (manual review) |
 * The Tax API has no status field: every row is treated as completed. It has no convert or card-spending report.
 */
import { Dec, parseDecimal } from '@finoryt/shared';
import { assignIdempotencyKeys, FIAT_CURRENCIES, type Channel, type EventType, type Leg, type LedgerEvent, type RawRecord } from '@finoryt/ledger';

export const BYBIT_MAPPER_VERSION = '0.2.0';

type Row = Record<string, unknown>;

/** Dataset names as written by `syncBybitEu` (report key lower-cased, `&` → `AND`, `/` → `-`). */
export type BybitDatasets = Partial<Record<string, readonly Row[]>>;

export interface BybitMapIssue {
  dataset: string;
  rawKey: string;
  message: string;
}

export interface BybitMapResult {
  rawRecords: RawRecord[];
  events: LedgerEvent[];
  skipped: Record<string, number>;
  issues: BybitMapIssue[];
}

/** Stable id field per report; reports without one fall back to content hashing. */
const EXTERNAL_ID: Record<string, string | undefined> = {
  'trade-1': 'TradeID',
  'depositandwithdrawal-1': 'Txid',
  'depositandwithdrawal-2': 'OrderID',
  'depositandwithdrawal-3': 'OrderID',
  'depositandwithdrawal-4': 'OrderID',
  'depositandwithdrawal-5': 'OrderID',
  'depositandwithdrawal-6': 'Txid',
};

class MapError extends Error {}

function text(row: Row, field: string): string {
  const value = row[field];
  if (typeof value === 'number') throw new MapError(`${field} is a JSON number; expected a string`);
  if (typeof value !== 'string' || value === '') throw new MapError(`missing ${field}`);
  return value;
}

function optional(row: Row, field: string): string | undefined {
  const value = row[field];
  return value === undefined || value === null || value === '' ? undefined : text(row, field);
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
  if (!/^[A-Z0-9]{2,20}$/.test(upper)) throw new MapError('unexpected currency code');
  return upper;
}

const str = (d: InstanceType<typeof Dec>): string => d.abs().toString();

export function mapBybitEu(accountId: string, datasets: BybitDatasets): BybitMapResult {
  const rawRecords: RawRecord[] = [];
  const events: LedgerEvent[] = [];
  const skipped: Record<string, number> = {};
  const issues: BybitMapIssue[] = [];
  const skip = (reason: string): void => void (skipped[reason] = (skipped[reason] ?? 0) + 1);

  const raw = (dataset: string): { row: Row; key: string }[] => {
    const rows = datasets[dataset] ?? [];
    const idField = EXTERNAL_ID[dataset];
    const idOf = (row: Row): string | undefined => {
      const id = idField ? row[idField] : undefined;
      return typeof id === 'string' && id !== '' ? id : undefined;
    };
    const keys = assignIdempotencyKeys(rows.map((payload) => ({ dataset, externalId: idOf(payload), payload })));
    return rows.map((row, i) => {
      const key = keys[i] as string;
      const id = idOf(row);
      rawRecords.push({ source: 'BYBIT_EU', accountId, origin: 'FILE', dataset, ...(id && { externalId: id }), payload: row, idempotencyKey: key });
      return { row, key };
    });
  };

  const event = (key: string, type: EventType, occurredAt: string, legs: Leg[], channel?: Channel, note?: string): LedgerEvent => ({
    id: `${accountId}:${key}`,
    source: 'BYBIT_EU',
    accountId,
    type,
    ...(channel && { channel }),
    occurredAt,
    legs,
    rawKeys: [key],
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

  const purchase = (key: string, at: string, fiat: string, paid: InstanceType<typeof Dec>, coin: string, received: InstanceType<typeof Dec>, fee: InstanceType<typeof Dec> | undefined, channel: Channel): void => {
    const legs: Leg[] = [{ role: 'OUT', asset: fiat, quantity: str(paid) }, { role: 'IN', asset: coin, quantity: str(received) }];
    if (fee && !fee.isZero()) legs.push({ role: 'FEE', asset: fiat, quantity: str(fee) });
    events.push(event(key, 'TRADE', at, legs, channel));
  };

  // ---- TRADE/1: spot trades --------------------------------------------------------------------
  for (const { row, key } of raw('trade-1')) {
    guard('trade-1', key, () => {
      const base = asset(text(row, 'BaseCoin'));
      const quote = asset(text(row, 'QuoteCoin'));
      const price = decimal(row, 'ExecPrice');
      const value = decimal(row, 'ExecValue'); // "Transacted volume": assumed gross amount in the quote coin
      // Real exports (2026-12-03) use lower-case "buy"/"sell"; the docs show "Buy"/"Sell".
      const rawSide = text(row, 'Side');
      const side = rawSide.toLowerCase() === 'buy' ? 'Buy' : rawSide.toLowerCase() === 'sell' ? 'Sell' : undefined;
      const at = instant(row, 'TradeTime');
      if (side === undefined) throw new MapError(`unexpected Side ${rawSide}`);
      if (price.isZero() || price.isNegative()) throw new MapError('ExecPrice must be positive');
      // Real exports carry FilledQty (executed base quantity, not in the docs); otherwise derive it when exact.
      const filled = optional(row, 'FilledQty');
      const size = filled !== undefined ? decimal(row, 'FilledQty') : value.dividedBy(price);
      if (!size.greaterThan(0)) throw new MapError('FilledQty must be positive');
      if (filled === undefined && (!size.times(price).equals(value) || size.decimalPlaces() > 18)) {
        events.push(event(key, 'UNKNOWN', at, [], 'SPOT', `Bybit trade ${side} ${base}/${quote}: base quantity cannot be derived exactly from ExecValue/ExecPrice — enter it manually.`));
        return;
      }
      const legs: Leg[] =
        side === 'Buy'
          ? [{ role: 'OUT', asset: quote, quantity: str(value) }, { role: 'IN', asset: base, quantity: str(size) }]
          : [{ role: 'OUT', asset: base, quantity: str(size) }, { role: 'IN', asset: quote, quantity: str(value) }];
      const feeText = optional(row, 'TradingFee');
      const fee = feeText === undefined ? new Dec(0) : decimal(row, 'TradingFee');
      // Sign is undocumented: positive = fee paid (assumed), negative = rebate.
      if (fee.greaterThan(0)) legs.push({ role: 'FEE', asset: asset(text(row, 'FeeToken')), quantity: str(fee) });
      events.push(event(key, 'TRADE', at, legs, 'SPOT'));
      if (fee.isNegative() && !fee.isZero()) {
        events.push({ ...event(`${key}:rebate`, 'REWARD', at, [{ role: 'IN', asset: asset(text(row, 'FeeToken')), quantity: str(fee) }], 'BONUS', 'Trading fee rebate.'), rawKeys: [key] });
      }
    });
  }

  // ---- DEPOSIT&WITHDRAWAL/1: crypto deposits ----------------------------------------------------
  for (const { row, key } of raw('depositandwithdrawal-1')) {
    guard('depositandwithdrawal-1', key, () => {
      events.push(event(key, 'TRANSFER_IN', instant(row, 'CompletedTime'), [{ role: 'IN', asset: asset(text(row, 'Symbol')), quantity: str(decimal(row, 'FinalAmount')) }], 'NETWORK'));
    });
  }

  // ---- DEPOSIT&WITHDRAWAL/2: P2P ------------------------------------------------------------------
  for (const { row, key } of raw('depositandwithdrawal-2')) {
    guard('depositandwithdrawal-2', key, () => {
      const fiat = asset(text(row, 'Fiat'));
      const coin = asset(text(row, 'Coin'));
      const fiatAmount = decimal(row, 'FiatAmount');
      const coinAmount = decimal(row, 'CoinAmount');
      const at = instant(row, 'CompletedTime');
      const side = text(row, 'P2pSide').toLowerCase();
      if (side.includes('buy')) return purchase(key, at, fiat, fiatAmount, coin, coinAmount, undefined, 'P2P');
      if (side.includes('sell')) {
        events.push(event(key, 'TRADE', at, [{ role: 'OUT', asset: coin, quantity: str(coinAmount) }, { role: 'IN', asset: fiat, quantity: str(fiatAmount) }], 'P2P'));
        return;
      }
      events.push(event(key, 'UNKNOWN', at, [], 'P2P', `P2P order with side "${side}" needs review.`));
    });
  }

  // ---- DEPOSIT&WITHDRAWAL/3: fiat deposit & withdraw -------------------------------------------
  for (const { row, key } of raw('depositandwithdrawal-3')) {
    guard('depositandwithdrawal-3', key, () => {
      const fiat = asset(text(row, 'Fiat'));
      const type = text(row, 'Type').toUpperCase();
      const at = instant(row, 'CompletedTime');
      const feeText = optional(row, 'Fee');
      const fee = feeText === undefined ? new Dec(0) : decimal(row, 'Fee');
      if (type === 'DEPOSIT') {
        // FinalAmount is what was credited (net of the deposit fee); the fee goes to review via its own leg.
        const legs: Leg[] = [{ role: 'IN', asset: fiat, quantity: str(decimal(row, 'FinalAmount')) }];
        if (!fee.isZero()) legs.push({ role: 'FEE', asset: fiat, quantity: str(fee) });
        events.push(event(key, 'FIAT_DEPOSIT', at, legs));
      } else if (type === 'WITHDRAW') {
        const legs: Leg[] = [{ role: 'OUT', asset: fiat, quantity: str(decimal(row, 'FinalAmount')) }];
        if (!fee.isZero()) legs.push({ role: 'FEE', asset: fiat, quantity: str(fee) });
        events.push(event(key, 'FIAT_WITHDRAWAL', at, legs));
      } else {
        throw new MapError(`unexpected Type ${type}`);
      }
    });
  }

  // ---- DEPOSIT&WITHDRAWAL/4: express (card) buy, /5: third-party deposit -----------------------
  for (const [dataset, channel] of [['depositandwithdrawal-4', 'CARD'], ['depositandwithdrawal-5', 'OTC']] as const) {
    for (const { row, key } of raw(dataset)) {
      guard(dataset, key, () => {
        const side = optional(row, 'Side');
        if (side !== undefined && side.toLowerCase() !== 'buy') throw new MapError(`unexpected Side ${side}`);
        const fiat = asset(text(row, 'Fiat'));
        if (!FIAT_CURRENCIES.has(fiat)) throw new MapError(`Fiat ${fiat} is not a known fiat currency`);
        const feeText = optional(row, 'Fee');
        // DepositAmount is the total fiat paid; the Fee is assumed to be included in it and is broken out as a FEE leg.
        const paid = decimal(row, 'DepositAmount');
        const fee = feeText === undefined ? undefined : decimal(row, 'Fee');
        purchase(key, instant(row, 'CompletedTime'), fiat, fee ? paid.minus(fee) : paid, asset(text(row, 'DestinationCoin')), decimal(row, 'FinalAmount'), fee, channel);
      });
    }
  }

  // ---- DEPOSIT&WITHDRAWAL/6: crypto withdrawals -------------------------------------------------
  for (const { row, key } of raw('depositandwithdrawal-6')) {
    guard('depositandwithdrawal-6', key, () => {
      const coin = asset(text(row, 'Coin'));
      const legs: Leg[] = [{ role: 'OUT', asset: coin, quantity: str(decimal(row, 'FinalAmount')) }];
      const feeText = optional(row, 'Fee');
      if (feeText !== undefined && !decimal(row, 'Fee').isZero()) legs.push({ role: 'FEE', asset: coin, quantity: str(decimal(row, 'Fee')) });
      events.push(event(key, 'TRANSFER_OUT', instant(row, 'CompletedTime'), legs, 'NETWORK'));
    });
  }

  raw('depositandwithdrawal-7').forEach(() => skip('depositandwithdrawal-7: NFT report has no documented fields'));

  // ---- EARN / BONUS / AIRDROP: income-like, always manual review -------------------------------
  for (const dataset of Object.keys(datasets).filter((d) => /^(earn|bonus|airdrop)-\d+$/.test(d)).sort()) {
    for (const { row, key } of raw(dataset)) {
      guard(dataset, key, () => {
        if (dataset.startsWith('earn-')) {
          const amount = decimal(row, 'Yield');
          if (amount.isZero()) return skip(`${dataset}: zero yield`);
          const at = instant(row, 'TradeTime');
          events.push(event(key, 'REWARD', at, [{ role: 'IN', asset: asset(text(row, 'AssetEarnedCoin')), quantity: str(amount) }], 'EARN', `Bybit ${dataset} yield.`));
          return;
        }
        const at = instant(row, 'CompletedTime');
        const coin = asset(text(row, 'Coin'));
        const amount = decimal(row, 'FinalAmount');
        if (dataset.startsWith('airdrop-')) {
          const transfer = optional(row, 'TransferType') ?? '';
          if (/withdraw/i.test(transfer)) {
            events.push(event(key, 'UNKNOWN', at, [{ role: 'OUT', asset: coin, quantity: str(amount) }], 'AIRDROP', 'Airdrop withdrawal needs review.'));
            return;
          }
          events.push(event(key, 'REWARD', at, [{ role: 'IN', asset: coin, quantity: str(amount) }], 'AIRDROP', 'Bybit airdrop.'));
          return;
        }
        events.push(event(key, 'REWARD', at, [{ role: 'IN', asset: coin, quantity: str(amount) }], 'BONUS', dataset === 'bonus-1' ? 'Bybit coupon (fee offset).' : 'Bybit bonus.'));
      });
    }
  }

  const known = new Set([...Object.keys(EXTERNAL_ID), 'depositandwithdrawal-7']);
  for (const dataset of Object.keys(datasets)) {
    if (known.has(dataset) || /^(earn|bonus|airdrop)-\d+$/.test(dataset)) continue;
    raw(dataset).forEach(() => skip(`${dataset}: unknown report`));
  }

  events.sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : a.id < b.id ? -1 : 1));
  return { rawRecords, events, skipped, issues };
}
