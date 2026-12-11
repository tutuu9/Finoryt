import { describe, expect, it } from 'vitest';
import { calculatePit38Crypto, type AppliedFx } from '@finoryt/tax-engine';
import {
  applyOverride,
  assignIdempotencyKeys,
  AssetQualifier,
  classifyEvent,
  dedupeByKey,
  toTaxEntries,
  type Classification,
  type LedgerEvent,
} from '../src/index.js';

const ctx = { assets: new AssetQualifier() };
let seq = 0;
function ev(partial: Partial<LedgerEvent> & Pick<LedgerEvent, 'type' | 'legs'>): LedgerEvent {
  return { id: `e${++seq}`, source: 'OKX_EU', accountId: 'acc', occurredAt: '2026-03-10T10:00:00Z', rawKeys: [], ...partial };
}

describe('AssetQualifier', () => {
  it('fiat, assumed virtual currencies and unknown stablecoins', () => {
    expect(ctx.assets.qualify('eur')).toBe('FIAT');
    expect(ctx.assets.qualify('BTC')).toBe('VIRTUAL_CURRENCY');
    expect(ctx.assets.entry('BTC')?.basis).toBe('assumed');
    expect(ctx.assets.qualify('USDT')).toBe('UNKNOWN');
    expect(ctx.assets.qualify('USDC')).toBe('VIRTUAL_CURRENCY'); // maintainer decision #7
    expect(ctx.assets.qualify('USDT')).toBe('UNKNOWN');
  });
});

describe('idempotency keys', () => {
  it('uses external ids when present', () => {
    expect(assignIdempotencyKeys([{ dataset: 'spot-fills', externalId: '123', payload: {} }])).toEqual(['ext:spot-fills:123']);
  });
  it('keeps two identical legitimate rows in one batch and is stable on re-import', () => {
    const row = { side: 'buy', sz: '0.1', px: '50000', ts: '1767600000000' };
    const batch = [{ dataset: 'file', payload: row }, { dataset: 'file', payload: { ...row } }];
    const keys = assignIdempotencyKeys(batch);
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[0]?.endsWith(':1')).toBe(true);
    expect(keys[1]?.endsWith(':2')).toBe(true);
    const again = assignIdempotencyKeys(batch);
    expect(again).toEqual(keys);
    const { fresh, duplicates } = dedupeByKey(new Set(keys), again.map((k) => ({ idempotencyKey: k })));
    expect(fresh).toHaveLength(0);
    expect(duplicates).toBe(2);
  });
  it('does not depend on payload key order', () => {
    const [a] = assignIdempotencyKeys([{ dataset: 'd', payload: { a: '1', b: '2' } }]);
    const [b] = assignIdempotencyKeys([{ dataset: 'd', payload: { b: '2', a: '1' } }]);
    expect(a).toBe(b);
  });
});

