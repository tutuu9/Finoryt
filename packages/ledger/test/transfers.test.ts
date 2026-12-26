import { it, describe, expect } from 'vitest';
import { monthly, reconcileTransfers, type Activity } from '../src/index.js';

function entry(id: string, incoming = false, opts: Partial<Activity> = {}): Activity {
  return {
    id,
    accountId: id,
    account: id,
    description: '',
    date: incoming ? '2026-04-01' : '2026-03-31',
    source: 'MBANK',
    kind: 'TRANSFER',
    category: null,
    legs: [{ role: incoming ? 'IN' : 'OUT', asset: 'PLN', quantity: incoming ? '100.00' : '100' }],
    ...opts,
  };
}
const a = entry('a'),
  b = entry('b', true),
  c = entry('c', true);
describe('transfer reconciliation', () => {
  it('matches across month boundaries without adding future balances or duplicating fees', () => {
    const out = entry('a', false, { legs: [...a.legs, { role: 'FEE', asset: 'PLN', quantity: '1' }] });
    const march = monthly([out, b], '2026-03', []);
    expect(march.activity[0]?.transfer).toMatchObject({ status: 'AUTO', candidates: [{ id: 'b' }] });
    expect(march.wallets).toMatchObject([{ amount: '-101' }]);
    expect(march.fees).toEqual([{ asset: 'PLN', amount: '1' }]);
    expect(monthly([out, b], '2026-04', []).activity[0]?.transfer?.status).toBe('AUTO');
  });
  it('counts unmatched bank wires, excludes automatic pairs and restores rejected payments', () => {
    const history = [
      { ...a, kind: 'BANK_TRANSFER' },
      { ...b, kind: 'BANK_TRANSFER' },
    ];
    expect(monthly(history, '2026-03', []).expenses).toEqual([]);
    expect(monthly(history, '2026-04', []).income).toEqual([]);
    const decisions = [{ outId: 'a', inId: 'b', accepted: false }];
    expect(monthly(history, '2026-03', [], undefined, decisions).expenses).toEqual([{ asset: 'PLN', amount: '100' }]);
    expect(monthly(history, '2026-04', [], undefined, decisions).income).toEqual([{ asset: 'PLN', amount: '100' }]);
  });
  it('requires uniqueness on both sides and honors durable decisions', () => {
    const rows = [a, b, c];
    const r = reconcileTransfers(rows);
    expect([...r.values()].map((m) => m.status)).toEqual(['REVIEW', 'REVIEW', 'REVIEW']);
    expect(reconcileTransfers([...rows].reverse())).toEqual(r);
    const d = { outId: 'a', inId: 'c', accepted: true };
    expect(reconcileTransfers(rows, [d]).get('b')?.status).toBe('UNMATCHED');
    expect(reconcileTransfers(rows, [d]).get('c')?.status).toBe('CONFIRMED');
    expect(reconcileTransfers(rows, [{ ...d, accepted: false }]).get('b')?.status).toBe('AUTO');
    const crowded = [a, ...Array.from({ length: 65 }, (_, i) => entry(String(i), true))];
    expect(reconcileTransfers(crowded).get('a')).toMatchObject({ status: 'REVIEW', truncated: true });
  });
  it('requires explicit review of ordinary spending and never changes the underlying facts', () => {
    const expense = { ...a, kind: 'EXPENSE' };
    const history = [expense, b];
    expect(monthly(history, '2026-03', []).expenses).toHaveLength(1);
    expect(reconcileTransfers(history).get('a')?.status).toBe('REVIEW');
    expect(monthly(history, '2026-03', [], undefined, [{ outId: 'a', inId: 'b', accepted: true }]).expenses).toEqual(
      [],
    );
    expect(expense.kind).toBe('EXPENSE');
    expect(reconcileTransfers([expense, { ...b, kind: 'INCOME' }]).size).toBe(0);
  });
  it('excludes same-account, out-of-window, FX, reward, differing currency and one-atom mismatch', () => {
    for (const opts of [
      { accountId: 'a' },
      { date: '2026-04-04' },
      { kind: 'FX' },
      { kind: 'REWARD' },
      { kind: 'TRADE' },
      { kind: 'CRYPTO_PAYMENT' },
      { legs: [{ role: 'IN', asset: 'EUR', quantity: '100' }] },
      { legs: [{ role: 'IN', asset: 'PLN', quantity: '100.000000000000000001' }] },
    ] satisfies Partial<Activity>[])
      expect(reconcileTransfers([a, entry('b', true, opts)]).get('a')?.status).toBe('UNMATCHED');
  });
  it('uses matching transaction hashes for automatic crypto links', () => {
    const crypto = [a, b].map((row) => ({ ...row, legs: row.legs.map((l) => ({ ...l, asset: 'BTC' })) }));
    const status = (x: string, y: string) =>
      reconcileTransfers(
        crypto,
        [],
        new Map([
          ['a', x],
          ['b', y],
        ]),
      ).get('a')?.status;
    expect(status('hash', 'other')).toBe('UNMATCHED');
    expect(status('hash', 'hash')).toBe('AUTO');
    expect(reconcileTransfers(crypto).get('a')?.status).toBe('REVIEW');
  });
});
