import { describe, expect, it } from 'vitest';
import en from '../messages/en.json' with { type: 'json' };
import pl from '../messages/pl.json' with { type: 'json' };
import type { Completeness } from '../lib/api.js';
import { countProblems, formatDayRange, problemHref, unknownAssetHref } from '../lib/completeness.js';

describe('completeness panel', () => {
  it('formats inclusive calendar days without shifting them to another time zone', () => {
    const range = { from: '2026-01-01', to: '2026-09-24' };
    expect(formatDayRange(range, 'en')).toMatch(/^January 1\s–\sSeptember 24, 2026$/);
    expect(formatDayRange(range, 'pl')).toMatch(/^1 stycznia\s?–\s?24 września 2026$/);
  });

  it('offers a sync when it helps and manual entry when the API no longer has the data', () => {
    expect(problemHref({ code: 'SYNC_OUTDATED', range: { from: '2026-12-01', to: '2026-12-31' } }, 2026)).toEqual({ action: 'sync', href: '/accounts?year=2026' });
    expect(problemHref({ code: 'TRADES_NOT_COVERED', ranges: [] }, 2026)).toEqual({ action: 'addOperation', href: '/operations/new?year=2026' });
    expect(unknownAssetHref('USDT', 2026)).toBe('/operations?year=2026&review=NEEDS_REVIEW&q=USDT');
  });

  it('counts the problems of every account and the unqualified assets', () => {
    const account = { accountId: 'a', label: 'A', source: 'OKX_EU', lastSyncAt: null, covered: [] };
    const view: Completeness = {
      sourcesComplete: false,
      sources: [{ ...account, problems: [{ code: 'NEVER_SYNCED' }] }, { ...account, accountId: 'b', problems: [] }],
      operationsToReview: 5,
      unknownAssets: [{ asset: 'USDT', operations: 3 }],
    };
    expect(countProblems(view)).toBe(2);
  });
});

describe('messages', () => {
  it('Polish and English have the same keys', () => {
    const keys = (value: object, prefix = ''): string[] =>
      Object.entries(value).flatMap(([key, child]: [string, unknown]) => (typeof child === 'object' && child !== null ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`]));
    expect(keys(pl).sort()).toEqual(keys(en).sort());
  });
});
