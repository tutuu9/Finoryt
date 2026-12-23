import { describe, expect, it } from 'vitest';
import { AssetQualifier, classifyEvent, toTaxEntries, type LedgerEvent } from '@finoryt/ledger';
import { calculatePit38Crypto } from '@finoryt/tax-engine';
import { mapMexc } from '../src/mexc/map.js';
import { MEXC_FIXTURE } from './fixtures/synthetic/mexc.js';

const result = mapMexc('mexc-main', MEXC_FIXTURE);
const byId = (key: string): LedgerEvent | undefined => result.events.find((e) => e.id === `mexc-main:${key}`);
const assets = new AssetQualifier();
const classify = (key: string) => classifyEvent(byId(key)!, { assets });

describe('mapMexc', () => {
  it('stores every record with a stable, unique key', () => {
    const total = Object.values(MEXC_FIXTURE).reduce((n, rows) => n + rows.length, 0);
    expect(result.rawRecords).toHaveLength(total);
    expect(new Set(result.rawRecords.map((r) => r.idempotencyKey)).size).toBe(total);
    expect(result.rawRecords.every((r) => r.source === 'MEXC' && r.origin === 'API')).toBe(true);
    expect(mapMexc('mexc-main', MEXC_FIXTURE).events).toEqual(result.events);
  });

  it('spot trades: direction from isBuyer, base and quote from the symbol list', () => {
    expect(byId('ext:spot-trades:t-buy')).toMatchObject({
      type: 'TRADE',
      channel: 'SPOT',
      occurredAt: '2026-12-01T10:00:00.000Z',
      legs: [{ role: 'OUT', asset: 'EUR', quantity: '800' }, { role: 'IN', asset: 'BTC', quantity: '0.01' }, { role: 'FEE', asset: 'EUR', quantity: '0.4' }],
    });
    expect(byId('ext:spot-trades:t-sell')?.legs).toEqual([
      { role: 'OUT', asset: 'BTC', quantity: '0.004' },
      { role: 'IN', asset: 'EUR', quantity: '328' },
      { role: 'FEE', asset: 'EUR', quantity: '0.16' },
    ]);
    expect(classify('ext:spot-trades:t-vc')).toMatchObject({ kind: 'VC_TO_VC', reviewStatus: 'AUTO', lines: [] });
    expect(classify('ext:spot-trades:t-usdt')).toMatchObject({ kind: 'NEEDS_REVIEW', ruleId: 'unknown-asset' });
  });

  it('a negative commission is a rebate, never netted into the trade', () => {
    expect(byId('ext:spot-trades:t-rebate')?.legs).toHaveLength(2);
    expect(byId('ext:spot-trades:t-rebate:rebate')).toMatchObject({ type: 'REWARD', legs: [{ role: 'IN', asset: 'EUR', quantity: '0.01' }], rawKeys: ['ext:spot-trades:t-rebate'] });
  });

  it('self-trades and amounts that contradict the price go to manual review', () => {
    expect(byId('ext:spot-trades:t-self')).toMatchObject({ type: 'UNKNOWN', legs: [{ role: 'OUT', asset: 'EUR' }, { role: 'IN', asset: 'BTC' }] });
    expect(byId('ext:spot-trades:t-mismatch')).toMatchObject({ type: 'UNKNOWN', legs: [] });
    expect(classify('ext:spot-trades:t-self').reviewStatus).toBe('NEEDS_REVIEW');
  });

  it('records that cannot be read are reported, not dropped', () => {
    expect(result.issues).toEqual([
      { dataset: 'spot-trades', rawKey: 'ext:spot-trades:t-number', message: 'qty is a JSON number; expected a string' },
      { dataset: 'spot-trades', rawKey: 'ext:spot-trades:t-no-side', message: 'missing isBuyer' },
      { dataset: 'spot-trades', rawKey: 'ext:spot-trades:t-delisted', message: 'no base and quote asset known for the symbol' },
      { dataset: 'deposits', rawKey: 'ext:deposits:tx-new-status:ETH:1', message: 'unexpected status' },
    ]);
  });

  it('a trade stored without its symbol is mapped once the symbol is known', () => {
    const rows = MEXC_FIXTURE['spot-trades'].slice(0, 1);
    expect(mapMexc('m', { 'spot-trades': rows })).toMatchObject({ events: [], issues: [{ rawKey: 'ext:spot-trades:t-buy' }] });
    expect(mapMexc('m', { 'spot-trades': rows, symbols: MEXC_FIXTURE.symbols })).toMatchObject({ events: [{ id: 'm:ext:spot-trades:t-buy' }], issues: [] });
  });

  it('deposits and withdrawals: only completed ones, two outputs of one transaction are both kept', () => {
    const deposits = result.events.filter((e) => e.type === 'TRANSFER_IN').map((e) => e.legs[0]);
    expect(deposits).toEqual([
      { role: 'IN', asset: 'BTC', quantity: '0.02' },
      { role: 'IN', asset: 'BTC', quantity: '0.03' },
      { role: 'IN', asset: 'USDC', quantity: '15' },
    ]);
    expect(byId('ext:withdrawals:w-1')).toMatchObject({ type: 'TRANSFER_OUT', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.005' }, { role: 'FEE', asset: 'BTC', quantity: '0.0001' }] });
    expect(byId('ext:withdrawals:w-inside')?.note).toContain('inside MEXC');
    expect(result.skipped).toEqual({ 'deposits: status 4 PENDING (not credited)': 1, 'withdrawals: status 9 CANCEL (not successful)': 1 });
  });

  it('dust conversion: one trade to MX per asset, always reviewed', () => {
    const dust = result.events.filter((e) => e.channel === 'CONVERT');
    expect(dust.map((e) => e.legs)).toEqual([
      [{ role: 'OUT', asset: 'ETH', quantity: '0.0001' }, { role: 'IN', asset: 'MX', quantity: '0.1' }],
      [{ role: 'OUT', asset: 'XRP', quantity: '3' }, { role: 'IN', asset: 'MX', quantity: '0.2' }],
    ]);
    expect(new Set(dust.flatMap((e) => e.rawKeys)).size).toBe(1);
    expect(dust.every((e) => classifyEvent(e, { assets }).reviewStatus === 'NEEDS_REVIEW')).toBe(true);
  });

  it('end to end: MEXC → ledger → tax engine', () => {
    const classifications = new Map(result.events.map((e) => [e.id, classifyEvent(e, { assets })]));
    const fx = (currency: string, localDate: string) =>
      currency === 'EUR' ? { currency, mid: '4.2500', table: 'synthetic', effectiveDate: new Date(Date.parse(`${localDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) } : undefined;
    const { entries } = toTaxEntries(2026, result.events, classifications, fx);
    // revenue: (328 + 81) EUR × 4.25 = 1738.25; costs: (800 + 0.4 + 0.16) EUR × 4.25 = 3402.38
    expect(calculatePit38Crypto({ taxYear: 2026, entries }).fields).toMatchObject({ revenue: '1738.25', costsYear: '3402.38', income: '0.00', excessCosts: '1664.13' });
  });
});
