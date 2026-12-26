import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import type { SourceKind } from '@finoryt/ledger';
import { decodeStatement } from '../src/finance/native.js';

const sample = (name: string) =>
  readFileSync(new URL('../../../tests/fixtures/synthetic/exports/' + name, import.meta.url));
const parse = (source: SourceKind, file: string) =>
  decodeStatement({ id: 'demo', source }, sample(file), file.endsWith('xlsx') ? 'xlsx' : 'csv', { offset: '+02:00' });

describe('source exports', () => {
  it.each([
    ['REVOLUT', 'revolut'],
    ['ZEN', 'zen'],
    ['MBANK', 'mbank'],
    ['XTB', 'xtb'],
    ['TRADING_212', 'trading212'],
    ['MEXC', 'mexc'],
    ['OKX_EU', 'okx'],
    ['BYBIT_EU', 'bybit'],
  ] as const)('keeps %s events and keys stable between CSV and XLSX', async (source, name) => {
    const events = async (ext: string) =>
      (await parse(source, name + '.' + ext)).entries.map((e) => ({ key: e.idempotencyKey, events: e.events }));
    expect(await events('xlsx')).toEqual(await events('csv'));
  });
  it.each(['BYBIT_EU', 'OKX_EU'] as const)(
    'maps %s confirmed transfers with an explicit hash and net settlement',
    async (source) => {
      const incoming = await parse(source, 'mexc-deposit.csv');
      const outgoing = await parse(source, 'mexc-withdraw.csv');
      expect(incoming.entries[0]!.events[0]).toMatchObject({
        type: 'TRANSFER_IN',
        legs: [{ role: 'IN', quantity: '0.002' }],
      });
      expect(outgoing.entries[0]!.events[0]).toMatchObject({
        type: 'TRANSFER_OUT',
        legs: [
          { role: 'OUT', quantity: '0.002' },
          { role: 'FEE', quantity: '0.001' },
        ],
      });
    },
  );
  it('reads Polish statuses and amounts without assuming PLN for missing currency', async () => {
    const bytes = Buffer.from(
      'Data transakcji;Rodzaj transakcji;Status transakcji;Kwota\n31.03.2026;Przelew;Transakcja zrealizowana;1 234,56',
    );
    const account = { id: 'demo', source: 'ZEN' as const };
    await expect(decodeStatement(account, bytes, 'csv')).rejects.toMatchObject({ row: 2 });
    const result = await decodeStatement(account, bytes, 'csv', { currency: 'EUR' });
    expect(result.entries[0]?.events[0]?.legs).toMatchObject([{ asset: 'EUR', quantity: '1234.56' }]);
  });
  it('skips pending rows, retains fees and original fields', async () => {
    const r = await parse('REVOLUT', 'revolut.csv');
    expect(r.skipped).toEqual([3]);
    expect(r.entries).toMatchObject([
      {
        financeKind: 'BANK_TRANSFER',
        row: 2,
        payload: { _export: { fields: { Amount: '-250' } } },
        events: [
          {
            occurredAt: '2026-03-30T12:01:00.000Z',
            legs: [
              { role: 'OUT', quantity: '250' },
              { role: 'FEE', quantity: '0.1' },
            ],
          },
        ],
      },
    ]);
    expect((await parse('ZEN', 'zen.csv')).entries[0]).toMatchObject({
      financeKind: 'BANK_TRANSFER',
      events: [{ legs: [{ role: 'IN', asset: 'PLN', quantity: '250' }] }],
    });
  });
  it('verifies printed running balances and never blocks the import because of them', async () => {
    const balances = async (source: SourceKind, text: string | Buffer) =>
      (await decodeStatement({ id: 'demo', source }, Buffer.from(text), 'csv')).balances;
    expect(await balances('REVOLUT', sample('revolut.csv'))).toMatchObject([
      { asset: 'PLN', status: 'CONSISTENT', opening: '1000', closing: '749.9', from: '2026-03-30', to: '2026-03-30' },
    ]);
    expect(await balances('MBANK', sample('mbank.csv'))).toMatchObject([{ opening: '5300', closing: '5000' }]);
    expect(await balances('ZEN', sample('zen.csv'))).toEqual([]);
    const template = (rows: string) =>
      balances('ZEN', 'date,description,kind,amount,currency,fee,received,receivedCurrency,balance\n' + rows);
    // The received currency has no printed balance, so only the statement currency is verified.
    expect(
      await template('2026-03-02,A,FX,-10,EUR,1,45,PLN,"1 089,00 EUR"\n2026-03-01,B,INCOME,100,EUR,0,,,1100'),
    ).toMatchObject([{ asset: 'EUR', status: 'CONSISTENT', opening: '1000', closing: '1089' }]);
    for (const unreadable of ['n/a', '5 PLN', '1'.repeat(30)])
      expect(await template('2026-03-02,A,EXPENSE,-10,EUR,0,,,' + unreadable)).toEqual([]);
    const products = sample('revolut.csv')
      .toString()
      .replace(/PENDING,749.90/, 'COMPLETED,10')
      .replace('Current,2026-03-31 13:15:00,', 'Savings,2026-03-31 13:15:00,2026-03-31 13:16:00');
    expect(await balances('REVOLUT', products)).toMatchObject([{ status: 'UNCLEAR', closing: null }]);
  });
  it('reads currency from the preamble and preserves the physical line', async () => {
    expect((await parse('MBANK', 'mbank.csv')).entries[0]).toMatchObject({
      row: 3,
      financeKind: 'BANK_TRANSFER',
      events: [{ legs: [{ role: 'OUT', asset: 'PLN', quantity: '300' }] }],
    });
  });
  it('selects cash operations only, including 1904 serial dates and fractional fills', async () => {
    const a = await parse('XTB', 'xtb.csv'),
      b = await parse('XTB', 'xtb.xlsx');
    expect(b.entries.map((r) => r.events)).toEqual(a.entries.map((r) => r.events));
    expect(b.entries[1]?.events[0]).toMatchObject({
      legs: [
        { asset: 'PLN', quantity: '50' },
        { asset: 'SECURITY:SYN.PL', quantity: '0.5' },
      ],
    });
  });
  it('uses the settled total once', async () => {
    const r = await parse('TRADING_212', 'trading212.csv');
    expect(r.entries.map((e) => e.financeKind)).toEqual(['BUY', 'SELL']);
    expect(r.entries[0]?.events[0]?.legs).toMatchObject([
      { role: 'OUT', quantity: '12.6' },
      { role: 'IN', quantity: '1.25' },
    ]);
  });
  it.each([
    ['BYBIT_EU', 'bybit.csv'],
    ['OKX_EU', 'okx.csv'],
    ['MEXC', 'mexc.csv'],
  ] as const)('maps %s spot executions and repeats deterministically', async (source, file) => {
    const parsed = await parse(source, file);
    expect(parsed).toEqual(await parse(source, file));
    const entries = parsed.entries.filter((e) => e.events.length);
    expect(new Set(entries.map((r) => r.idempotencyKey)).size).toBe(source === 'BYBIT_EU' ? 2 : 1);
    const trade = entries[0]!.events[0]!;
    expect(trade.occurredAt).toBe(source === 'BYBIT_EU' ? '2026-03-30T10:00:00.000Z' : '2026-03-30T08:00:00.000Z');
    expect(trade.legs).toEqual(
      expect.arrayContaining([
        { role: 'IN', asset: 'BTC', quantity: '0.002' },
        { role: 'OUT', asset: 'EUR', quantity: '100' },
        { role: 'FEE', asset: 'EUR', quantity: '0.1' },
      ]),
    );
  });
  it('separates withdrawal settlement and network fee', async () => {
    const out = await parse('MEXC', 'mexc-withdraw.csv'),
      incoming = await parse('MEXC', 'mexc-deposit.csv');
    expect(out.entries[0]?.events[0]?.legs).toMatchObject([
      { role: 'OUT', quantity: '0.002' },
      { role: 'FEE', quantity: '0.001' },
    ]);
    expect(incoming.entries[0]?.events[0]?.legs).toMatchObject([{ role: 'IN', quantity: '0.002' }]);
  });
  it('rejects missing data with the original line number', async () => {
    const bytes = Buffer.from(sample('mbank.csv').toString().replace('-300,00', ''));
    await expect(decodeStatement({ id: 'demo', source: 'MBANK' }, bytes, 'csv')).rejects.toMatchObject({ row: 3 });
  });
});
