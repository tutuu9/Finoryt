import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MexcClient, mexcSignQuery } from '../src/mexc/client.js';
import { deriveSymbols, paginateTrades, syncMexc } from '../src/mexc/sync.js';
import { SyncOutput } from '../src/core/output.js';
import { fakeFetch, noSleep, silent, type RecordedCall } from './helpers.js';

const credentials = { apiKey: 'mx-key', apiSecret: 'mx-secret' };

describe('mexcSignQuery', () => {
  it('appends a lowercase hex signature as the last parameter', () => {
    const qs = 'symbol=BTCUSDT&recvWindow=5000&timestamp=1644489390087';
    const expected = createHmac('sha256', 'mx-secret').update(qs).digest('hex');
    expect(mexcSignQuery('mx-secret', qs)).toBe(`${qs}&signature=${expected}`);
  });
});

describe('MexcClient', () => {
  it('sends the key header and signed query to api.mexc.com only', async () => {
    const { fetch, calls } = fakeFetch(() => ({ body: [] }));
    const client = new MexcClient({ credentials, fetch, sleep: noSleep, now: () => 1700000000000 });
    await client.get('/api/v3/myTrades', { symbol: 'BTCUSDT' });
    const call = calls[0] as RecordedCall;
    expect(call.url.hostname).toBe('api.mexc.com');
    expect(call.method).toBe('GET');
    expect(call.headers['X-MEXC-APIKEY']).toBe('mx-key');
    expect(call.url.search).toMatch(/^\?symbol=BTCUSDT&recvWindow=10000&timestamp=1700000000000&signature=[0-9a-f]{64}$/);
  });
});

describe('deriveSymbols', () => {
  it('pairs assets with common quotes and skips self-pairs', () => {
    expect(deriveSymbols(['BTC', 'USDT'])).toEqual(['BTCETH', 'BTCEUR', 'BTCUSDC', 'BTCUSDT', 'USDTBTC', 'USDTETH', 'USDTEUR', 'USDTUSDC']);
  });
});

describe('paginateTrades', () => {
  it('pages backwards when a page is full and de-duplicates the boundary trade', async () => {
    const trades = Array.from({ length: 150 }, (_, i) => ({ id: String(i + 1), time: 1000 + i * 10 }));
    const { fetch } = fakeFetch((call) => {
      const end = Number(call.url.searchParams.get('endTime'));
      const page = trades.filter((t) => t.time <= end).sort((a, b) => b.time - a.time).slice(0, 100);
      return { body: page };
    });
    const client = new MexcClient({ credentials, fetch, sleep: noSleep });
    const rows: unknown[] = [];
    await paginateTrades(client, 'BTCUSDT', 0, 10_000, (r) => rows.push(...r));
    expect(rows).toHaveLength(150);
  });
});

describe('syncMexc', () => {
  it('queries deposits in ≤90-day windows and only listed symbols', async () => {
    const now = Date.parse('2025-07-01T00:00:00Z');
    const { fetch, calls } = fakeFetch((call) => {
      switch (call.url.pathname) {
        case '/api/v3/time': return { body: { serverTime: now } };
        case '/api/v3/account': return { body: { balances: [{ asset: 'BTC', free: '0.1', locked: '0' }] } };
        case '/api/v3/exchangeInfo': return { body: { symbols: [{ symbol: 'BTCUSDT' }, { symbol: 'BTCEUR' }] } };
        case '/api/v3/capital/convert': return { body: { data: [], totalPage: 1 } };
        default: return { body: [] };
      }
    });
    const dir = mkdtempSync(join(tmpdir(), 'finoryt-'));
    const output = new SyncOutput(dir, 'mexc', 'test');
    await syncMexc({ client: new MexcClient({ credentials, fetch, sleep: noSleep, now: () => now }), output, fromMs: Date.parse('2025-01-01T00:00:00Z'), now: () => now, logger: silent });
    output.finish();

    const depositCalls = calls.filter((c) => c.url.pathname === '/api/v3/capital/deposit/hisrec');
    expect(depositCalls).toHaveLength(3); // 181 days / 89
    for (const c of depositCalls) {
      const span = Number(c.url.searchParams.get('endTime')) - Number(c.url.searchParams.get('startTime'));
      expect(span).toBeLessThanOrEqual(90 * 86_400_000);
    }
    const tradeSymbols = calls.filter((c) => c.url.pathname === '/api/v3/myTrades').map((c) => c.url.searchParams.get('symbol'));
    expect(tradeSymbols.sort()).toEqual(['BTCEUR', 'BTCUSDT']);
    const manifest = JSON.parse(readFileSync(join(dir, 'mexc', 'manifest.json'), 'utf8')) as { warnings: string[] };
    expect(manifest.warnings.some((w) => w.includes('last month'))).toBe(true);
  });
});
