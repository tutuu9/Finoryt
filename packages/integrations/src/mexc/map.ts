/**
 * MEXC Spot v3 raw API records → ledger events (FIN-031, #27).
 * Field meanings: https://mexcdevelop.github.io/apidocs/spot_v3_en/ (checked 2026-12-22), see docs/integrations/mexc.md.
 * Status: confirmed-docs, not verified on a real account. Where the docs are silent the operation goes to manual review.
 *
 * Source of truth per operation (each dataset is the only source for its operation, so nothing is double counted):
 * | Operation          | Dataset       | Notes                                                             |
 * |--------------------|---------------|-------------------------------------------------------------------|
 * | Spot trades        | spot-trades   | base/quote assets come from `symbols` (a trade only has "BTCEUR") |
 * | Crypto deposits    | deposits      | only credited ones (SUCCESS, COMPLETED)                           |
 * | Crypto withdrawals | withdrawals   | only successful ones                                              |
 * | Dust → MX          | dust-convert  | one event per converted asset                                     |
 * P2P, card/fiat purchases, Convert, Earn and Futures have no endpoint in the Spot API: see the source limitations.
 */
import { Dec, parseDecimal } from '@finoryt/shared';
import { assignIdempotencyKeys, FIAT_CURRENCIES, type Channel, type EventType, type Leg, type LedgerEvent, type RawRecord } from '@finoryt/ledger';

export const MEXC_MAPPER_VERSION = '0.1.0';

type Row = Record<string, unknown>;

export interface MexcDatasets {
  /** `{symbol, baseAsset, quoteAsset}` from exchangeInfo for every traded symbol. */
  symbols?: readonly Row[];
  'spot-trades'?: readonly Row[];
  deposits?: readonly Row[];
  withdrawals?: readonly Row[];
  'dust-convert'?: readonly Row[];
}

export interface MexcMapIssue {
  dataset: string;
  rawKey: string;
  message: string;
}

export interface MexcMapResult {
  rawRecords: RawRecord[];
  events: LedgerEvent[];
  /** Records intentionally not turned into events, with the reason (counts only). */
  skipped: Record<string, number>;
  /** Records that could not be parsed; they never disappear silently. */
  issues: MexcMapIssue[];
}

const DEPOSIT_STATUS: Record<string, string> = {
  1: 'SMALL', 2: 'TIME_DELAY', 3: 'LARGE_DELAY', 4: 'PENDING', 5: 'SUCCESS', 6: 'AUDITING',
  7: 'REJECTED', 8: 'REFUND', 9: 'PRE_SUCCESS', 10: 'INVALID', 11: 'RESTRICTED', 12: 'COMPLETED',
};
const DEPOSIT_CREDITED = new Set(['5', '12']);
const WITHDRAW_STATUS: Record<string, string> = {
  1: 'APPLY', 2: 'AUDITING', 3: 'WAIT', 4: 'PROCESSING', 5: 'WAIT_PACKAGING',
  6: 'WAIT_CONFIRM', 7: 'SUCCESS', 8: 'FAILED', 9: 'CANCEL', 10: 'MANUAL',
};
const WITHDRAW_DONE = '7';
/** `quoteQty` must match `price × qty` this closely; otherwise the undocumented field meaning is not what we assume. */
const QUOTE_TOLERANCE = '0.01';

class MapError extends Error {}

const filled = (value: unknown): value is string => typeof value === 'string' && value !== '';

function text(row: Row, field: string): string {
  const value = row[field];
  if (typeof value === 'number') throw new MapError(`${field} is a JSON number; expected a string`);
  if (!filled(value)) throw new MapError(`missing ${field}`);
  return value;
}

function decimal(row: Row, field: string): InstanceType<typeof Dec> {
  return parseDecimal(text(row, field), field);
}

/** MEXC sends timestamps as JSON numbers; they are exact integers, unlike amounts. */
function instant(row: Row, field: string): string {
  const ms = String(row[field] ?? '');
  if (!/^\d{13}$/.test(ms)) throw new MapError(`${field} is not a millisecond timestamp`);
  return new Date(Number(ms)).toISOString();
}