describe('classifyEvent', () => {
  it('BUY: fiat → BTC with fiat fee adds the fee to acquisition costs', () => {
    const c = classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'EUR', quantity: '1000.00' }, { role: 'IN', asset: 'BTC', quantity: '0.01' }, { role: 'FEE', asset: 'EUR', quantity: '1.00' }] }), ctx);
    expect(c.kind).toBe('VC_BUY');
    expect(c.reviewStatus).toBe('AUTO');
    expect(c.lines.map((l) => [l.taxKind, l.amount, l.currency])).toEqual([['VC_ACQUISITION_COST', '1000.00', 'EUR'], ['VC_ACQUISITION_COST', '1.00', 'EUR']]);
  });
  it('BUY with a fee paid in crypto needs review (advisor question 1)', () => {
    const c = classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'EUR', quantity: '100' }, { role: 'IN', asset: 'BTC', quantity: '0.001' }, { role: 'FEE', asset: 'BTC', quantity: '0.000001' }] }), ctx);
    expect(c.kind).toBe('VC_BUY');
    expect(c.reviewStatus).toBe('NEEDS_REVIEW');
    expect(c.lines.map((l) => l.taxKind)).toEqual(['VC_ACQUISITION_COST', 'NEEDS_REVIEW']);
  });
  it('SELL: gross proceeds are revenue, fiat fee is a disposal cost', () => {
    const c = classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.05' }, { role: 'IN', asset: 'EUR', quantity: '600.00' }, { role: 'FEE', asset: 'EUR', quantity: '0.60' }] }), ctx);
    expect(c.kind).toBe('VC_SELL');
    expect(c.lines.map((l) => l.taxKind)).toEqual(['VC_DISPOSAL_REVENUE', 'VC_DISPOSAL_COST']);
  });
  it('BTC → ETH is not taxable and its fee is not deductible', () => {
    const c = classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.01' }, { role: 'IN', asset: 'ETH', quantity: '0.3' }, { role: 'FEE', asset: 'ETH', quantity: '0.0001' }] }), ctx);
    expect(c.kind).toBe('VC_TO_VC');
    expect(c.lines).toEqual([]);
  });
  it('a stablecoin with unknown qualification goes to review', () => {
    const c = classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.01' }, { role: 'IN', asset: 'USDT', quantity: '900' }] }), ctx);
    expect(c.kind).toBe('NEEDS_REVIEW');
    expect(c.reasons[0]).toContain('USDT');
  });
  it('fiat → fiat is outside the crypto part', () => {
    expect(classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'EUR', quantity: '10' }, { role: 'IN', asset: 'PLN', quantity: '42' }] }), ctx).kind).toBe('FIAT_EXCHANGE');
  });
  it('transfers and fiat deposits are never revenue or cost', () => {
    const t = classifyEvent(ev({ type: 'TRANSFER_OUT', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.1' }, { role: 'FEE', asset: 'BTC', quantity: '0.0001' }] }), ctx);
    expect([t.kind, t.lines.length]).toEqual(['OWN_TRANSFER', 0]);
    expect(t.reasons.join(' ')).toContain('not deducted by default');
    const d = classifyEvent(ev({ type: 'FIAT_DEPOSIT', legs: [{ role: 'IN', asset: 'EUR', quantity: '1000' }] }), ctx);
    expect([d.kind, d.lines.length]).toEqual(['FIAT_MOVEMENT', 0]);
  });
  it('crypto payment needs the value received', () => {
    const legs = [{ role: 'OUT' as const, asset: 'BTC', quantity: '0.001' }];
    expect(classifyEvent(ev({ type: 'CRYPTO_PAYMENT', legs }), ctx).kind).toBe('NEEDS_REVIEW');
    const c = classifyEvent(ev({ type: 'CRYPTO_PAYMENT', legs, counterValue: { amount: '300.00', currency: 'PLN' } }), ctx);
    expect(c.lines).toEqual([expect.objectContaining({ taxKind: 'VC_DISPOSAL_REVENUE', amount: '300.00', currency: 'PLN' })]);
  });
  it.each(['EARN', 'AIRDROP', 'BONUS'] as const)('%s rewards go to review', (channel) => {
    expect(classifyEvent(ev({ type: 'REWARD', channel, legs: [{ role: 'IN', asset: 'BTC', quantity: '0.0001' }] }), ctx).kind).toBe('NEEDS_REVIEW');
  });
  it('rejects malformed legs', () => {
    expect(classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'EUR', quantity: '-1' }, { role: 'IN', asset: 'BTC', quantity: '1' }] }), ctx).ruleId).toBe('invalid-legs');
    expect(classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'IN', asset: 'BTC', quantity: '1' }] }), ctx).ruleId).toBe('trade-shape');
    expect(classifyEvent(ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'EUR', quantity: '1e3' }, { role: 'IN', asset: 'BTC', quantity: '1' }] }), ctx).ruleId).toBe('invalid-legs');
  });
  it('manual adjustment requires a reason and lines', () => {
    expect(classifyEvent(ev({ type: 'ADJUSTMENT', legs: [], adjustment: { reason: '', lines: [] } }), ctx).kind).toBe('NEEDS_REVIEW');
    const c = classifyEvent(ev({ type: 'ADJUSTMENT', legs: [], adjustment: { reason: 'OTC sale with invoice', lines: [{ taxKind: 'VC_DISPOSAL_REVENUE', amount: '500.00', currency: 'PLN' }] } }), ctx);
    expect([c.kind, c.reviewStatus]).toEqual(['MANUAL_ADJUSTMENT', 'MANUAL']);
  });
});

