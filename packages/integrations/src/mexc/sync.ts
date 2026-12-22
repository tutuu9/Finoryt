/**
 * MEXC read-only sync. Limits (https://mexcdevelop.github.io/apidocs/spot_v3_en/, checked 2026-12-22):
 * - myTrades: last 1 month only, one symbol per request, at most 100 rows;
 * - deposit/withdraw history: "90 days at most" — the docs do not say whether that is the span of one query
 *   or how far back it reaches, so older windows are tried and a refusal is reported as a source limitation.
 * Older history requires the web Account Data Export.
 *
 * Warnings that start with "<dataset>:" mean that dataset is incomplete and must be fetched again.
 */
import { HttpError, type Logger } from '../core/http.js';
import type { SyncSink } from '../core/output.js';
import { DAY_MS, isoDate } from '../core/time.js';
import type { MexcClient } from './client.js';
import { mexcDepositId } from './map.js';

export const MEXC_ADAPTER_VERSION = '0.2.0';
/** What one sync can cover: a longer pause between syncs loses trades for good. */
export const MEXC_TRADE_HISTORY_DAYS = 30;
/** Deposits and withdrawals are always re-read this far back, because their status changes over time. */
export const MEXC_TRANSFER_WINDOW_DAYS = 89;
/** Start of the web Account Data Export; default start of a first sync. */
export const MEXC_HISTORY_START = Date.parse('2024-10-01T00:00:00Z');

const QUOTES = ['USDT', 'USDC', 'EUR', 'BTC', 'ETH'];
const TRANSFER_ROW_LIMIT = 1000;

type Row = Record<string, unknown>;

export interface MexcSyncOptions {
  client: MexcClient;
  output: SyncSink;
  fromMs: number;
  /** Query exactly these symbols instead of deriving them from assets. */
  symbols?: string[];
  /** Assets seen in earlier syncs: one that has been sold completely is no longer in the balances. */
  knownAssets?: readonly string[];
  now?: () => number;
  logger: Logger;
}