function asset(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z0-9]{2,20}$/.test(upper)) throw new MapError('unexpected currency code');
  return upper;
}

/** Deposits and withdrawals may name the network too, e.g. "USDT-TRX". */
const coinAsset = (row: Row): string => asset(text(row, 'coin').split('-')[0] ?? '');

function status(row: Row, labels: Record<string, string>): { code: string; label: string } {
  const code = String(row.status ?? '');
  const label = labels[code];
  if (!label) throw new MapError('unexpected status');
  return { code, label };
}

const str = (d: InstanceType<typeof Dec>): string => d.abs().toString();

/** Deposits have no id of their own, and one transaction can pay several coins or amounts. */
export function mexcDepositId(row: Row): string | undefined {
  return filled(row.txId) ? [row.txId, row.coin, row.amount].map(String).join(':') : undefined;
}

const EXTERNAL_ID: Record<keyof MexcDatasets, (row: Row) => string | undefined> = {
  symbols: (row) => (filled(row.symbol) ? row.symbol : undefined),
  'spot-trades': (row) => (filled(row.id) ? row.id : undefined),
  deposits: mexcDepositId,
  withdrawals: (row) => (filled(row.id) ? row.id : undefined),
  'dust-convert': () => undefined, // a group has no id; its payload is final, so the content hash is stable
};

