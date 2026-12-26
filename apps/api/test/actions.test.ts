import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { monthly, type Activity, type SourceKind } from '@finoryt/ledger';
import { decodeStatement } from '../src/finance/native.js';
const csv = (name: string) =>
  readFileSync(new URL('../../../tests/fixtures/synthetic/' + name + '.csv', import.meta.url));
async function history(name: string, source: SourceKind): Promise<Activity[]> {
  const { entries } = await decodeStatement({ id: source, source }, csv(name), 'csv');
  return entries.flatMap((r) =>
    r.events.map((e) => ({
      id: e.id,
      account: source,
      accountId: source,
      source,
      kind: r.financeKind!,
      description: e.note ?? '',
      date: e.occurredAt.slice(0, 10),
      occurredAt: e.occurredAt,
      relatedAsset: e.relatedAsset,
      category: null,
      legs: e.legs,
    })),
  );
}
it('handles a split, reverse split and symbol change without cash or basis creation', async () => {
  const rows = await history('reconcile-broker', 'TRADING_212');
  const report = monthly(rows, '2026-04', []);
  expect(report.estimates).toMatchObject([{ asset: 'STOCK:XYZ', cost: '121', realized: '38' }]);
  expect(report.wallets.find((w) => w.asset === 'STOCK:XYZ')?.amount).toBe('2');
  expect(report.fees).toEqual([{ asset: 'PLN', amount: '3' }]);
  expect(monthly(rows.slice(3), '2026-04', []).estimates).toEqual([]);
});
it('preserves both originals until a keeper is chosen and keeps fees once', async () => {
  const bank = await history('reconcile-bank', 'MBANK'),
    broker = await history('reconcile-broker', 'TRADING_212');
  const rows = [...bank, ...broker];
  const r = monthly(rows, '2026-04', []);
  expect(r.expenses).toEqual([{ asset: 'PLN', amount: '95' }]);
  expect(r.reconciliations.find((g) => g.kind === 'SPLIT')).toMatchObject({ status: 'AUTO' });
  expect(r.reconciliations.find((g) => g.kind === 'FX')).toMatchObject({ rate: '3.85', status: 'AUTO' });
  const d = r.reconciliations.find((g) => g.kind === 'DUPLICATE')!;
  const next = monthly(rows, '2026-04', [], undefined, [], undefined, [{ ...d, accepted: true, keepId: d.ids[0]! }]);
  expect(next.expenses).toEqual([{ asset: 'PLN', amount: '47.5' }]);
  expect(next.fees.find((m) => m.asset === 'PLN')?.amount).toBe('4.1');
  expect(next.activity.filter((e) => e.excluded)).toHaveLength(1);
  expect(next.wallets.find((w) => w.account === 'MBANK' && w.asset === 'PLN')?.amount).toBe('-163.6');
});
it('imports actual FX legs and separate charges without guessing corporate cost allocation', async () => {
  const rows = await history('exports/trading212-actions', 'TRADING_212');
  expect(rows.map((r) => r.kind)).toEqual(['FX', 'SPLIT', 'STOCK_DIVIDEND', 'SPINOFF', 'MERGER']);
  const report = monthly(rows, '2026-04', []);
  expect(report.wallets.find((w) => w.asset === 'EUR')?.amount).toBe('99.85');
  expect(report.wallets.find((w) => w.asset === 'PLN')?.amount).toBe('-420');
  expect(report.wallets.find((w) => w.asset === 'SECURITY:NEW')?.amount).toBe('0.5');
  expect(report.estimates).toEqual([]);
  expect(report.unavailable.map((m) => m.asset)).toContain('SECURITY:DEMO');
});
it('reads XTB non-cash actions and pairs two cash rows', async () => {
  const rows = await history('exports/xtb-actions', 'XTB');
  expect(rows.map((r) => r.kind)).toEqual(['SPLIT', 'RENAME', 'EXCHANGE', 'EXCHANGE']);
  expect(monthly(rows, '2026-04', []).reconciliations).toMatchObject([{ kind: 'FX', rate: '0.25', status: 'AUTO' }]);
});
it.each([
  ['split,DEMO,4,8', 'split,DEMO,4,2'],
  ['420,PLN,100', '420,PLN,'],
  ['420,PLN,100,EUR', '420,PLN,100,PLN'],
  ['spin,DEMO,,1,CHILD', 'spin,DEMO,,1,DEMO'],
])('rejects invalid action or conversion %s', async (before, after) => {
  const bytes = Buffer.from(csv('exports/trading212-actions').toString().replace(before, after));
  await expect(decodeStatement({ id: 'demo', source: 'TRADING_212' }, bytes, 'csv')).rejects.toThrow();
});