describe('applyOverride', () => {
  const stable = ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.01' }, { role: 'IN', asset: 'USDT', quantity: '900' }] });
  it('lets the user resolve a review item with a reason', () => {
    const c = applyOverride(stable, { eventId: stable.id, kind: 'VC_TO_VC', reason: 'USDT treated as virtual currency per advisor opinion' }, ctx);
    expect([c.kind, c.reviewStatus, c.lines.length]).toEqual(['VC_TO_VC', 'MANUAL', 0]);
  });
  it('requires a reason, explicit lines for taxable kinds and no lines for non-taxable kinds', () => {
    expect(() => applyOverride(stable, { eventId: stable.id, kind: 'VC_TO_VC', reason: ' ' }, ctx)).toThrow(/reason/);
    expect(() => applyOverride(stable, { eventId: stable.id, kind: 'VC_SELL', reason: 'x' }, ctx)).toThrow(/explicit tax lines/);
    expect(() => applyOverride(stable, { eventId: stable.id, kind: 'VC_TO_VC', reason: 'x', lines: [{ taxKind: 'VC_DISPOSAL_REVENUE', amount: '1', currency: 'PLN' }] }, ctx)).toThrow(/cannot carry/);
  });
  it('confirming a buy with a crypto fee keeps the cost and drops the unresolved fee', () => {
    const buy = ev({ type: 'TRADE', legs: [{ role: 'OUT', asset: 'EUR', quantity: '100' }, { role: 'IN', asset: 'BTC', quantity: '0.001' }, { role: 'FEE', asset: 'BTC', quantity: '0.000001' }] });
    const c = applyOverride(buy, { eventId: buy.id, kind: 'VC_BUY', reason: 'Crypto fee not deducted' }, ctx);
    expect(c.lines.map((l) => l.taxKind)).toEqual(['VC_ACQUISITION_COST']);
  });
});

// ---------------------------------------------------------------------------
// End to end: ledger → NBP rates → tax engine (reproduces docs/tax/reference-calculations.md)
// ---------------------------------------------------------------------------
const NBP: Record<string, AppliedFx> = {
  '2025-12-31': { currency: 'EUR', mid: '4.2267', table: '251/A/NBP/2025', effectiveDate: '2025-12-31' },
  '2026-01-02': { currency: 'EUR', mid: '4.2156', table: '001/A/NBP/2026', effectiveDate: '2026-01-02' },
  '2026-01-05': { currency: 'EUR', mid: '4.2110', table: '002/A/NBP/2026', effectiveDate: '2026-01-05' },
};
const fx = (currency: string, localDate: string): AppliedFx | undefined =>
  Object.values(NBP).filter((r) => r.currency === currency && r.effectiveDate < localDate).sort((a, b) => (a.effectiveDate < b.effectiveDate ? 1 : -1))[0];

function classifyAll(events: LedgerEvent[]): Map<string, Classification> {
  return new Map(events.map((e) => [e.id, classifyEvent(e, ctx)]));
}

