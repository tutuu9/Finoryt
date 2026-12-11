import { describe, expect, it } from 'vitest';
import { AssetQualifier, classifyEvent, toTaxEntries, type LedgerEvent } from '@finoryt/ledger';
import { calculatePit38Crypto } from '@finoryt/tax-engine';
import { mapBybitEu } from '../src/bybit-eu/map.js';
import { BYBIT_FIXTURE } from './fixtures/synthetic/bybit-eu.js';

const result = mapBybitEu('bybit-main', BYBIT_FIXTURE);
const byRaw = (key: string): LedgerEvent | undefined => result.events.find((e) => e.rawKeys.includes(key) && !e.id.endsWith(':rebate'));

describe('mapBybitEu', () => {
  it('real export shape (2026-12-03): lower-case side and FilledQty as the executed base quantity', () => {
    const real = mapBybitEu('bybit-main', {
      'trade-1': [
        // synthetic values; field set and value formats copied from a real export
        { OrderID: '2100000000000000001', TradeID: '2200000000000000001', Symbol: 'USDCPLN', Side: 'buy', BaseCoin: 'USDC', QuoteCoin: 'PLN', ExecPrice: '3.7', ExecValue: '37.37', FilledQty: '10.1', TradingFee: '0.0101', FeeToken: 'USDC', TradeTime: '1764500000000' },
        { OrderID: '2100000000000000002', TradeID: '2200000000000000002', Symbol: 'USDCPLN', Side: 'sell', BaseCoin: 'USDC', QuoteCoin: 'PLN', ExecPrice: '3.71', ExecValue: '18.55', FilledQty: '5', TradingFee: '0.02', FeeToken: 'PLN', TradeTime: '1764600000000' },
      ],
    });
    expect(real.issues).toEqual([]);
    expect(real.events.map((e) => [e.type, e.legs])).toEqual([
      ['TRADE', [{ role: 'OUT', asset: 'PLN', quantity: '37.37' }, { role: 'IN', asset: 'USDC', quantity: '10.1' }, { role: 'FEE', asset: 'USDC', quantity: '0.0101' }]],
      ['TRADE', [{ role: 'OUT', asset: 'USDC', quantity: '5' }, { role: 'IN', asset: 'PLN', quantity: '18.55' }, { role: 'FEE', asset: 'PLN', quantity: '0.02' }]],
    ]);
  });

  it('stores every report row as a raw record with a stable key', () => {
    const total = Object.values(BYBIT_FIXTURE).reduce((n, rows) => n + rows.length, 0);
    expect(result.rawRecords).toHaveLength(total);
    expect(result.rawRecords.every((r) => r.source === 'BYBIT_EU' && r.origin === 'FILE')).toBe(true);
    expect(mapBybitEu('bybit-main', BYBIT_FIXTURE).events.map((e) => e.id)).toEqual(result.events.map((e) => e.id));
  });

  it('spot buy: gross quote out, derived base in, fee leg; UNIX ms read as UTC', () => {
    expect(byRaw('ext:trade-1:t-1')).toMatchObject({
      type: 'TRADE',
      channel: 'SPOT',
      occurredAt: '2026-04-10T10:00:00.000Z',
      legs: [
        { role: 'OUT', asset: 'EUR', quantity: '950' },
        { role: 'IN', asset: 'BTC', quantity: '0.01' },
        { role: 'FEE', asset: 'BTC', quantity: '0.00001' },
      ],
    });
  });

  it('spot sell: gross proceeds and EUR fee; a negative fee becomes a rebate reward', () => {
    expect(byRaw('ext:trade-1:t-2')?.legs).toEqual([
      { role: 'OUT', asset: 'BTC', quantity: '0.005' },
      { role: 'IN', asset: 'EUR', quantity: '480' },
      { role: 'FEE', asset: 'EUR', quantity: '0.48' },
    ]);
    expect(byRaw('ext:trade-1:t-3')?.legs).toHaveLength(2);
    expect(result.events.find((e) => e.id.endsWith('t-3:rebate'))).toMatchObject({ type: 'REWARD', legs: [{ role: 'IN', asset: 'EUR', quantity: '0.003' }] });
  });

  it('inexact base quantity goes to review; malformed rows are reported, not dropped', () => {
    expect(byRaw('ext:trade-1:t-4')?.type).toBe('UNKNOWN');
    expect(result.issues).toEqual([{ dataset: 'trade-1', rawKey: 'ext:trade-1:t-5', message: 'ExecValue is a JSON number; expected a string' }]);
  });

  it('crypto and fiat deposits and withdrawals', () => {
    expect(byRaw('ext:depositandwithdrawal-1:tx-in-1')).toMatchObject({ type: 'TRANSFER_IN', occurredAt: '2026-04-01T12:00:00.000Z', legs: [{ role: 'IN', asset: 'BTC', quantity: '0.02' }] });
    expect(byRaw('ext:depositandwithdrawal-6:tx-out-1')).toMatchObject({
      type: 'TRANSFER_OUT',
      legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.004' }, { role: 'FEE', asset: 'BTC', quantity: '0.0001' }],
    });
    expect(byRaw('ext:depositandwithdrawal-3:f-1')).toMatchObject({ type: 'FIAT_DEPOSIT', legs: [{ role: 'IN', asset: 'EUR', quantity: '1000' }] });
    expect(byRaw('ext:depositandwithdrawal-3:f-2')).toMatchObject({
      type: 'FIAT_WITHDRAWAL',
      legs: [{ role: 'OUT', asset: 'EUR', quantity: '200' }, { role: 'FEE', asset: 'EUR', quantity: '1' }],
    });
  });

  it('P2P, card and third-party purchases are trades', () => {
    expect(byRaw('ext:depositandwithdrawal-2:p-1')).toMatchObject({ type: 'TRADE', channel: 'P2P', legs: [{ role: 'OUT', asset: 'PLN', quantity: '400' }, { role: 'IN', asset: 'USDT', quantity: '100' }] });
    expect(byRaw('ext:depositandwithdrawal-4:e-1')).toMatchObject({
      type: 'TRADE',
      channel: 'CARD',
      legs: [{ role: 'OUT', asset: 'EUR', quantity: '100' }, { role: 'IN', asset: 'BTC', quantity: '0.001' }, { role: 'FEE', asset: 'EUR', quantity: '2' }],
    });
    expect(byRaw('ext:depositandwithdrawal-5:tp-1')?.legs).toEqual([{ role: 'OUT', asset: 'EUR', quantity: '50' }, { role: 'IN', asset: 'ETH', quantity: '0.02' }]);
  });

  it('earn, bonus and airdrop become rewards', () => {
    const channels = result.events.filter((e) => e.type === 'REWARD').map((e) => e.channel ?? '');
    expect(channels.sort()).toEqual(['AIRDROP', 'BONUS', 'BONUS', 'EARN']);
  });

  it('NFT and unknown reports are kept as raw records and skipped with a reason', () => {
    const r = mapBybitEu('x', { 'depositandwithdrawal-7': [{ a: '1' }], 'mystery-1': [{ b: '2' }] });
    expect(r.events).toEqual([]);
    expect(r.rawRecords).toHaveLength(2);
    expect(r.skipped).toEqual({ 'depositandwithdrawal-7: NFT report has no documented fields': 1, 'mystery-1: unknown report': 1 });
  });

  it('end to end: Bybit → ledger → tax engine', () => {
    const assets = new AssetQualifier();
    const classifications = new Map(result.events.map((e) => [e.id, classifyEvent(e, { assets })]));
    const fx = (currency: string, localDate: string) =>
      currency === 'EUR' ? { currency, mid: '4.2500', table: 'synthetic', effectiveDate: new Date(Date.parse(`${localDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) } : undefined;
    const { entries, reviewEventIds } = toTaxEntries(2026, result.events, classifications, fx);
    const r = calculatePit38Crypto({ taxYear: 2026, entries });
    // revenue: (480 + 30) EUR × 4.25 = 2167.50
    // costs: buy 950, sell fee 0.48, card 100 + fee 2, third-party 50 → 1102.48 EUR × 4.25 = 4685.54
    expect(r.fields).toMatchObject({ revenue: '2167.50', costsYear: '4685.54', income: '0.00', excessCosts: '2518.04' });
    expect(r.status).toBe('PRELIMINARY');
    expect(reviewEventIds.length).toBeGreaterThan(0);
    expect(reviewEventIds).toEqual(expect.arrayContaining(['bybit-main:ext:trade-1:t-4', 'bybit-main:ext:trade-1:t-3:rebate']));
  });
});
