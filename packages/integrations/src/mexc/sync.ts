/**
 * MEXC read-only sync. Limits (docs, 2026-11-29): myTrades only last 1 month and requires a symbol;
 * deposit/withdraw history max 90 days per query. Full history requires the web Account Data Export.
 */
import type { Logger } from '../core/http.js';
import type { SyncSink } from '../core/output.js';
import { DAY_MS, windows } from '../core/time.js';
import type { MexcClient } from './client.js';

export const MEXC_ADAPTER_VERSION = '0.1.0';
const QUOTES = ['USDT', 'USDC', 'EUR', 'BTC', 'ETH'];

type Row = Record<string, unknown>;

export interface MexcSyncOptions {
  client: MexcClient;
  output: SyncSink;
  fromMs: number;
  symbols?: string[];
  now?: () => number;
  logger: Logger;
}

export async function syncMexc({ client, output, fromMs, symbols, now = Date.now, logger }: MexcSyncOptions): Promise<void> {
  await client.syncClock();
  output.warn('MEXC exposes no endpoint to verify API key permissions. Use a key with *_READ permissions only.');
  const toMs = now();

  output.declare('balances', { endpoint: '/api/v3/account', description: 'Current spot balances', historyLimit: 'snapshot' });
  const account = await client.get<{ balances?: { asset: string; free: string; locked: string }[] }>('/api/v3/account', {}, true, 600);
  const balances = account.balances ?? [];
  output.append('balances', balances);

  const assets = new Set(balances.map((b) => b.asset));
  for (const [name, path, idField] of [
    ['deposits', '/api/v3/capital/deposit/hisrec', 'txId'],
    ['withdrawals', '/api/v3/capital/withdraw/history', 'id'],
  ] as const) {
    output.declare(name, { endpoint: path, description: `Crypto ${name}`, historyLimit: 'max 90 days per query; depth not stated' });
    const seen = new Set<string>();
    for (const w of windows(fromMs, toMs, 89)) {
      try {
        const rows = await client.get<Row[]>(path, { startTime: String(w.start), endTime: String(w.end - 1), limit: '1000' });
        const fresh = rows.filter((r) => {
          const id = String(r[idField] ?? JSON.stringify(r));
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        });
        output.append(name, fresh);
        for (const r of fresh) if (typeof r.coin === 'string') assets.add(r.coin.split('-')[0] ?? r.coin);
        if (rows.length >= 1000) output.warn(`${name}: window starting ${new Date(w.start).toISOString()} hit the 1000-row limit; data may be incomplete`);
      } catch (error) {
        output.warn(`${name} window ${new Date(w.start).toISOString()}: ${(error as Error).message}`);
      }
    }
  }

  output.declare('dust-convert', { endpoint: '/api/v3/capital/convert', description: 'Small-asset conversion to MX', historyLimit: 'not stated' });
  try {
    for (let page = 1; page <= 100; page++) {
      const body = await client.get<{ data?: Row[]; totalPage?: number; totalPageNum?: number }>('/api/v3/capital/convert', { page: String(page), limit: '1000' });
      output.append('dust-convert', body.data ?? []);
      const total = body.totalPage ?? body.totalPageNum ?? 1;
      if (page >= total || (body.data ?? []).length === 0) break;
    }
  } catch (error) {
    output.warn(`dust-convert: ${(error as Error).message}`);
  }

  // myTrades needs explicit symbols: use the ones given, or derive from known assets × common quotes.
  const candidates = symbols && symbols.length > 0 ? symbols : deriveSymbols([...assets]);
  const listed = await listedSymbols(client).catch(() => undefined);
  const tradeSymbols = listed ? candidates.filter((s) => listed.has(s)) : candidates;
  output.declare('spot-trades', {
    endpoint: '/api/v3/myTrades',
    description: `Spot trades for ${tradeSymbols.length} symbol(s)`,
    historyLimit: 'last 1 month only; older trades need the web Account Data Export (from 2024-10-01)',
  });
  const tradesFrom = Math.max(fromMs, toMs - 30 * DAY_MS);
  for (const symbol of tradeSymbols) {
    try {
      await paginateTrades(client, symbol, tradesFrom, toMs, (rows) => output.append('spot-trades', rows));
    } catch (error) {
      output.warn(`spot-trades ${symbol}: ${(error as Error).message}`);
    }
  }
  logger.info(`MEXC: checked ${tradeSymbols.length} symbol(s) for trades`);
  output.warn('MEXC API returns spot trades for the last month only. Use the web Account Data Export for older history.');
}

export function deriveSymbols(assets: readonly string[]): string[] {
  const result = new Set<string>();
  for (const asset of assets) {
    for (const quote of QUOTES) if (asset !== quote) result.add(`${asset}${quote}`);
  }
  return [...result].sort();
}

async function listedSymbols(client: MexcClient): Promise<Set<string>> {
  const info = await client.get<{ symbols?: { symbol: string }[] }>('/api/v3/exchangeInfo', {}, false, 1000);
  return new Set((info.symbols ?? []).map((s) => s.symbol));
}

/** Pages backwards in time: when a page is full, the next query ends just before its oldest trade. */
export async function paginateTrades(
  client: MexcClient,
  symbol: string,
  fromMs: number,
  toMs: number,
  onPage: (rows: Row[]) => void,
): Promise<void> {
  const seen = new Set<string>();
  let end = toMs;
  for (let guard = 0; guard < 1000; guard++) {
    const rows = await client.get<Row[]>('/api/v3/myTrades', { symbol, startTime: String(fromMs), endTime: String(end), limit: '100' }, true, 250);
    const fresh = rows.filter((r) => {
      const id = String(r.id ?? JSON.stringify(r));
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    onPage(fresh);
    if (rows.length < 100 || fresh.length === 0) return;
    const oldest = Math.min(...rows.map((r) => Number(r.time)));
    if (!Number.isFinite(oldest) || oldest <= fromMs) return;
    end = oldest; // inclusive bound → may repeat the boundary trade; de-duplicated by id
  }
}
