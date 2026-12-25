import { describe, expect, it } from 'vitest';
import type { Activity } from '@finoryt/ledger';
import { neededPrices } from '../src/finance/market.js';
import { decodePrices } from '../src/finance/prices.js';

const read = (text: string, target?: { asset: string; currency: string }) => decodePrices(Buffer.from(text), target);
const etf = { asset: 'ETF:DEMO', currency: 'PLN' };

describe('price files', () => {
  it('reads the template with several assets', () => {
    expect(
      read('date,asset,price,currency\n2026-01-05,ETF:DEMO,12.5,EUR\n2026-01-05,SOL,110.000000000000000001,USDT\n\n'),
    ).toEqual({
      points: [
        { date: '2026-01-05', asset: 'ETF:DEMO', price: '12.5', currency: 'EUR', origin: 'FILE' },
        { date: '2026-01-05', asset: 'SOL', price: '110.000000000000000001', currency: 'USDT', origin: 'FILE' },
      ],
      skipped: 0,
    });
  });

  it.each([
    ['Date,Open,High,Low,Close,Volume\n2026-01-05,1,3,1,2.25,100\n2026-01-06,,,,null,0', 1],
    ['Data;Otwarcie;Najwyższy;Najniższy;Zamknięcie;Wolumen\r\n05.01.2026;1;3;1;2,25;100\r\n', 0],
    ['\ufeff<TICKER>,<DATE>,<OPEN>,<CLOSE>\nDEMO.PL,20260105,1,2.25', 0],
    ['date\tprice\tcurrency\n2026-01-05\t2.25\tEUR', 0],
  ])('reads a quote history of the chosen asset', (text, skipped) => {
    expect(read(text, etf)).toEqual({
      points: [{ ...etf, date: '2026-01-05', price: '2.25', origin: 'FILE' }],
      skipped,
    });
  });

  it('reads Polish headers saved in the Windows encoding', () => {
    const bytes = Buffer.concat([Buffer.from('Data;Zamkni'), Buffer.from([0xea]), Buffer.from('cie\n2026-01-05;2,25')]);
    expect(decodePrices(bytes, etf).points[0]).toMatchObject({ price: '2.25' });
  });

  it.each([
    'date,asset,price,currency\n2026-01-05,ETF:DEMO,1,EUR\n2026-01-06,ETF:DEMO,"1,234",EUR',
    'date,asset,price,currency\n2026-01-05,ETF:DEMO,1,EUR\n2026-13-06,ETF:DEMO,1,EUR',
    'date,asset,price,currency\n2026-01-05,ETF:DEMO,1,EUR\n2999-01-06,ETF:DEMO,1,EUR',
    'date,asset,price,currency\n2026-01-05,ETF:DEMO,1,EUR\n2026-01-06,ETF:DEMO,0,EUR',
    'date,asset,price,currency\n2026-01-05,ETF:DEMO,1,EUR\n2026-01-06,PLN,1,EUR',
    'date,asset,price,currency\n2026-01-05,ETF:DEMO,1,EUR\n2026-01-06,ETF:DEMO,1,POINTS',
    'date,asset,price,currency\n2026-01-05,USDT,1,EUR\n2026-01-05,USDT,1.01,EUR',
    'date,asset,price,currency\n2026-01-05,ETF:DEMO,1,EUR\n01/06/2026,ETF:DEMO,1,EUR',
  ])('rejects the whole file and names the unclear row', (text) => {
    expect(() => read(text)).toThrow(expect.objectContaining({ row: 3 }));
  });

  it('needs known columns and an asset', () => {
    for (const text of ['', 'date,asset\n2026-01-05,SOL', 'Date,Close,Price\n2026-01-05,1,1', 'date,price'])
      expect(() => read(text, etf)).toThrow();
    expect(() => read('Date,Close\n2026-01-05,1')).toThrow(/asset/);
    expect(() => read('date,price\n' + '2026-01-05,1\n'.repeat(20001), etf)).toThrow(/rows/);
  });
});

it('needs prices only for the days a coin was held', () => {
  const row = (date: string, asset: string, quantity: string) =>
    ({
      date,
      legs: [{ role: quantity.startsWith('-') ? 'OUT' : 'IN', asset, quantity: quantity.replace('-', '') }],
    }) as Activity;
  const history = [
    row('2026-01-01', 'BTC', '1'),
    row('2026-01-02', 'SOL', '5'),
    row('2026-01-03', 'USDT', '5'),
    row('2026-01-04', 'ETF:DEMO', '5'),
    row('2026-01-05', 'EUR', '5'),
    row('2026-01-09', 'SOL', '-5'),
    row('2026-01-10', 'USDT', '-5'),
    row('2026-02-20', 'ETH', '5'),
  ];
  const stated = {
    id: 'c',
    accountId: 'a',
    account: 'A',
    asset: 'DOT',
    date: '2026-01-07',
    amount: '3',
    origin: 'MANUAL',
  };
  expect(neededPrices(history, [stated, { ...stated, asset: 'SOL', amount: '0' }], '2026-01-31')).toEqual([
    { asset: 'BTC', from: '2026-01-01', to: '2026-01-31' },
    { asset: 'DOT', from: '2026-01-07', to: '2026-01-31' },
    { asset: 'SOL', from: '2026-01-02', to: '2026-01-09' },
    { asset: 'USDT', from: '2026-01-03', to: '2026-01-31' },
  ]);
});