export async function syncMexc({ client, output, fromMs, symbols, knownAssets = [], now = Date.now, logger }: MexcSyncOptions): Promise<void> {
  await client.syncClock();
  output.warn('MEXC exposes no endpoint to verify API key permissions. Use a key with *_READ permissions only.');
  const toMs = now();

  output.declare('balances', { endpoint: '/api/v3/account', description: 'Current spot balances', historyLimit: 'snapshot' });
  const account = await client.get<{ balances?: { asset: string; free: string; locked: string }[] }>('/api/v3/account', {}, true, 600);
  const balances = account.balances ?? [];
  output.append('balances', balances);

  const assets = new Set([...knownAssets, ...balances.map((b) => b.asset)]);
  for (const [name, path, idOf] of [
    ['deposits', '/api/v3/capital/deposit/hisrec', mexcDepositId],
    ['withdrawals', '/api/v3/capital/withdraw/history', (r: Row) => (typeof r.id === 'string' ? r.id : undefined)],
  ] as const) {
    output.declare(name, { endpoint: path, description: `Crypto ${name}`, historyLimit: 'at most 90 days per the docs; it is not stated whether older records can be requested' });
    const rows = await fetchTransfers(client, output, { name, path, idOf, fromMs, toMs });
    output.append(name, rows);
    for (const r of rows) if (typeof r.coin === 'string') assets.add(r.coin.split('-')[0] ?? r.coin);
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

  // A trade only carries "BTCEUR"; exchangeInfo tells which part is the base and which the quote asset.
  output.declare('symbols', { endpoint: '/api/v3/exchangeInfo', description: 'Base and quote asset of every traded symbol', historyLimit: 'listed symbols only' });
  let listed: Map<string, ListedSymbol> | undefined;
  try {
    listed = await listedSymbols(client);
  } catch (error) {
    output.warn(`symbols: ${(error as Error).message}`);
  }

  // myTrades needs explicit symbols: use the ones given, or every listed pair of a known asset.
  const tradeSymbols = selectSymbols([...assets], listed, symbols);
  output.declare('spot-trades', {
    endpoint: '/api/v3/myTrades',
    description: `Spot trades for ${tradeSymbols.length} symbol(s)`,
    historyLimit: 'last 1 month only; older trades need the web Account Data Export (from 2024-10-01)',
  });
  const tradesFrom = Math.max(fromMs, toMs - MEXC_TRADE_HISTORY_DAYS * DAY_MS);
  for (const symbol of tradeSymbols) {
    let count = 0;
    try {
      await paginateTrades(client, symbol, tradesFrom, toMs, (rows) => {
        count += rows.length;
        output.append('spot-trades', rows);
      });
    } catch (error) {
      output.warn(`spot-trades: ${symbol}: ${(error as Error).message}`);
    }
    const info = listed?.get(symbol);
    if (count > 0 && info) output.append('symbols', [info]);
  }
  logger.info(`MEXC: checked ${tradeSymbols.length} symbol(s) for trades`);
  output.warn('MEXC API returns spot trades for the last month only. Sync at least once a month; use the web Account Data Export for older history.');
  output.warn('Trades are found only for assets in your balances, deposits, withdrawals or earlier syncs. An asset bought and fully sold between two syncs can be missing.');
  output.warn('MEXC API has no P2P, card/fiat purchase, Convert, Earn or Futures history. Add those operations manually.');
}

/**
 * Reads deposits or withdrawals from the newest window back. The newest window has the full documented length,
 * so when MEXC refuses an older one, everything the API can return has already been read.
 */
async function fetchTransfers(
  client: MexcClient,
  output: SyncSink,
  { name, path, idOf, fromMs, toMs }: { name: string; path: string; idOf: (row: Row) => string | undefined; fromMs: number; toMs: number },
): Promise<Row[]> {
  const rows = new Map<string, Row>();
  const read = async (start: number, end: number): Promise<void> => {
    const page = await client.get<Row[]>(path, { startTime: String(start), endTime: String(end - 1), limit: String(TRANSFER_ROW_LIMIT) });
    if (page.length >= TRANSFER_ROW_LIMIT && end - start > DAY_MS) {
      // The page may be cut off and there is no cursor: read the two halves instead.
      const middle = start + Math.floor((end - start) / 2);
      await read(start, middle);
      await read(middle, end);
      return;
    }
    if (page.length >= TRANSFER_ROW_LIMIT) output.warn(`${name}: ${isoDate(start)} hit the ${TRANSFER_ROW_LIMIT}-row limit; data may be incomplete`);
    for (const row of page) rows.set(idOf(row) ?? JSON.stringify(row), row);
  };

  const span = MEXC_TRANSFER_WINDOW_DAYS * DAY_MS;
  for (let end = toMs, newest = true; end > fromMs; end -= span) {
    const start = Math.max(fromMs, end - span);
    try {
      await read(start, end);
      newest = false;
    } catch (error) {
      if (!newest && isRefusal(error)) {
        output.warn(`MEXC does not return ${name} before ${isoDate(end)} via the API; use the web Account Data Export for older ones.`);
        break;
      }
      output.warn(`${name}: ${isoDate(start)}–${isoDate(end)}: ${(error as Error).message}`);
    }
  }
  return [...rows.values()];
}

/** The request itself was rejected (4xx); rate limits and server errors are worth another attempt instead. */
function isRefusal(error: unknown): boolean {
  return error instanceof HttpError && error.status !== undefined && error.status >= 400 && error.status < 500 && error.status !== 429;
}

export function deriveSymbols(assets: readonly string[]): string[] {
  const result = new Set<string>();
  for (const asset of assets) {
    for (const quote of QUOTES) if (asset !== quote) result.add(`${asset}${quote}`);
  }
  return [...result].sort();
}

export interface ListedSymbol {
  symbol: string;
  baseAsset?: string;
  quoteAsset?: string;
}

async function listedSymbols(client: MexcClient): Promise<Map<string, ListedSymbol>> {
  const info = await client.get<{ symbols?: ListedSymbol[] }>('/api/v3/exchangeInfo', {}, false, 1000);
  if (!Array.isArray(info?.symbols)) throw new Error('exchangeInfo has no symbol list');
  return new Map(info.symbols.map(({ symbol, baseAsset, quoteAsset }) => [symbol, { symbol, ...(baseAsset && { baseAsset }), ...(quoteAsset && { quoteAsset }) }]));
}

/** Without the listing only common quotes can be guessed; with it, every quote of a known asset is covered. */
function selectSymbols(assets: readonly string[], listed: ReadonlyMap<string, ListedSymbol> | undefined, explicit: string[] | undefined): string[] {
  const candidates = explicit && explicit.length > 0 ? explicit : deriveSymbols(assets);
  if (!listed) return candidates;
  const selected = new Set(candidates.filter((s) => listed.has(s)));
  if (candidates !== explicit) {
    const known = new Set(assets);
    for (const s of listed.values()) if (s.baseAsset !== undefined && known.has(s.baseAsset)) selected.add(s.symbol);
  }
  return [...selected].sort();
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
