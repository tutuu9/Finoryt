import { it, expect } from 'vitest';
import { monthly, reconcile, type Activity } from '../src/index.js';

function item(id: string, amount: string, incoming = true, asset = 'PLN', extra: Partial<Activity> = {}): Activity {
  return {
    id,
    accountId: incoming ? 'bank' : 'broker',
    account: id,
    source: 'MBANK',
    date: incoming ? '2026-04-01' : '2026-03-31',
    occurredAt: incoming ? '2026-04-01T10:00:00Z' : '2026-03-31T12:00:00Z',
    kind: 'BANK_TRANSFER',
    category: null,
    description: id,
    legs: [{ role: incoming ? 'IN' : 'OUT', asset, quantity: amount }],
    ...extra,
  };
}
const a = item('a', '1', false),
  b = item('b', '0.3'),
  c = item('c', '0.7');
it('links 1:3 across months and 3:1 in reverse regardless of input order', () => {
  const rows = [a, b, item('d', '0.1'), item('e', '0.6')];
  const forward = reconcile(rows);
  expect(forward.groups).toMatchObject([{ status: 'AUTO', ids: ['a', 'b', 'd', 'e'] }]);
  expect(reconcile([...rows].reverse()).groups).toEqual(forward.groups);
  const back = rows.map((r) => ({
    ...r,
    legs: r.legs.map((l) => ({ ...l, role: l.role === 'IN' ? ('OUT' as const) : ('IN' as const) })),
  }));
  expect(reconcile(back).groups[0]?.status).toBe('AUTO');
  expect(monthly(rows, '2026-03', []).wallets).toMatchObject([{ amount: '-1' }]);
  expect(monthly(rows, '2026-04', []).income).toEqual([]);
});
it('does not silently consume competing direct or grouped options', () => {
  const rows = [a, b, c, item('single', '1'), item('d', '0.9'), item('e', '0.1')];
  const result = reconcile(rows);
  expect(result.groups.map((g) => g.status)).toEqual(['REVIEW', 'REVIEW']);
  expect(result.transfers.get('a')?.status).toBe('REVIEW');
  const d = { ...result.groups[0]!, accepted: true };
  const selected = reconcile(rows, [], new Map(), [d]);
  expect(selected.groups).toMatchObject([{ status: 'CONFIRMED' }]);
  expect(selected.transfers.get('single')?.status).toBe('UNMATCHED');
  expect(reconcile(rows.slice(0, 3), [], new Map(), [{ ...d, accepted: false }]).groups[0]?.status).toBe('REJECTED');
  expect(reconcile([a, c], [], new Map(), [d]).reserved.size).toBe(0);
});
it('rejects invented differences, disjoint networks, wrong assets and unrelated payments', () => {
  for (const z of [
    item('z', '0.700000000000000001'),
    item('z', '0.7', true, 'EUR'),
    { ...c, kind: 'INCOME' },
    { ...c, accountId: a.accountId },
    { ...c, date: '2026-04-07' },
  ])
    expect(reconcile([a, b, z]).groups).toEqual([]);
  expect(
    reconcile(
      [a, b, c],
      [],
      new Map([
        ['a', 'alpha'],
        ['c', 'beta'],
      ]),
    ).groups,
  ).toEqual([]);
});
it('keeps equally priced fills as separate events, validates fees, side and account', () => {
  const rows = [a, { ...a, id: 'file', description: 'second leg' }];
  expect(reconcile(rows).groups).toMatchObject([{ status: 'REVIEW', kind: 'DUPLICATE' }]);
  expect(reconcile(rows).excluded.size).toBe(0);
  for (const other of [
    { ...a, accountId: 'other' },
    { ...a, occurredAt: '2026-03-31T12:00:01Z' },
    { ...a, legs: [...a.legs, { asset: 'PLN', role: 'FEE' as const, quantity: '0.01' }] },
  ])
    expect(reconcile([a, { ...other, id: 'z' }]).groups).toEqual([]);
});
it('requires explicit FX evidence, never guesses a rate, and reviews cross-account exchange legs', () => {
  const out = { ...a, kind: 'EXCHANGE' };
  const inc = item('usd', '0.25', true, 'USD', { kind: 'EXCHANGE' });
  expect(reconcile([out, inc]).groups).toMatchObject([{ status: 'REVIEW', kind: 'FX', rate: '0.25' }]);
  expect(reconcile([out, { ...inc, kind: 'TRANSFER' }]).groups).toEqual([]);
  expect(reconcile([out, b, c]).groups).toEqual([]);
});
