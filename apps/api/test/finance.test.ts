import { readFileSync } from 'node:fs';
import { it, expect, describe } from 'vitest';
import { monthly, answer, type SourceKind, type Activity } from '@finoryt/ledger';
import { fills, positions } from '../src/accounts/positions.js';
import { month, plainMonth } from '../src/finance/input.js';
import { normalize } from '../src/finance/statement.js';
import { table } from '../src/finance/table.js';

const fixture = (file: string) => readFileSync(new URL('../../../tests/fixtures/synthetic/' + file, import.meta.url));
async function activity(source: SourceKind, file: string): Promise<Activity[]> {
  const entries = normalize({ source, id: 'a' }, await table(fixture(file), 'csv'));
  return entries.flatMap((r) =>
    r.events.map((e) => ({
      id: e.id,
      accountId: 'a',
      account: 'demo',
      source,
      kind: r.financeKind ?? e.type,
      date: e.occurredAt.slice(0, 10),
      legs: e.legs,
      description: e.note ?? '',
      category: null,
    })),
  );
}
it.each(['1900-01', '2026-02', '2026-12', '2099-12'])('rebuilds the month %s unchanged', (text) => {
  expect(plainMonth(month.parse(text))).toBe(text);
});
describe('statements', () => {
  it.each([
    ['BYBIT_EU', 'bybit.csv'],
    ['OKX_EU', 'okx.csv'],
    ['MEXC', 'mexc.csv'],
  ] as const)('uses the %s mapper', async (source, file) => {
    const rows = await activity(source, file);
    expect(rows[0]?.legs.map((l) => l.quantity)).toEqual(['90', '0.001', '0.1']);
  });
  it.each(['XTB', 'TRADING_212'] as const)('separates fills, fees and fractional shares on %s', async (source) => {
    const rows = await activity(source, 'broker.csv');
    const r = monthly(rows, '2026-03', []);
    expect(new Set(rows.map((e) => e.id)).size).toBe(4);
    expect(r.estimates[0]).toMatchObject({ cost: '101', realized: '23' });
    expect(r.wallets.find((w) => w.asset === 'STOCK:EXAMPLE')?.amount).toBe('0.100000000000000001');
    expect(monthly(rows.slice(2), '2026-03', []).unavailable[0]?.asset).toBe('ETF:DEMO');
  });
  it.each(['MBANK', 'REVOLUT', 'ZEN'] as const)('keeps FX out of expense totals for %s', async (source) => {
    const rows = await activity(source, 'wallet.csv');
    const r = monthly(rows, '2026-03', [{ kind: 'SUBSCRIPTION', currency: 'EUR', amount: '7.99', saved: '0' }], {
      months: 2,
      currency: 'EUR',
      monthlyIncome: '10',
      monthlyExpenses: '5',
      once: '-1',
    });
    expect(r.expenses).toEqual([
      { asset: 'PLN', amount: '2011' },
      { asset: 'EUR', amount: '10' },
    ]);
    expect(r.wallets.map((w) => w.amount)).toEqual(['3568', '90']);
    expect(r.forecast.map((f) => f.closing)).toEqual(['86.01', '83.02']);
    expect(answer(r, 'nietypowe').rows).toHaveLength(1);
    expect(answer(r, 'fees').rows).toEqual([{ asset: 'PLN', amount: '1.01' }]);
    expect(r.activity.find((a) => a.description === 'Taxi')).toMatchObject({ category: null, suggestion: 'transport' });
    expect(answer(r, 'delete every transaction').rows).toEqual([]);
  });
  it('learns from confirmed labels without modifying either transaction', async () => {
    const [sample] = await activity('ZEN', 'wallet.csv');
    const first = { ...sample!, kind: 'EXPENSE', description: 'Synthetic store', category: 'food' };
    const next = { ...first, id: 'next', category: null };
    const report = monthly([first, next], '2026-03', []);
    expect(report.activity[0]).toMatchObject({ suggestion: 'food', category: null });
    expect(next.category).toBeNull();
    expect(first.category).toBe('food');
  });

  it('keeps indistinguishable no-ID payments within the same batch and reproduces the keys', async () => {
    const row = { date: '2026-03-01', description: 'Test', amount: '-10.00', currency: 'PLN' };
    const keys = () => normalize({ id: 'm', source: 'MBANK' }, [row, row]).map((e) => e.idempotencyKey);
    expect(new Set(keys()).size).toBe(2);
    expect(keys()).toEqual(keys());
  });

  it('handles a semicolon statement and quoted decimals', async () => {
    const r = await table(
      Buffer.from('#Data operacji;#Opis operacji;#Kwota;#Waluta\n2026-03-01;Taxi;"-1,22";PLN'),
      'csv',
    );
    expect(normalize({ id: 'm', source: 'MBANK' }, r)[0]?.events[0]?.legs[0]?.quantity).toBe('1.22');
  });
  it('handles a bank preamble, trailing separators and a currency suffix', async () => {
    const rows = await table(
      Buffer.from('Synthetic\n#Data operacji;#Opis operacji;#Kwota;\n2026-03-01;Taxi;-1 234,56 PLN;'),
      'csv',
      'MBANK',
    );
    expect(normalize({ id: 'm', source: 'MBANK' }, rows)[0]?.events[0]?.legs[0]).toEqual({
      role: 'OUT',
      quantity: '1234.56',
      asset: 'PLN',
    });
  });

  it('reads numeric XLSX cells as their original text', async () => {
    const r = await table(fixture('wallet.xlsx'), 'xlsx');
    expect(r).toEqual(await table(fixture('wallet.csv'), 'csv'));
  });
  it('rejects incomplete or overflowing records and ambiguous status', () => {
    for (const input of [
      { amount: '1e2' },
      { amount: '1.1234567890123456789' },
      { kind: 'FX' },
      { currency: '' },
      { date: '2025-02-29' },
      { State: 'PENDING' },
    ])
      expect(() =>
        normalize({ source: 'ZEN', id: 'a' }, [{ date: '2026-03-03', amount: '-1', currency: 'EUR', ...input }]),
      ).toThrow();
  });
  it('requests only positions and preserves provider decimal tokens', async () => {
    const data = await positions({ apiKey: 'synthetic', apiSecret: 'synthetic' }, async (url, options) => {
      expect(url).toBe('https://live.trading212.com/api/v0/equity/positions');
      expect(options).toMatchObject({ method: 'GET', redirect: 'error' });
      return new Response(
        '[{"instrument":{"ticker":"DEMO"},"quantity":1.000000000000000001,"walletImpact":{"currency":"PLN","currentValue":1.01,"totalCost":1,"unrealizedProfitLoss":0.01}}]',
      );
    });
    expect(data[0]?.quantity).toBe('1.000000000000000001');
  });
});

