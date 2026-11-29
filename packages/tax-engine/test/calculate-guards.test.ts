import { describe, expect, it } from 'vitest';
import { calculatePit38Crypto, type TaxEntry } from '../src/poland/calculate.js';
import { parseDecimal } from '../src/decimal.js';
import { warsawLocalDate } from '../src/poland/warsaw-date.js';

const base = { taxYear: 2025 } as const;
const eurEntry = (fx: TaxEntry['fx'], localDate = '2025-06-10'): TaxEntry => ({
  id: 'e', taxKind: 'VC_ACQUISITION_COST', localDate, amount: '100.00', currency: 'EUR', ...(fx && { fx }),
});

describe('FX validation (art. 11a)', () => {
  it('missing rate excludes the entry and makes the result preliminary', () => {
    const r = calculatePit38Crypto({ ...base, entries: [eurEntry(undefined)] });
    expect(r.status).toBe('PRELIMINARY');
    expect(r.blockers.map((b) => b.code)).toEqual(['MISSING_RATE']);
    expect(r.fields?.costsYear).toBe('0.00');
  });
  it.each([
    ['same-day rate', { currency: 'EUR', mid: '4.25', table: 'x', effectiveDate: '2025-06-10' }],
    ['rate after the event', { currency: 'EUR', mid: '4.25', table: 'x', effectiveDate: '2025-06-11' }],
    ['stale rate', { currency: 'EUR', mid: '4.25', table: 'x', effectiveDate: '2025-05-01' }],
    ['wrong currency', { currency: 'USD', mid: '4.25', table: 'x', effectiveDate: '2025-06-09' }],
    ['zero rate', { currency: 'EUR', mid: '0', table: 'x', effectiveDate: '2025-06-09' }],
    ['float-like rate', { currency: 'EUR', mid: '4.25e0', table: 'x', effectiveDate: '2025-06-09' }],
  ])('rejects %s', (_label, fx) => {
    const r = calculatePit38Crypto({ ...base, entries: [eurEntry(fx)] });
    expect(r.blockers.map((b) => b.code)).toEqual(['INVALID_RATE']);
    expect(r.entries[0]?.included).toBe(false);
  });
  it('accepts the previous business day', () => {
    const r = calculatePit38Crypto({ ...base, entries: [eurEntry({ currency: 'EUR', mid: '4.2500', table: 'x', effectiveDate: '2025-06-09' })] });
    expect(r.status).toBe('FINAL');
    expect(r.fields?.costsYear).toBe('425.00');
  });
});

describe('entry guards', () => {
  it('NEEDS_REVIEW entries are never counted', () => {
    const r = calculatePit38Crypto({ ...base, entries: [{ id: 'x', taxKind: 'NEEDS_REVIEW', localDate: '2025-02-02', amount: '999.00', currency: 'PLN' }] });
    expect(r.fields?.costsYear).toBe('0.00');
    expect(r.blockers.map((b) => b.code)).toEqual(['NEEDS_REVIEW']);
  });
  it('entries outside the tax year are excluded', () => {
    const r = calculatePit38Crypto({ ...base, entries: [{ id: 'x', taxKind: 'VC_ACQUISITION_COST', localDate: '2024-12-31', amount: '10.00', currency: 'PLN' }] });
    expect(r.blockers.map((b) => b.code)).toEqual(['ENTRY_OUTSIDE_TAX_YEAR']);
  });
  it('duplicate ids are counted once', () => {
    const e: TaxEntry = { id: 'x', taxKind: 'VC_ACQUISITION_COST', localDate: '2025-02-02', amount: '10.00', currency: 'PLN' };
    const r = calculatePit38Crypto({ ...base, entries: [e, e] });
    expect(r.fields?.costsYear).toBe('10.00');
    expect(r.blockers.map((b) => b.code)).toEqual(['DUPLICATE_ENTRY_ID']);
  });
  it.each(['-1.00', '1,00', '1e3', ''])('rejects amount %j', (amount) => {
    const r = calculatePit38Crypto({ ...base, entries: [{ id: 'x', taxKind: 'VC_ACQUISITION_COST', localDate: '2025-02-02', amount, currency: 'PLN' }] });
    expect(r.blockers.map((b) => b.code)).toEqual(['INVALID_AMOUNT']);
  });
  it('caps the foreign tax credit at the computed tax', () => {
    const r = calculatePit38Crypto({ ...base, entries: [{ id: 'r', taxKind: 'VC_DISPOSAL_REVENUE', localDate: '2025-02-02', amount: '100.00', currency: 'PLN' }], foreignTaxCredit: '50.00' });
    expect(r.fields).toMatchObject({ tax: '19.00', foreignTax: '19.00', taxDue: '0' });
    expect(r.warnings.map((w) => w.code)).toEqual(['FOREIGN_TAX_CAPPED']);
  });
});

describe('determinism', () => {
  const entries: TaxEntry[] = [
    { id: 'b', taxKind: 'VC_ACQUISITION_COST', localDate: '2025-02-02', amount: '10.00', currency: 'PLN' },
    { id: 'a', taxKind: 'VC_DISPOSAL_REVENUE', localDate: '2025-03-03', amount: '30.00', currency: 'PLN' },
  ];
  it('input order does not change the result or the input hash', () => {
    const r1 = calculatePit38Crypto({ ...base, entries });
    const r2 = calculatePit38Crypto({ ...base, entries: [...entries].reverse() });
    expect(r1.fields).toEqual(r2.fields);
    expect(r1.inputHash).toBe(r2.inputHash);
  });
  it('a changed amount changes the hash', () => {
    const r1 = calculatePit38Crypto({ ...base, entries });
    const r2 = calculatePit38Crypto({ ...base, entries: [{ ...entries[0]!, amount: '10.01' }, entries[1]!] });
    expect(r1.inputHash).not.toBe(r2.inputHash);
  });
  it('explanations link amounts to entries', () => {
    const r = calculatePit38Crypto({ ...base, entries });
    expect(r.explanations?.revenue.entryIds).toEqual(['a']);
    expect(r.explanations?.costsYear.entryIds).toEqual(['b']);
    expect(r.explanations?.income.formula).toContain('poz. 36');
  });
});

describe('decimal precision', () => {
  it('keeps 18-digit crypto quantities exact', () => {
    expect(parseDecimal('0.000000000000000001', 'q').plus(parseDecimal('0.1', 'q')).toString()).toBe('0.100000000000000001');
  });
  it('sums many small PLN amounts exactly', () => {
    const entries: TaxEntry[] = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), taxKind: 'VC_ACQUISITION_COST', localDate: '2025-02-02', amount: '0.10', currency: 'PLN' }));
    expect(calculatePit38Crypto({ ...base, entries }).fields?.costsYear).toBe('100.00');
  });
});

describe('warsawLocalDate', () => {
  it.each([
    ['2026-01-01T23:30:00Z', '2026-01-02'], // CET +1
    ['2026-07-01T22:30:00Z', '2026-07-02'], // CEST +2
    ['2026-07-01T21:59:59Z', '2026-07-01'],
    ['2026-03-29T00:59:59Z', '2026-03-29'], // DST switch day
  ])('%s → %s', (instant, date) => expect(warsawLocalDate(instant)).toBe(date));
});
