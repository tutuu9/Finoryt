/**
 * Executable version of docs/tax/reference-calculations.md.
 * NBP rates are real published values (api.nbp.pl, fetched 2026-11-29); all operations are synthetic.
 */
import { describe, expect, it } from 'vitest';
import { calculatePit38Crypto, type CalculationInput, type TaxEntry, type TaxKind } from '../src/poland/calculate.js';
import { PL_2025_V1, PL_2026_V1 } from '../src/poland/rulesets.js';

const NBP = {
  '2025-12-31': { mid: '4.2267', table: '251/A/NBP/2025' },
  '2026-01-02': { mid: '4.2156', table: '001/A/NBP/2026' },
  '2026-01-05': { mid: '4.2110', table: '002/A/NBP/2026' },
} as const;

function eur(id: string, taxKind: TaxKind, localDate: string, amount: string, rateDate: keyof typeof NBP): TaxEntry {
  return { id, taxKind, localDate, amount, currency: 'EUR', fx: { currency: 'EUR', effectiveDate: rateDate, ...NBP[rateDate] } };
}
function pln(id: string, taxKind: TaxKind, localDate: string, amount: string): TaxEntry {
  return { id, taxKind, localDate, amount, currency: 'PLN' };
}
const run = (input: Partial<CalculationInput> & Pick<CalculationInput, 'entries'>) =>
  calculatePit38Crypto({ taxYear: 2026, ruleSetId: 'PL-2026-v1', ...input });

// T-1: buy 0.1 BTC for 1,000.00 EUR + 1.00 EUR fee on 2026-01-07 (rate of 2026-01-05; 06.01 is a holiday)
const T1 = [
  eur('t1-buy', 'VC_ACQUISITION_COST', '2026-01-07', '1000.00', '2026-01-05'),
  eur('t1-fee', 'VC_ACQUISITION_COST', '2026-01-07', '1.00', '2026-01-05'),
];
// T-2: sell for 600.00 EUR, fee 0.60 EUR deducted, 2026-01-05 (rate of 2026-01-02); money stays on the exchange
const T2 = [
  eur('t2-sell', 'VC_DISPOSAL_REVENUE', '2026-01-05', '600.00', '2026-01-02'),
  eur('t2-fee', 'VC_DISPOSAL_COST', '2026-01-05', '0.60', '2026-01-02'),
];
// T-3: PLN buy 500.00 + 2.00 fee; EUR buy 100.00 on 2026-01-02 (rate of 2025-12-31 — previous tax year)
const T3 = [
  pln('t3-buy-pln', 'VC_ACQUISITION_COST', '2026-01-02', '500.00'),
  pln('t3-fee-pln', 'VC_ACQUISITION_COST', '2026-01-02', '2.00'),
  eur('t3-buy-eur', 'VC_ACQUISITION_COST', '2026-01-02', '100.00', '2025-12-31'),
];

describe('T-1 purchase without sale (S1, S3)', () => {
  const r = run({ entries: T1 });
  it('reports the cost even without revenue and carries it forward', () => {
    expect(r.fields).toMatchObject({ revenue: '0.00', costsYear: '4215.21', costsPrior: '0.00', income: '0.00', excessCosts: '4215.21', taxBase: '0', tax: '0.00', taxDue: '0' });
  });
  it('converts each amount separately (A1)', () => {
    expect(r.entries.map((e) => e.pln)).toEqual(['4211.00', '4.21']);
  });
});

describe('T-2 sale for fiat without withdrawal (R1, S2)', () => {
  const r = run({ entries: T2 });
  it('recognises revenue at trade time and the fee as a disposal cost', () => {
    expect(r.fields).toMatchObject({ revenue: '2529.36', costsYear: '2.53', income: '2526.83', taxBase: '2527', tax: '480.13', taxDue: '480' });
  });
  it('T-2b: net proceeds without a fee column give the same income', () => {
    const r2 = run({ entries: [eur('t2b', 'VC_DISPOSAL_REVENUE', '2026-01-05', '599.40', '2026-01-02')] });
    expect(r2.fields?.income).toBe(r.fields?.income);
  });
});

describe('T-3 PLN without conversion, rate from the previous tax year', () => {
  const r = run({ entries: T3 });
  it('uses the 2025-12-31 table for an event on 2026-01-02', () => {
    expect(r.entries.map((e) => e.pln)).toEqual(['500.00', '2.00', '422.67']);
    expect(r.entries[2]?.conversion?.table).toBe('251/A/NBP/2025');
    expect(r.fields?.costsYear).toBe('924.67');
  });
});

describe('Y-1 annual result with excess costs', () => {
  it('matches the documented totals', () => {
    const r = run({ entries: [...T1, ...T2, ...T3] });
    expect(r.fields).toMatchObject({ revenue: '2529.36', costsYear: '5142.41', costsPrior: '0.00', income: '0.00', excessCosts: '2613.05', taxBase: '0', taxDue: '0' });
  });
});