it('Trading 212 uses fill IDs and wallet net amounts, skips corporate actions and limits pagination', async () => {
  const requests: string[] = [];
  const request: typeof fetch = async (url, options) => {
    expect(options?.method).toBe('GET');
    requests.push(String(url));
    if (String(url).endsWith('/metadata/instruments'))
      return Response.json([
        { ticker: 'TEST', type: 'ETF' },
        { ticker: 'SYNAd_EQ', type: 'STOCK' },
      ]);
    const item = {
      order: { id: 123, ticker: 'TEST', side: 'BUY' },
      fill: {
        id: 456,
        filledAt: '2026-03-01T10:00:00Z',
        type: 'TRADE',
        quantity: '0.3',
        walletImpact: { currency: 'EUR', netValue: '-13.07', taxes: [{ quantity: '0.01' }] },
      },
    };
    const abroad = { order: { ...item.order, ticker: 'SYNAd_EQ' }, fill: { ...item.fill, id: 458 } };
    return Response.json({
      items: [item, { ...item, fill: { ...item.fill, id: 457 } }, { fill: { type: 'STOCK_SPLIT' } }, abroad],
      nextPagePath: '/api/v0/equity/history/orders?cursor=300&limit=50',
    });
  };
  const page = await fills('a', { apiKey: 'synthetic', apiSecret: 'synthetic' }, '400', request);
  expect(page.skipped).toBe(1);
  expect(page.nextCursor).toBe('300');
  expect(page.entries.map((e) => e.externalId)).toEqual(['456', '457', '458']);
  // The provider marks some exchanges with a lower-case letter.
  expect(page.entries[2]!.events[0]!.legs[1]!.asset).toBe('STOCK:SYNAD_EQ');
  expect(page.entries[0]!.events[0]!.legs.map((l) => l.quantity)).toEqual(['13.07', '0.3']);
  expect(requests[0]).toBe('https://live.trading212.com/api/v0/equity/history/orders?limit=50&cursor=400');
  await expect(
    fills('a', { apiKey: 'synthetic', apiSecret: 'synthetic' }, undefined, async () =>
      Response.json({ items: [], nextPagePath: 'https://example.test/?cursor=20' }),
    ),
  ).rejects.toThrow();
});
