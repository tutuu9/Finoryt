import { describe, expect, it } from 'vitest';
import { OkxPublicPrices } from '../src/okx-eu/candles.js';
import { fakeFetch, noSleep } from './helpers.js';

const DAY = 86_400_000;
/** Shape of GET /api/v5/market/history-candles (checked 2026-12-24): newest first, `confirm` is the last field. */
const row = (time: number, close: string, confirm = '1') => [
  String(time),
  '1',
  '2',
  '0.5',
  close,
  '10',
  '10',
  '10',
  confirm,
];
const ok = (data: string[][]) => ({ body: JSON.stringify({ code: '0', msg: '', data }) });

describe('public daily closes of OKX EU', () => {
  it('reads every page without a signature, keeps decimal text and drops the unfinished day', async () => {
    const last = Date.parse('2026-12-24');
    const { fetch, calls } = fakeFetch((call) => {
      const after = Number.parseInt(call.url.searchParams.get('after')!, 10);
      const rows: string[][] = [];
      for (let t = after - DAY; rows.length < 300 && t >= last - 400 * DAY; t -= DAY)
        rows.push(row(t, t === last - DAY ? '0.000000123456789012' : '45372.10', t === last ? '0' : '1'));
      return ok(rows);
    });
    const closes = await new OkxPublicPrices({ fetch, sleep: noSleep }).dailyCloses(
      'BTC',
      'EUR',
      '2025-12-01',
      '2026-12-24',
    );
    expect(closes).toHaveLength(388);
    expect(closes![0]).toEqual({ date: '2025-12-01', close: '45372.10' });
    expect(closes!.at(-1)).toEqual({ date: '2026-12-23', close: '0.000000123456789012' });
    expect(calls).toHaveLength(2);
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      instId: 'BTC-EUR',
      bar: '1Dutc',
      limit: '300',
      after: String(last + DAY),
    });
    expect(calls[0]!.url.origin + calls[0]!.url.pathname).toBe('https://eea.okx.com/api/v5/market/history-candles');
    expect(calls[0]!.headers).toEqual({});
  });

  it('tells an unknown pair from an empty period', async () => {
    const unknown = fakeFetch(() => ({ body: '{"code":"51001","msg":"Instrument ID doesn\'t exist.","data":[]}' }));
    const prices = (fetch: typeof unknown.fetch) =>
      new OkxPublicPrices({ fetch, sleep: noSleep }).dailyCloses('NONE', 'EUR', '2026-01-01', '2026-01-02');
    expect(await prices(unknown.fetch)).toBeUndefined();
    expect(await prices(fakeFetch(() => ok([])).fetch)).toEqual([]);
  });

  it('fails on other errors and on an unexpected format', async () => {
    const prices = (body: string, status = 200) => {
      const { fetch, calls } = fakeFetch(() => ({ body, status }));
      return {
        calls,
        result: new OkxPublicPrices({ fetch, sleep: noSleep }).dailyCloses('BTC', 'EUR', '2026-01-01', '2026-01-02'),
      };
    };
    await expect(prices('{"code":"50000","msg":"Body error","data":[]}').result).rejects.toThrow(/50000/);
    await expect(
      prices(JSON.stringify({ code: '0', data: [row(Date.parse('2026-01-01'), '-5')] })).result,
    ).rejects.toThrow(/format/);
    const down = prices('unavailable', 503);
    await expect(down.result).rejects.toThrow(/Gave up after 3 attempts/);
    expect(down.calls).toHaveLength(3);
  });
});