describe('Y-2 profit with carry-forward', () => {
  it('deducts prior-year costs', () => {
    const r = run({
      entries: [pln('rev', 'VC_DISPOSAL_REVENUE', '2026-06-01', '20000.00'), pln('cost', 'VC_ACQUISITION_COST', '2026-03-01', '8000.00')],
      carryForward: [{ id: 'cf', fromYear: 2025, amount: '1500.00', origin: 'MANUAL_FILED_RETURN', selected: true }],
    });
    expect(r.fields).toMatchObject({ income: '10500.00', excessCosts: '0.00', taxBase: '10500', tax: '1995.00', taxDue: '1995' });
    expect(r.carryForwardUsed).toEqual({ id: 'cf', origin: 'MANUAL_FILED_RETURN', amount: '1500.00' });
  });
});

describe('Y-3 rounding (< 50 gr down, ≥ 50 gr up)', () => {
  it.each([
    ['10500.49', '10500', '1995.00', '1995'],
    ['10500.50', '10501', '1995.19', '1995'],
    ['10503.00', '10503', '1995.57', '1996'],
  ])('income %s → base %s, tax %s, due %s', (income, base, tax, due) => {
    const r = run({ entries: [pln('rev', 'VC_DISPOSAL_REVENUE', '2026-05-05', income)] });
    expect(r.fields).toMatchObject({ income, taxBase: base, tax, taxDue: due });
  });
});

describe('C-1 crypto → crypto and own transfers', () => {
  it('produce no revenue and no cost (they never reach the engine as taxable entries)', () => {
    const r = run({ entries: [] });
    expect(r.fields).toMatchObject({ revenue: '0.00', costsYear: '0.00', taxDue: '0' });
  });
});

describe('C-2 payment with crypto', () => {
  it('counts the value of the service as revenue', () => {
    const r = run({ entries: [pln('pay', 'VC_DISPOSAL_REVENUE', '2026-08-10', '300.00')] });
    expect(r.fields?.revenue).toBe('300.00');
  });
});

describe('CF-1 manual carry-forward without double counting', () => {
  const candidates = [
    { id: 'finoryt-2025', fromYear: 2025, amount: '1200.00', origin: 'FINORYT_SNAPSHOT' as const, selected: false },
    { id: 'filed-2025', fromYear: 2025, amount: '1180.00', origin: 'MANUAL_FILED_RETURN' as const, selected: true },
  ];
  it('uses exactly the selected value and warns about the discrepancy', () => {
    const r = run({ entries: [], carryForward: candidates });
    expect(r.fields?.costsPrior).toBe('1180.00');
    expect(r.fields?.excessCosts).toBe('1180.00');
    expect(r.warnings.map((w) => w.code)).toEqual(['CARRY_FORWARD_DISCREPANCY']);
  });
  it('blocks when both or none are selected', () => {
    expect(run({ entries: [], carryForward: candidates.map((c) => ({ ...c, selected: true })) }).blockers.map((b) => b.code)).toContain('CARRY_FORWARD_MULTIPLE_SELECTED');
    const none = run({ entries: [], carryForward: candidates.map((c) => ({ ...c, selected: false })) });
    expect(none.blockers.map((b) => b.code)).toContain('CARRY_FORWARD_NOT_SELECTED');
    expect(none.fields?.costsPrior).toBe('0.00');
  });
  it('rejects a carry-forward from the wrong year', () => {
    const r = run({ entries: [], carryForward: [{ ...candidates[1]!, fromYear: 2024 }] });
    expect(r.blockers.map((b) => b.code)).toContain('CARRY_FORWARD_WRONG_YEAR');
  });
});

describe('RS-1 rule versions', () => {
  it('2025 and 2026 rule sets give identical amounts; 2026 is preliminary and hides field numbers', () => {
    const shift = (e: TaxEntry): TaxEntry => ({ ...e, localDate: e.localDate.replace('2026', '2025') });
    const entries = [pln('rev', 'VC_DISPOSAL_REVENUE', '2026-05-05', '20000.00'), pln('cost', 'VC_ACQUISITION_COST', '2026-05-01', '9500.00')];
    const r26 = run({ entries });
    const r25 = calculatePit38Crypto({ taxYear: 2025, entries: entries.map(shift) });
    expect(r25.ruleSetId).toBe(PL_2025_V1.id);
    expect(r25.fields).toEqual(r26.fields);
    expect(r25.status).toBe('FINAL');
    expect(r25.fieldNumbers?.revenue).toBe('36');
    expect(r26.status).toBe('PRELIMINARY');
    expect(r26.blockers.map((b) => b.code)).toEqual(['RULE_SET_PROVISIONAL']);
    expect(r26.fieldNumbers?.revenue).toBeNull();
    expect(r26.ruleSetId).toBe(PL_2026_V1.id);
  });
  it('refuses unsupported years', () => {
    const r = calculatePit38Crypto({ taxYear: 2027, entries: [] });
    expect(r.status).toBe('UNSUPPORTED');
    expect(r.fields).toBeNull();
  });
  it('rule sets are immutable', () => {
    expect(() => {
      (PL_2025_V1 as { rate: string }).rate = '0.5';
    }).toThrow();
    expect(() => {
      (PL_2025_V1.fieldNumbers as Record<string, string>).revenue = '99';
    }).toThrow();
  });
});
