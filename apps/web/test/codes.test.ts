import { describe, expect, it } from 'vitest';
import { EventType, ReviewStatus, SourceKind, SyncStatus } from '../../../packages/database/src/generated/enums.js';
import { formatLegs } from '../lib/codes.js';
import en from '../messages/en.json' with { type: 'json' };
import pl from '../messages/pl.json' with { type: 'json' };

describe.each([
  ['en', en.codes],
  ['pl', pl.codes],
])('texts for API codes (%s)', (_, codes) => {
  it.each([
    ['source', SourceKind, codes.source],
    ['type', EventType, codes.type],
    ['status', ReviewStatus, codes.status],
    ['run', SyncStatus, codes.run],
  ])('has a text for every %s in the database', (_group, values, texts) => {
    expect(Object.keys(texts)).toEqual(expect.arrayContaining(Object.values(values)));
  });
});

describe('formatLegs', () => {
  it('shows what came in, what went out and the fee', () => {
    const legs = [
      { role: 'OUT', quantity: '1250.5', asset: 'PLN' },
      { role: 'IN', quantity: '0.00512345', asset: 'BTC' },
      { role: 'FEE', quantity: '1.2', asset: 'PLN' },
    ];
    expect(formatLegs(legs, 'pl', 'prowizja').replace(/\s/g, ' ')).toBe(
      '−1 250,50 zł · +0,00512345 BTC · prowizja 1,20 zł',
    );
  });
});
