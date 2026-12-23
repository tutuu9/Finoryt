import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MexcClient, mexcSignQuery } from '../src/mexc/client.js';
import { deriveSymbols, paginateTrades, syncMexc } from '../src/mexc/sync.js';
import { MemorySink } from '../src/core/output.js';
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

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-22T00:00:00Z');

interface FakeAccount {
  balances?: string[];
  symbols?: { symbol: string; baseAsset: string; quoteAsset: string }[] | null;
  trades?: Record<string, { id: string; time: number }[]>;
  deposits?: (start: number, end: number) => { status?: number; body: unknown };
}

/** Runs a sync against a fake account and returns what was collected. */
async function run(account: FakeAccount, options: { fromMs?: number; knownAssets?: string[] } = {}) {
  const { fetch, calls } = fakeFetch((call) => {
    const query = call.url.searchParams;
    switch (call.url.pathname) {
      case '/api/v3/time': return { body: { serverTime: NOW } };
      case '/api/v3/account': return { body: { balances: (account.balances ?? []).map((asset) => ({ asset, free: '1', locked: '0' })) } };
      case '/api/v3/exchangeInfo': return account.symbols === null ? { status: 400, body: { code: 1, msg: 'synthetic failure' } } : { body: { symbols: account.symbols ?? [] } };
      case '/api/v3/capital/convert': return { body: { data: [], totalPageNum: 1 } };
      case '/api/v3/capital/deposit/hisrec': return account.deposits?.(Number(query.get('startTime')), Number(query.get('endTime'))) ?? { body: [] };
      case '/api/v3/myTrades': return { body: account.trades?.[query.get('symbol') ?? ''] ?? [] };
      default: return { body: [] };
    }
  });
  const output = new MemorySink();
  await syncMexc({
    client: new MexcClient({ credentials, fetch, sleep: noSleep, now: () => NOW }),
    output,
    fromMs: options.fromMs ?? NOW - 181 * DAY,
    ...(options.knownAssets && { knownAssets: options.knownAssets }),
    now: () => NOW,
    logger: silent,
  });
  const paths = (path: string) => calls.filter((c) => c.url.pathname === path).map((c) => c.url.searchParams);
  return { output, paths, symbols: paths('/api/v3/myTrades').map((q) => q.get('symbol')) };
}

const failures = (output: MemorySink) => output.warnings.filter((w) => [...output.datasets.keys()].some((name) => w.startsWith(`${name}:`)));
const pair = (baseAsset: string, quoteAsset: string) => ({ symbol: `${baseAsset}${quoteAsset}`, baseAsset, quoteAsset });

describe('syncMexc', () => {
  it('reads deposits in windows of at most 90 days, newest first', async () => {
    const { paths, output } = await run({});
    const windows = paths('/api/v3/capital/deposit/hisrec').map((q) => [Number(q.get('startTime')), Number(q.get('endTime'))] as const);
    expect(windows).toHaveLength(3); // 181 days / 89
    expect(windows[0]).toEqual([NOW - 89 * DAY, NOW - 1]);
    expect(windows.at(-1)![0]).toBe(NOW - 181 * DAY);
    for (const [start, end] of windows) expect(end - start).toBeLessThanOrEqual(90 * DAY);
    expect(failures(output)).toEqual([]);
    expect(output.warnings.some((w) => w.includes('last month'))).toBe(true);
  });

  it('queries every listed pair of an owned or previously seen asset, and keeps the symbols that had trades', async () => {
    const { symbols, output } = await run(
      {
        balances: ['BTC'],
        symbols: [pair('BTC', 'USDT'), pair('BTC', 'EUR'), pair('BTC', 'USDE'), pair('SOL', 'EUR'), pair('DOGE', 'USDT')],
        trades: { SOLEUR: [{ id: 't-1', time: NOW - DAY }] },
      },
      { knownAssets: ['SOL'] },
    );
    expect(symbols).toEqual(['BTCEUR', 'BTCUSDE', 'BTCUSDT', 'SOLEUR']);
    expect(output.datasets.get('symbols')?.records).toEqual([pair('SOL', 'EUR')]);
    expect(output.datasets.get('spot-trades')?.records).toHaveLength(1);
  });

  it('asks for trades of the last 30 days only', async () => {
    const { paths } = await run({ balances: ['BTC'], symbols: [pair('BTC', 'EUR')] });
    expect(Number(paths('/api/v3/myTrades')[0]!.get('startTime'))).toBe(NOW - 30 * DAY);
  });

  it('a refused older window is a limitation of the source; a refused newest window is a failure', async () => {
    const refused = { status: 400, body: { code: 1, msg: 'synthetic: range not allowed' } };
    const old = await run({ deposits: (start) => (start < NOW - 90 * DAY ? refused : { body: [{ txId: 'tx', coin: 'BTC', amount: '1' }] }) });
    expect(failures(old.output)).toEqual([]);
    expect(old.output.warnings).toContainEqual(expect.stringContaining('does not return deposits before 2026-09-24'));
    expect(old.output.datasets.get('deposits')?.records).toHaveLength(1);
    expect(old.paths('/api/v3/capital/deposit/hisrec')).toHaveLength(2); // stops at the first refusal

    const all = await run({ deposits: () => refused });
    expect(failures(all.output)).toHaveLength(3);
  });

  it('splits a window that hits the row limit and keeps every deposit once', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({ txId: `tx-${i}`, coin: 'BTC', amount: '1', insertTime: NOW - 80 * DAY + i * 60_000 * 60 }));
    const { output } = await run({
      deposits: (start, end) => ({ body: rows.filter((r) => r.insertTime >= start && r.insertTime <= end).slice(0, 1000) }),
    });
    expect(output.datasets.get('deposits')?.records).toHaveLength(1500);
    expect(failures(output)).toEqual([]);
  });

  it('reports a missing symbol list as a failure, because its trades cannot be mapped yet', async () => {
    const { output, symbols } = await run({ balances: ['BTC'], symbols: null });
    expect(symbols).toContain('BTCEUR'); // falls back to common quotes
    expect(failures(output)).toEqual([expect.stringMatching(/^symbols: HTTP 400/)]);
  });
});