describe('ledger → tax engine', () => {
  const events: LedgerEvent[] = [
    ev({ id: 'deposit', type: 'FIAT_DEPOSIT', occurredAt: '2026-01-03T09:00:00Z', legs: [{ role: 'IN', asset: 'EUR', quantity: '2000.00' }] }),
    ev({ id: 't1', type: 'TRADE', occurredAt: '2026-01-07T10:00:00Z', legs: [{ role: 'OUT', asset: 'EUR', quantity: '1000.00' }, { role: 'IN', asset: 'BTC', quantity: '0.1' }, { role: 'FEE', asset: 'EUR', quantity: '1.00' }] }),
    ev({ id: 't2', type: 'TRADE', occurredAt: '2026-01-05T12:00:00Z', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.05' }, { role: 'IN', asset: 'EUR', quantity: '600.00' }, { role: 'FEE', asset: 'EUR', quantity: '0.60' }] }),
    // 2026-01-01 23:30 UTC = 2026-01-02 00:30 in Warsaw → tax year 2026, rate from 2025-12-31
    ev({ id: 't3', type: 'TRADE', occurredAt: '2026-01-01T23:30:00Z', legs: [{ role: 'OUT', asset: 'EUR', quantity: '100.00' }, { role: 'IN', asset: 'BTC', quantity: '0.001' }] }),
    ev({ id: 'withdrawal', type: 'TRANSFER_OUT', occurredAt: '2026-01-08T10:00:00Z', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.05' }, { role: 'FEE', asset: 'BTC', quantity: '0.0001' }] }),
    ev({ id: 'swap', type: 'TRADE', occurredAt: '2026-01-09T10:00:00Z', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.01' }, { role: 'IN', asset: 'ETH', quantity: '0.3' }] }),
    ev({ id: 'last-year', type: 'TRADE', occurredAt: '2025-12-31T21:00:00Z', legs: [{ role: 'OUT', asset: 'PLN', quantity: '100.00' }, { role: 'IN', asset: 'BTC', quantity: '0.0001' }] }),
  ];

  it('reproduces T-1 + T-2 + EUR part of T-3 and ignores deposits, transfers and swaps', () => {
    const { entries, reviewEventIds } = toTaxEntries(2026, events, classifyAll(events), fx);
    expect(reviewEventIds).toEqual([]);
    const r = calculatePit38Crypto({ taxYear: 2026, entries });
    // costs: 4211.00 + 4.21 (T-1) + 0.60×4.2156 = 2.53 (T-2 fee) + 422.67 (T-3) = 4640.41
    expect(r.fields).toMatchObject({ revenue: '2529.36', costsYear: '4640.41', income: '0.00', excessCosts: '2111.05' });
    expect(r.entries.find((e) => e.id === 't3:cost')?.conversion?.table).toBe('251/A/NBP/2025');
    expect(r.blockers.map((b) => b.code)).toEqual(['RULE_SET_PROVISIONAL']);
  });

  it('assigns events to tax years by the Warsaw local date', () => {
    // 2025-12-31 21:00 UTC = 22:00 in Warsaw → still 2025
    const { entries } = toTaxEntries(2025, events, classifyAll(events), fx);
    expect(entries.map((e) => e.id)).toEqual(['last-year:cost']);
  });

  it('a review item keeps the report preliminary and lists the event', () => {
    const withReview = [...events, ev({ id: 'airdrop', type: 'REWARD', channel: 'AIRDROP', occurredAt: '2026-02-01T10:00:00Z', legs: [{ role: 'IN', asset: 'BTC', quantity: '0.0001' }] })];
    const { entries, reviewEventIds } = toTaxEntries(2026, withReview, classifyAll(withReview), fx);
    expect(reviewEventIds).toEqual(['airdrop']);
    const r = calculatePit38Crypto({ taxYear: 2025 + 1, entries });
    expect(r.blockers.find((b) => b.code === 'NEEDS_REVIEW')?.entryIds).toEqual(['airdrop:review']);
  });

  it('a missing NBP rate surfaces as MISSING_RATE', () => {
    const usd = [ev({ id: 'usd-buy', type: 'TRADE', occurredAt: '2026-03-10T10:00:00Z', legs: [{ role: 'OUT', asset: 'USD', quantity: '50.00' }, { role: 'IN', asset: 'BTC', quantity: '0.0005' }] })];
    const { entries } = toTaxEntries(2026, usd, classifyAll(usd), fx);
    const r = calculatePit38Crypto({ taxYear: 2026, entries });
    expect(r.blockers.map((b) => b.code)).toContain('MISSING_RATE');
  });
});

describe('classifyEvent: derivatives', () => {
  it('a DERIVATIVE-channel event is excluded automatically; other unknown events still need review', () => {
    const legs = [{ role: 'OUT' as const, asset: 'USDC', quantity: '1.5' }];
    expect(classifyEvent(ev({ type: 'UNKNOWN', channel: 'DERIVATIVE', legs }), ctx)).toMatchObject({ kind: 'DERIVATIVE', reviewStatus: 'AUTO', ruleId: 'derivative', lines: [] });
    expect(classifyEvent(ev({ type: 'UNKNOWN', legs }), ctx)).toMatchObject({ kind: 'NEEDS_REVIEW', ruleId: 'unknown' });
  });
});
