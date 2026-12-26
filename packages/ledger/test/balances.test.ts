import { describe, expect, it } from 'vitest';
import {
  monthly,
  provenDays,
  reconcileBalances,
  statementBalance,
  type Activity,
  type BalanceCheckpoint,
  type StatementRow,
} from '../src/index.js';

const event = (id: string, date: string, amount: string, description = id): Activity => ({
  id,
  accountId: 'bank',
  account: 'Synthetic bank',
  source: 'MBANK',
  date,
  occurredAt: date + 'T12:00:00.000Z',
  kind: amount.startsWith('-') ? 'EXPENSE' : 'INCOME',
  category: null,
  description,
  legs: [{ role: amount.startsWith('-') ? 'OUT' : 'IN', asset: 'PLN', quantity: amount.replace('-', '') }],
});
const stated = (date: string, amount: string, origin = 'MANUAL'): BalanceCheckpoint => ({
  id: date,
  accountId: 'bank',
  account: 'Synthetic bank',
  asset: 'PLN',
  date,
  amount,
  origin,
});

describe('stated balances', () => {
  const history = [
    event('a', '2026-01-10', '100'),
    event('b', '2026-02-05', '-30.10'),
    event('c', '2026-02-20', '-30.10'),
    event('d', '2026-03-02', '50'),
  ];

  it('derives the opening balance and compares each interval with the previous stated balance', () => {
    const { checks } = reconcileBalances(history, [
      stated('2026-03-31', '989.80'),
      stated('2026-01-31', '1000'),
      stated('2026-02-28', '939.80'),
    ]);
    expect(checks.map((c) => [c.date, c.status, c.opening, c.since, c.expected, c.difference])).toEqual([
      ['2026-01-31', 'OPENING', '900', null, null, null],
      ['2026-02-28', 'MATCHED', null, '2026-01-31', '939.8', '0'],
      ['2026-03-31', 'MATCHED', null, '2026-02-28', '989.8', '0'],
    ]);
  });

  it('reports a difference once and names the operations that equal it', () => {
    const { checks } = reconcileBalances(history, [
      stated('2026-01-31', '1000'),
      stated('2026-02-28', '969.90'), // the bank knows one payment of 30.10, two are recorded
      stated('2026-03-31', '1019.90'),
    ]);
    expect(checks.map((c) => [c.status, c.difference])).toEqual([
      ['OPENING', null],
      ['DIFFERENCE', '30.1'],
      ['MATCHED', '0'],
    ]);
    expect(checks[1]?.suspects.map((s) => s.id)).toEqual(['b', 'c']);
  });

  it('names an operation that the bank booked on the other side of the stated day', () => {
    const { checks } = reconcileBalances(history, [stated('2026-01-31', '1000'), stated('2026-02-28', '989.80')]);
    expect(checks[1]).toMatchObject({ status: 'DIFFERENCE', difference: '50', suspects: [{ id: 'd', amount: '50' }] });
  });

  it('ignores confirmed duplicates', () => {
    const { checks } = reconcileBalances(
      history,
      [stated('2026-01-31', '1000'), stated('2026-02-28', '969.90')],
      new Set(['c']),
    );
    expect(checks[1]?.status).toBe('MATCHED');
  });

  it('counts the balance forward and backward from the nearest stated balance, never before the first operation', () => {
    const { balanceOn } = reconcileBalances(history, [stated('2026-02-28', '-40')]);
    const on = (date: string) => balanceOn('bank', 'PLN', date)?.amount.toFixed();
    expect(on('2026-03-31')).toBe('10');
    expect(on('2026-02-10')).toBe('-9.9');
    expect(on('2026-01-10')).toBe('20.2');
    expect(on('2026-01-09')).toBeUndefined();
    expect(balanceOn('bank', 'EUR', '2026-03-31')).toBeUndefined();
  });

  it('shows stated balances in the report and starts the forecast from them', () => {
    const scenario = { currency: 'PLN', monthlyIncome: '10', monthlyExpenses: '0', once: '0', months: 1 };
    const checkpoints = [stated('2026-01-31', '1000')];
    const plain = monthly(history, '2026-02', [], scenario);
    expect(plain.wallets).toMatchObject([{ amount: '39.8', balance: null, checkedOn: null }]);
    expect(plain.forecast[0]?.closing).toBe('49.8');
    const report = monthly(history, '2026-02', [], scenario, [], undefined, [], { checkpoints });
    expect(report.wallets).toMatchObject([{ amount: '39.8', balance: '939.8', checkedOn: '2026-01-31' }]);
    expect(report.balances).toMatchObject([{ status: 'OPENING', opening: '900' }]);
    expect(report.forecast[0]?.closing).toBe('949.8');
    expect(monthly(history, '2025-12', [], undefined, [], undefined, [], { checkpoints }).wallets).toEqual([]);
  });

  it('lists a stated balance of an account without operations', () => {
    const report = monthly([], '2026-02', [], undefined, [], undefined, [], {
      checkpoints: [stated('2026-01-31', '15')],
    });
    expect(report.wallets).toEqual([
      {
        accountId: 'bank',
        account: 'Synthetic bank',
        asset: 'PLN',
        amount: '0',
        balance: '15',
        checkedOn: '2026-01-31',
      },
    ]);
  });

  it('lists the newest balances first, whatever the wallet', () => {
    const other = (date: string) => ({ ...stated(date, '1'), accountId: 'card', account: 'Synthetic card' });
    const checkpoints = [
      stated('2026-01-31', '1000'),
      other('2026-02-10'),
      stated('2026-02-28', '1'),
      other('2026-03-01'),
    ];
    const { balances } = monthly(history, '2026-02', [], undefined, [], undefined, [], { checkpoints });
    expect(balances.map((b) => [b.date, b.accountId])).toEqual([
      ['2026-02-28', 'bank'],
      ['2026-02-10', 'card'],
      ['2026-01-31', 'bank'],
    ]);
  });
});

