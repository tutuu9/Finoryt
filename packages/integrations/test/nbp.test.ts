import { describe, expect, it } from 'vitest';
import { addDays, MemoryRateCache, NbpRateService, parseNbpRates, selectRateBefore, type NbpRate } from '../src/nbp/rates.js';
import { fakeFetch, noSleep } from './helpers.js';

// Real NBP EUR table A values (api.nbp.pl, fetched 2026-11-29). No tables on 2026-01-01 and 2026-01-06 (holidays).
const EUR: NbpRate[] = [
  { currency: 'EUR', table: '249/A/NBP/2025', effectiveDate: '2025-12-29', mid: '4.2274' },
  { currency: 'EUR', table: '250/A/NBP/2025', effectiveDate: '2025-12-30', mid: '4.2293' },
  { currency: 'EUR', table: '251/A/NBP/2025', effectiveDate: '2025-12-31', mid: '4.2267' },
  { currency: 'EUR', table: '001/A/NBP/2026', effectiveDate: '2026-01-02', mid: '4.2156' },
  { currency: 'EUR', table: '002/A/NBP/2026', effectiveDate: '2026-01-05', mid: '4.2110' },
  { currency: 'EUR', table: '003/A/NBP/2026', effectiveDate: '2026-01-07', mid: '4.2105' },
  { currency: 'EUR', table: '004/A/NBP/2026', effectiveDate: '2026-01-08', mid: '4.2119' },
];

function nbpBody(rates: NbpRate[]): string {
  // mid written as JSON numbers, exactly like the real API
  return `{"table":"A","currency":"euro","code":"EUR","rates":[${rates.map((r) => `{"no":"${r.table}","effectiveDate":"${r.effectiveDate}","mid":${r.mid}}`).join(',')}]}`;
}

function fakeNbp() {
  return fakeFetch((call) => {
    const parts = call.url.pathname.split('/').filter(Boolean); // api exchangerates rates a eur from to
    const [from, to] = [parts[5] as string, parts[6] as string];
    const inRange = EUR.filter((r) => r.effectiveDate >= from && r.effectiveDate <= to);
    return inRange.length === 0 ? { status: 404, body: '404 NotFound - Not Found - Brak danych' } : { body: nbpBody(inRange) };
  });
}

describe('selectRateBefore (art. 11a)', () => {
  it.each([
    ['2026-01-02', '251/A/NBP/2025'], // previous day is a holiday → previous tax year
    ['2026-01-05', '001/A/NBP/2026'], // weekend skipped
    ['2026-01-07', '002/A/NBP/2026'], // 06.01 holiday skipped
    ['2026-01-08', '003/A/NBP/2026'],
  ])('event %s → %s', (date, table) => expect(selectRateBefore(EUR, date)?.table).toBe(table));
  it('never uses the same-day table', () => expect(selectRateBefore(EUR, '2025-12-29')).toBeUndefined());
});

describe('parseNbpRates', () => {
  it('keeps the published decimal text instead of a float', () => {
    const [rate] = parseNbpRates('{"code":"EUR","rates":[{"no":"x","effectiveDate":"2026-01-05","mid":4.21100000000000000001}]}', 'EUR');
    expect(rate?.mid).toBe('4.21100000000000000001');
  });
  it('rejects a response for another currency', () => {
    expect(() => parseNbpRates('{"code":"USD","rates":[]}', 'EUR')).toThrow(/expected EUR/);
  });
});

describe('NbpRateService', () => {
  it('finds the rate for an event and caches the range', async () => {
    const { fetch, calls } = fakeNbp();
    const service = new NbpRateService({ fetch, sleep: noSleep, today: () => '2026-11-29' });
    const first = await service.rateForEvent('EUR', '2026-01-07');
    expect(first).toEqual({ status: 'found', rate: EUR[4] });
    expect(calls[0]?.url.pathname).toBe('/api/exchangerates/rates/a/eur/2025-12-24/2026-01-06/');
    await service.rateForEvent('EUR', '2026-01-07');
    expect(calls).toHaveLength(1);
  });

  it('reports missing when NBP has no table (404) — never guesses', async () => {
    const { fetch } = fakeNbp();
    const service = new NbpRateService({ fetch, sleep: noSleep, today: () => '2026-11-29' });
    const result = await service.rateForEvent('EUR', '2025-06-01');
    expect(result.status).toBe('missing');
  });

  it('prefetches a year in ≤ 93-day chunks starting before 1 January', async () => {
    const { fetch, calls } = fakeNbp();
    const cache = new MemoryRateCache();
    const service = new NbpRateService({ fetch, sleep: noSleep, cache, today: () => '2026-11-29' });
    await service.prefetchYear('EUR', 2026);
    const ranges = calls.map((c) => c.url.pathname.split('/').filter(Boolean).slice(5, 7));
    expect(ranges[0]?.[0]).toBe('2025-12-18');
    expect(ranges.at(-1)?.[1]).toBe('2026-11-29');
    for (const [from, to] of ranges) {
      expect((Date.parse(to as string) - Date.parse(from as string)) / 86_400_000 + 1).toBeLessThanOrEqual(93);
    }
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]?.[0]).toBe(addDays(ranges[i - 1]?.[1] as string, 1));
    // afterwards lookups are served from cache
    const before = calls.length;
    expect((await service.rateForEvent('EUR', '2026-01-02')).status).toBe('found');
    expect(calls.length).toBe(before);
  });

  it('only calls api.nbp.pl over HTTPS and validates the currency code', async () => {
    const { fetch, calls } = fakeNbp();
    const service = new NbpRateService({ fetch, sleep: noSleep, today: () => '2026-11-29' });
    await service.rateForEvent('eur', '2026-01-05');
    expect(calls[0]?.url.origin).toBe('https://api.nbp.pl');
    await expect(service.fetchRange('EU/R', '2026-01-01', '2026-01-02')).rejects.toThrow(/Invalid currency/);
    await expect(service.fetchRange('EUR', '2026-01-01', '2026-06-01')).rejects.toThrow(/1–93 days/);
  });
});
