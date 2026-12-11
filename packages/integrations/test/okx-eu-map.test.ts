import { describe, expect, it } from 'vitest';
import { AssetQualifier, classifyEvent, toTaxEntries, type LedgerEvent } from '@finoryt/ledger';
import { calculatePit38Crypto } from '@finoryt/tax-engine';
import { mapOkxEu } from '../src/okx-eu/map.js';
import { OKX_FIXTURE } from './fixtures/synthetic/okx-eu.js';

const result = mapOkxEu('okx-main', OKX_FIXTURE);
const byRaw = (key: string): LedgerEvent | undefined => result.events.find((e) => e.rawKeys.includes(key));

describe('mapOkxEu', () => {
  it('stores every source row as a raw record with a stable key', () => {
    const total = Object.values(OKX_FIXTURE).reduce((n, rows) => n + rows.length, 0);
    expect(result.rawRecords).toHaveLength(total);
    expect(result.rawRecords.every((r) => r.idempotencyKey.startsWith('ext:'))).toBe(true);
    expect(mapOkxEu('okx-main', OKX_FIXTURE).events.map((e) => e.id)).toEqual(result.events.map((e) => e.id));
  });

  it('buy fill: gross EUR out, gross BTC in, BTC fee as a separate leg', () => {
    expect(byRaw('ext:spot-fills:b-fill-1')).toMatchObject({
      type: 'TRADE',
      channel: 'SPOT',
      occurredAt: '2026-03-10T10:00:00.000Z',
      legs: [
        { role: 'OUT', asset: 'EUR', quantity: '950.005' },
        { role: 'IN', asset: 'BTC', quantity: '0.01' },
        { role: 'FEE', asset: 'BTC', quantity: '0.00001' },
      ],
    });
  });

  it('sell fill: gross proceeds and EUR fee; rebate becomes a separate reward', () => {
    expect(byRaw('ext:spot-fills:b-fill-2')?.legs).toEqual([
      { role: 'OUT', asset: 'BTC', quantity: '0.005' },
      { role: 'IN', asset: 'EUR', quantity: '480' },
      { role: 'FEE', asset: 'EUR', quantity: '0.48' },
    ]);
    const rebate = result.events.find((e) => e.id.endsWith('b-fill-3:rebate'));
    expect(rebate).toMatchObject({ type: 'REWARD', legs: [{ role: 'IN', asset: 'EUR', quantity: '0.003' }] });
    expect(result.events.find((e) => e.id.endsWith('b-fill-3'))?.legs).toHaveLength(2); // no fee leg for a rebate
  });

  it('unusual fill subtypes are kept for review, malformed rows are reported', () => {
    expect(byRaw('ext:spot-fills:b-fill-4')?.type).toBe('UNKNOWN');
    expect(result.issues).toEqual([{ dataset: 'spot-fills', rawKey: 'ext:spot-fills:b-fill-5', message: 'fillSz is a JSON number; expected a string' }]);
  });

  it('fill direction comes from side, not subType (real-account quirk: buy with subType 2)', () => {
    expect(byRaw('ext:spot-fills:b-fill-6')).toMatchObject({
      type: 'TRADE',
      channel: 'SPOT',
      legs: [
        { role: 'OUT', asset: 'PLN', quantity: '38.85' },
        { role: 'IN', asset: 'USDC', quantity: '10.5' },
      ],
    });
  });

  it('fiat deposits/withdrawals exist only as funding bills; data migration bills are internal', () => {
    const fiat = mapOkxEu('okx-main', {
      'funding-bills': [
        { billId: 'pln-1', ccy: 'PLN', balChg: '100', bal: '100', type: '1', ts: '1767261600000', notes: 'Deposit' },
        { billId: 'pln-2', ccy: 'PLN', balChg: '-40', bal: '60', type: '2', ts: '1767348000000', notes: 'Withdrawal' },
        { billId: 'mig-1', ccy: 'PLN', balChg: '-60', bal: '0', type: '326', ts: '1767434400000', notes: 'Data migration out' },
        { billId: 'mig-2', ccy: 'PLN', balChg: '60', bal: '60', type: '327', ts: '1767434400000', notes: 'Data migration in' },
      ],
    });
    expect(fiat.events.map((e) => [e.type, e.legs])).toEqual([
      ['FIAT_DEPOSIT', [{ role: 'IN', asset: 'PLN', quantity: '100' }]],
      ['FIAT_WITHDRAWAL', [{ role: 'OUT', asset: 'PLN', quantity: '40' }]],
    ]);
    expect(fiat.skipped).toEqual({ 'funding-bills: type 326 internal move between own accounts': 1, 'funding-bills: type 327 internal move between own accounts': 1 });
  });

  it('derivative trading bills are kept as DERIVATIVE events instead of being dropped', () => {
    expect(byRaw('ext:trading-bills:tb-3')?.channel).toBe('DERIVATIVE');
    expect(byRaw('ext:trading-bills:tb-2')).toBeUndefined();
    expect(byRaw('ext:trading-bills:tb-3')).toMatchObject({ type: 'UNKNOWN', legs: [{ role: 'OUT', asset: 'USDC', quantity: '1.25' }] });
    expect(byRaw('ext:trading-bills:tb-4')).toMatchObject({ type: 'UNKNOWN', legs: [{ role: 'IN', asset: 'USDC', quantity: '0.0123' }] });
    expect(byRaw('ext:trading-bills:tb-4')?.note).toContain('FUTURES');
  });

  it('convert: only fully filled trades', () => {
    expect(byRaw('ext:convert-history:c-1')?.legs).toEqual([
      { role: 'OUT', asset: 'EUR', quantity: '300' },
      { role: 'IN', asset: 'ETH', quantity: '0.1' },
    ]);
    expect(byRaw('ext:convert-history:c-2')).toBeUndefined();
  });

  it('deposits and withdrawals: only completed ones, withdrawal fee as a leg', () => {
    expect(byRaw('ext:deposits:d-1')).toMatchObject({ type: 'TRANSFER_IN', legs: [{ role: 'IN', asset: 'BTC', quantity: '0.02' }] });
    expect(byRaw('ext:deposits:d-2')).toBeUndefined();
    expect(byRaw('ext:withdrawals:w-1')?.legs).toEqual([
      { role: 'OUT', asset: 'BTC', quantity: '0.004' },
      { role: 'FEE', asset: 'BTC', quantity: '0.0001' },
    ]);
    expect(byRaw('ext:withdrawals:w-2')).toBeUndefined();
  });

  it('funding bills never double count deposits, withdrawal fees, internal moves or converts', () => {
    for (const covered of ['f-1', 'f-2', 'f-5', 'f-6', 'f-11']) expect(byRaw(`ext:funding-bills:${covered}`)).toBeUndefined();
    expect(byRaw('ext:trading-bills:tb-1')).toBeUndefined();
    expect(result.skipped).toMatchObject({
      'funding-bills: type 1 covered by deposit/withdrawal history': 1,
      'funding-bills: type 221 covered by deposit/withdrawal history': 1,
      'funding-bills: type 130 internal move between own accounts': 1,
      'funding-bills: convert bill covered by convert history': 2,
      'trading-bills: kept for reconciliation (trades come from spot-fills)': 2,
      'convert-history: not fullyFilled': 1,
      'deposits: state 0 (not credited)': 1,
      'withdrawals: state -1 (not successful)': 1,
    });
  });

  it('funding bills: unmatched buy pair becomes a trade; airdrop, P2P, unpaired and unknown go to review', () => {
    const buy = result.events.find((e) => e.rawKeys.length === 2);
    expect(buy).toMatchObject({ type: 'TRADE', channel: 'CONVERT', legs: [{ role: 'OUT', asset: 'EUR', quantity: '150' }, { role: 'IN', asset: 'BTC', quantity: '0.0015' }] });
    expect(byRaw('ext:funding-bills:f-3')).toMatchObject({ type: 'REWARD', channel: 'AIRDROP' });
    expect(byRaw('ext:funding-bills:f-4')).toMatchObject({ type: 'UNKNOWN', channel: 'P2P' });
    expect(byRaw('ext:funding-bills:f-9')?.type).toBe('UNKNOWN');
    expect(byRaw('ext:funding-bills:f-10')?.type).toBe('UNKNOWN');
  });

  it('end to end: OKX → ledger → tax engine', () => {
    const assets = new AssetQualifier();
    const classifications = new Map(result.events.map((e) => [e.id, classifyEvent(e, { assets })]));
    const fx = (currency: string, localDate: string) =>
      currency === 'EUR' ? { currency, mid: '4.2500', table: 'synthetic', effectiveDate: new Date(Date.parse(`${localDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) } : undefined;
    const { entries, reviewEventIds } = toTaxEntries(2026, result.events, classifications, fx);
    const r = calculatePit38Crypto({ taxYear: 2026, entries });
    // revenue: 480 + 30 (ETH sell) EUR × 4.25 = 2040.00 + 127.50
    // costs: 950.005×4.25=4037.52, fee 0.48×4.25=2.04, convert 300×4.25=1275.00, bill-pair 150×4.25=637.50,
    // USDC buy for PLN (USDC is a virtual currency since #7): 10.5 × 3.7 = 38.85
    expect(r.fields).toMatchObject({ revenue: '2167.50', costsYear: '5990.91', income: '0.00', excessCosts: '3823.41' });
    expect(r.status).toBe('PRELIMINARY');
    // review: crypto fee on the buy, rebate, airdrop, P2P, subtype 236, unpaired and unknown bills,
    // futures bills are DERIVATIVE (excluded, no review)
    expect(reviewEventIds).toHaveLength(7);
    expect(classifications.get(byRaw('ext:trading-bills:tb-3')!.id)).toMatchObject({ kind: 'DERIVATIVE', reviewStatus: 'AUTO', lines: [] });
  });
});
