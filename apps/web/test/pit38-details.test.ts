import { describe, expect, it } from 'vitest';
import type { SnapshotEntry } from '../lib/api.js';
import { blockerOperationHrefs, entriesByField, formatDecimal, formatPercent, operationHref } from '../lib/pit38-details.js';

describe('PIT-38 field details', () => {
  it('uses only included lines for each field and keeps lines from the same operation', () => {
    const sale: SnapshotEntry = {
      id: 'synthetic-sale:revenue',
      taxKind: 'VC_DISPOSAL_REVENUE',
      field: 'revenue',
      included: true,
      pln: '850.00',
      conversion: { amount: '200', currency: 'USD', mid: '4.2500', table: '010/A/NBP/2025', effectiveDate: '2025-01-16' },
    };
    const fee: SnapshotEntry = {
      ...sale,
      id: 'synthetic-sale:fee-0',
      taxKind: 'VC_DISPOSAL_COST',
      field: 'costsYear',
      pln: '4.25',
    };
    const secondFee = { ...fee, id: 'synthetic-sale:fee-1', pln: '0.00' };
    const duplicate = { ...sale, included: false, pln: null };
    const transfer = { ...sale, id: 'synthetic-transfer:review', field: null, included: false, pln: null };

    expect(entriesByField([sale, fee, secondFee, duplicate, transfer])).toEqual({
      revenue: [sale],
      costsYear: [fee, secondFee],
    });
    expect(operationHref(sale.id)).toBe(operationHref(fee.id));
  });

  it('handles saved results without a line breakdown', () => {
    expect(entriesByField(undefined)).toEqual({ revenue: [], costsYear: [] });
  });

  it('deduplicates blocker links by operation and ignores entry IDs without an event prefix and suffix', () => {
    expect(blockerOperationHrefs([
      'synthetic:sale/1:fee-0',
      'synthetic:sale/1:revenue',
      'synthetic-review:review',
      'legacy-entry',
      ':missing',
      'missing:',
    ])).toEqual([
      '/operations/detail?id=synthetic%3Asale%2F1',
      '/operations/detail?id=synthetic-review',
    ]);
    expect(blockerOperationHrefs()).toEqual([]);
  });

  it('formats decimal strings and rates per locale without float conversion', () => {
    expect(formatPercent('0.19', 'en')).toBe('19%');
    expect(formatPercent('0.195', 'pl')).toBe('19,5 %');
    expect(formatPercent('1', 'en')).toBe('100%');
    expect(formatDecimal('12345.678901234567890123', 'en')).toBe('12,345.678901234567890123');
    expect(formatDecimal('4.2500', 'pl')).toBe('4,2500');
  });
});