export function mapMexc(accountId: string, datasets: MexcDatasets): MexcMapResult {
  const rawRecords: RawRecord[] = [];
  const events: LedgerEvent[] = [];
  const skipped: Record<string, number> = {};
  const issues: MexcMapIssue[] = [];
  const skip = (reason: string): void => void (skipped[reason] = (skipped[reason] ?? 0) + 1);

  const raw = (dataset: keyof MexcDatasets): { row: Row; key: string }[] => {
    const rows = datasets[dataset] ?? [];
    const ids = rows.map(EXTERNAL_ID[dataset]);
    const keys = assignIdempotencyKeys(rows.map((payload, i) => ({ dataset, externalId: ids[i], payload })));
    return rows.map((row, i) => {
      const key = keys[i] as string;
      const externalId = ids[i];
      rawRecords.push({ source: 'MEXC', accountId, origin: 'API', dataset, ...(externalId && { externalId }), payload: row, idempotencyKey: key });
      return { row, key };
    });
  };

  const event = (key: string, type: EventType, occurredAt: string, legs: Leg[], channel?: Channel, note?: string, rawKeys: string[] = [key]): LedgerEvent => ({
    id: `${accountId}:${key}`,
    source: 'MEXC',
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

  // ---- symbols: reference data, no events ------------------------------------------------------
  const symbols = new Map<string, { base: string; quote: string }>();
  for (const { row, key } of raw('symbols')) {
    guard('symbols', key, () => void symbols.set(text(row, 'symbol'), { base: asset(text(row, 'baseAsset')), quote: asset(text(row, 'quoteAsset')) }));
  }

  // ---- spot trades -------------------------------------------------------------------------------
  for (const { row, key } of raw('spot-trades')) {
    guard('spot-trades', key, () => {
      const pair = symbols.get(text(row, 'symbol'));
      if (!pair) throw new MapError('no base and quote asset known for the symbol');
      // The docs show `isBuyer` in the example but list `isBuyerMaker`; without a clear side nothing is guessed.
      if (typeof row.isBuyer !== 'boolean') throw new MapError('missing isBuyer');
      const at = instant(row, 'time');
      const size = decimal(row, 'qty');
      const value = decimal(row, 'quoteQty');
      const expected = decimal(row, 'price').times(size);
      if (value.minus(expected).abs().greaterThan(value.abs().times(QUOTE_TOLERANCE))) {
        events.push(event(key, 'UNKNOWN', at, [], 'SPOT', `MEXC ${pair.base}/${pair.quote} trade: quoteQty does not match price × qty; enter the amounts manually.`));
        return;
      }
      const base: Omit<Leg, 'role'> = { asset: pair.base, quantity: str(size) };
      const quote: Omit<Leg, 'role'> = { asset: pair.quote, quantity: str(value) };
      const legs: Leg[] = row.isBuyer ? [{ role: 'OUT', ...quote }, { role: 'IN', ...base }] : [{ role: 'OUT', ...base }, { role: 'IN', ...quote }];

      // Sign and meaning of `commission` are undocumented: positive = fee paid (assumed), negative = rebate.
      const fee = filled(row.commission) ? decimal(row, 'commission') : new Dec(0);
      if (fee.greaterThan(0)) legs.push({ role: 'FEE', asset: asset(text(row, 'commissionAsset')), quantity: str(fee) });
      if (row.isSelfTrade === true) {
        events.push(event(key, 'UNKNOWN', at, legs, 'SPOT', 'MEXC marks this as a self-trade (both sides are yours); check that it is counted correctly.'));
        return;
      }
      events.push(event(key, 'TRADE', at, legs, 'SPOT'));
      if (fee.lessThan(0)) {
        events.push(event(`${key}:rebate`, 'REWARD', at, [{ role: 'IN', asset: asset(text(row, 'commissionAsset')), quantity: str(fee) }], 'BONUS', 'Trading fee rebate.', [key]));
      }
    });
  }

  // ---- deposits / withdrawals ---------------------------------------------------------------------
  for (const { row, key } of raw('deposits')) {
    guard('deposits', key, () => {
      const { code, label } = status(row, DEPOSIT_STATUS);
      if (!DEPOSIT_CREDITED.has(code)) return skip(`deposits: status ${code} ${label} (not credited)`);
      const coin = coinAsset(row);
      const type = FIAT_CURRENCIES.has(coin) ? 'FIAT_DEPOSIT' : 'TRANSFER_IN';
      events.push(event(key, type, instant(row, 'insertTime'), [{ role: 'IN', asset: coin, quantity: str(decimal(row, 'amount')) }], 'NETWORK'));
    });
  }
  for (const { row, key } of raw('withdrawals')) {
    guard('withdrawals', key, () => {
      const { code, label } = status(row, WITHDRAW_STATUS);
      if (code !== WITHDRAW_DONE) return skip(`withdrawals: status ${code} ${label} (not successful)`);
      const coin = coinAsset(row);
      const legs: Leg[] = [{ role: 'OUT', asset: coin, quantity: str(decimal(row, 'amount')) }];
      const fee = filled(row.transactionFee) ? decimal(row, 'transactionFee') : new Dec(0);
      if (!fee.isZero()) legs.push({ role: 'FEE', asset: coin, quantity: str(fee) });
      const type = FIAT_CURRENCIES.has(coin) ? 'FIAT_WITHDRAWAL' : 'TRANSFER_OUT';
      // transferType 1 = transfer inside MEXC, possibly to another person's account.
      const note = String(row.transferType ?? '') === '1' ? 'Transfer inside MEXC: reclassify it if the recipient is not you.' : undefined;
      events.push(event(key, type, instant(row, 'applyTime'), legs, 'NETWORK', note));
    });
  }

  // ---- dust conversion to MX ------------------------------------------------------------------------
  for (const { row, key } of raw('dust-convert')) {
    guard('dust-convert', key, () => {
      // The docs describe convertDetails as an object but show an array.
      const details = (Array.isArray(row.convertDetails) ? row.convertDetails : [row.convertDetails]).filter((d): d is Row => typeof d === 'object' && d !== null);
      if (details.length === 0) throw new MapError('missing convertDetails');
      details.forEach((detail, i) => {
        const legs: Leg[] = [
          { role: 'OUT', asset: asset(text(detail, 'asset')), quantity: str(decimal(detail, 'amount')) },
          { role: 'IN', asset: 'MX', quantity: str(decimal(detail, 'convert')) },
        ];
        const at = instant(detail, 'time');
        events.push(event(`${key}:${filled(detail.id) ? detail.id : i}`, 'TRADE', at, legs, 'CONVERT', 'Small balance converted to MX; MEXC does not document whether the MX amount is before or after the fee.', [key]));
      });
    });
  }

  events.sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : a.id < b.id ? -1 : 1));
  return { rawRecords, events, skipped, issues };
}