describe('running balance of a statement', () => {
  const row = (n: number, date: string, net: string, balance: string | null, time = '12:00:00'): StatementRow => ({
    row: n,
    at: `${date}T${time}.000Z`,
    date,
    net,
    balance,
  });
  const ascending = [
    row(2, '2026-01-05', '100', '1100'),
    row(3, '2026-01-05', '-20.50', '1079.50'),
    row(4, '2026-01-31', '-79.50', '1000.00'),
  ];

  it('accepts either row order, gaps in the balance column and fees', () => {
    for (const rows of [ascending, [...ascending].reverse(), [ascending[1]!, ascending[0]!, ascending[2]!]]) {
      const s = statementBalance('PLN', rows)!;
      expect(s).toMatchObject({
        status: 'CONSISTENT',
        opening: '1000',
        closing: '1000',
        from: '2026-01-05',
        to: '2026-01-31',
      });
      expect(s.on('2026-01-05')).toBe('1079.5');
      expect(s.on('2026-01-04')).toBe('1000');
    }
    const partial = statementBalance('PLN', [ascending[0]!, { ...ascending[1]!, balance: null }, ascending[2]!]);
    expect(partial?.status).toBe('CONSISTENT');
    expect(
      statementBalance(
        'PLN',
        ascending.map((r) => ({ ...r, balance: null })),
      ),
    ).toBeUndefined();
  });

  it('points at the first row that does not follow and never repairs it', () => {
    const missing = [ascending[0]!, ascending[2]!];
    expect(statementBalance('PLN', missing)).toMatchObject({ status: 'BROKEN', row: 4, opening: null, closing: null });
    expect(statementBalance('PLN', [...missing].reverse())).toMatchObject({ status: 'BROKEN', row: 4 });
  });

  it('does not guess the closing balance when the order of one day is ambiguous', () => {
    const pair = [row(2, '2026-01-05', '100', '100'), row(3, '2026-01-05', '-100', '0')];
    expect(statementBalance('PLN', pair)?.status).toBe('UNCLEAR');
    const timed = [row(2, '2026-01-05', '100', '100', '08:00:00'), row(3, '2026-01-05', '-100', '0', '09:00:00')];
    expect(statementBalance('PLN', timed)).toMatchObject({ status: 'CONSISTENT', opening: '0', closing: '0' });
    expect(statementBalance('PLN', [...timed].reverse())).toMatchObject({ opening: '0', closing: '0' });
  });

  it('does not add up several running balances of one currency', () => {
    const rows = ascending.map((r, i) => ({ ...r, series: i ? 'Savings' : 'Current' }));
    expect(statementBalance('PLN', rows)?.status).toBe('UNCLEAR');
  });

  it('leaves out the days that a neighbouring statement can still change', () => {
    const file = { from: '2026-02-01', to: '2026-02-28' };
    expect(provenDays(file, [])).toEqual({ first: '2026-02-01', last: '2026-02-28' });
    // A payment made on 30 January and booked in February; 31 January belongs to the previous statement.
    expect(provenDays({ ...file, from: '2026-01-30' }, ['2026-01-31'])).toEqual({
      first: '2026-01-31',
      last: '2026-02-28',
    });
    // The file ends in the middle of its last day, or the next statement holds a payment made on 27 February.
    expect(provenDays(file, ['2026-02-28'])).toEqual({ first: '2026-02-01', last: '2026-02-27' });
    expect(provenDays(file, ['2026-02-15', '2026-02-27'])).toEqual({ first: '2026-02-01', last: '2026-02-26' });
    expect(provenDays({ from: '2026-02-01', to: '2026-02-03' }, ['2026-02-02'])).toBeUndefined();
  });
});
