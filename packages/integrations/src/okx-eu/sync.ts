/**
 * OKX EU read-only sync. Downloads raw records into the private output folder.
 * Endpoint facts (history windows, rate limits) are from https://my.okx.com/docs-v5/en/, checked 2026-11-29.
 * Mapping to ledger events is a later step; here we only collect complete raw data.
 */
import { downloadBinary, type FetchLike, type Logger } from '../core/http.js';
import type { SyncSink } from '../core/output.js';
import { OkxEuClient } from './client.js';

export const OKX_ADAPTER_VERSION = '0.1.0';
/** Spot fills go back 3 months; the shortest three-month span, so coverage is never overstated. */
export const OKX_TRADE_HISTORY_DAYS = 89;
const PAGE = 100;

type Row = Record<string, unknown>;

export class NotReadOnlyKeyError extends Error {
  constructor(perm: string) {
    super(`The OKX API key has permissions "${perm}". Finoryt only accepts read-only keys: create a key with "Read" permission only.`);
    this.name = 'NotReadOnlyKeyError';
  }
}

/** Fails unless the key permission is exactly read_only (GET /api/v5/account/config → perm). */
export async function assertReadOnly(client: OkxEuClient): Promise<void> {
  const [config] = await client.get<{ perm?: string }>('/api/v5/account/config', {}, 300);
  const perm = (config?.perm ?? '').trim();
  const parts = perm.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length !== 1 || parts[0] !== 'read_only') throw new NotReadOnlyKeyError(perm || 'unknown');
}

/**
 * Cursor pagination by an id field (OKX `after` = "records earlier than this id").
 * Stops when a page is shorter than the limit or when records fall before `fromMs`.
 */
export async function paginateById(
  fetchPage: (after: string | undefined) => Promise<Row[]>,
  idField: string,
  tsField: string,
  fromMs: number,
  onPage: (rows: Row[]) => void,
): Promise<void> {
  let after: string | undefined;
  for (;;) {
    const rows = await fetchPage(after);
    const inRange = rows.filter((r) => Number(r[tsField]) >= fromMs);
    onPage(inRange);
    const last = rows[rows.length - 1];
    if (rows.length < PAGE || !last || inRange.length < rows.length) return;
    const next = String(last[idField] ?? '');
    if (!next || next === after) return;
    after = next;
  }
}

/**
 * Cursor pagination by timestamp where `after` is exclusive ("earlier than ts").
 * Uses minTs + 1 and de-duplicates by id so records sharing the boundary timestamp are not skipped.
 */
export async function paginateByTs(
  fetchPage: (after: string | undefined) => Promise<Row[]>,
  idField: string,
  tsField: string,
  fromMs: number,
  onPage: (rows: Row[]) => void,
): Promise<void> {
  const seen = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const rows = await fetchPage(after);
    const fresh = rows.filter((r) => {
      const id = String(r[idField] ?? JSON.stringify(r));
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const inRange = fresh.filter((r) => Number(r[tsField]) >= fromMs);
    onPage(inRange);
    if (rows.length < PAGE || fresh.length === 0 || inRange.length < fresh.length) return;
    const minTs = Math.min(...rows.map((r) => Number(r[tsField])));
    if (!Number.isFinite(minTs)) return;
    after = String(minTs + 1);
  }
}

export interface OkxSyncOptions {
  client: OkxEuClient;
  output: SyncSink;
  /** Earliest timestamp to keep (ms). OKX history starts 2021-02-01. */
  fromMs: number;
  logger: Logger;
}

export async function syncOkxEu({ client, output, fromMs, logger }: OkxSyncOptions): Promise<void> {
  await client.syncClock();
  await assertReadOnly(client);
  logger.info('OKX: API key is read-only ✓');

  const datasets: {
    name: string;
    endpoint: string;
    description: string;
    historyLimit: string;
    minIntervalMs: number;
    query: Record<string, string>;
    cursor: 'id' | 'ts';
    idField: string;
    tsField: string;
  }[] = [
    {
      name: 'spot-fills',
      endpoint: '/api/v5/trade/fills-history',
      description: 'Spot trade executions (fills) incl. fee and fee currency',
      historyLimit: 'last 3 months; older fills via okx-archive (bills-history-archive)',
      minIntervalMs: 250,
      query: { instType: 'SPOT' },
      cursor: 'id',
      idField: 'billId',
      tsField: 'ts',
    },
    {
      name: 'trading-bills',
      endpoint: '/api/v5/account/bills-archive',
      description: 'Trading account balance changes (trades, fees, transfers)',
      historyLimit: 'last 3 months; older via okx-archive',
      minIntervalMs: 450,
      query: {},
      cursor: 'id',
      idField: 'billId',
      tsField: 'ts',
    },
    {
      name: 'funding-bills',
      endpoint: '/api/v5/asset/bills-history',
      description: 'Funding account bills: deposits, withdrawals, convert, P2P/fiat orders, earn, airdrops, transfers',
      historyLimit: 'since 2021-02-01',
      minIntervalMs: 1100,
      query: { pagingType: '2' },
      cursor: 'id',
      idField: 'billId',
      tsField: 'ts',
    },
    {
      name: 'deposits',
      endpoint: '/api/v5/asset/deposit-history',
      description: 'Crypto deposits (on-chain and internal)',
      historyLimit: 'not stated in docs',
      minIntervalMs: 200,
      query: {},
      cursor: 'ts',
      idField: 'depId',
      tsField: 'ts',
    },
    {
      name: 'withdrawals',
      endpoint: '/api/v5/asset/withdrawal-history',
      description: 'Crypto withdrawals incl. network fee',
      historyLimit: 'not stated in docs',
      minIntervalMs: 200,
      query: {},
      cursor: 'ts',
      idField: 'wdId',
      tsField: 'ts',
    },
    {
      name: 'convert-history',
      endpoint: '/api/v5/asset/convert/history',
      description: 'Convert (swap) trades',
      historyLimit: 'not stated in docs',
      minIntervalMs: 200,
      query: {},
      cursor: 'ts',
      idField: 'tradeId',
      tsField: 'ts',
    },
  ];

  for (const ds of datasets) {
    output.declare(ds.name, { endpoint: ds.endpoint, description: ds.description, historyLimit: ds.historyLimit });
    logger.info(`OKX: ${ds.name}…`);
    const fetchPage = (after: string | undefined): Promise<Row[]> =>
      client.get<Row>(ds.endpoint, { ...ds.query, after, limit: String(PAGE) }, ds.minIntervalMs);
    const onPage = (rows: Row[]): void => output.append(ds.name, rows);
    try {
      if (ds.cursor === 'id') await paginateById(fetchPage, ds.idField, ds.tsField, fromMs, onPage);
      else await paginateByTs(fetchPage, ds.idField, ds.tsField, fromMs, onPage);
    } catch (error) {
      const message = `${ds.name}: ${(error as Error).message}`;
      output.warn(message);
      logger.warn(`OKX: ${message}`);
    }
  }

  output.warn('Spot fills and trading bills via API cover only the last 3 months. Request older quarters with the okx-archive command.');
}

// ---------------------------------------------------------------------------
// Quarterly archive of trading-account bills since 2021 (POST apply 12/day; file ready within ~2 h).
// ---------------------------------------------------------------------------

export type Quarter = 'Q1' | 'Q2' | 'Q3' | 'Q4';

export interface ArchiveResult {
  state: 'downloaded' | 'requested' | 'ongoing';
  file?: string;
}

export async function okxArchive(
  client: OkxEuClient,
  output: SyncSink,
  year: string,
  quarter: Quarter,
  logger: Logger,
  fetchImpl?: FetchLike,
): Promise<ArchiveResult> {
  await client.syncClock();
  await assertReadOnly(client);
  const path = '/api/v5/account/bills-history-archive';
  output.declare('bills-archive', {
    endpoint: path,
    description: 'Quarterly trading-account bills archive (compressed CSV)',
    historyLimit: 'since 2021-02-01, excluding the current quarter',
  });

  const [existing] = await client.get<{ fileHref?: string; state?: string }>(path, { year, quarter }, 250).catch(() => []);
  if (existing?.state === 'finished' && existing.fileHref) {
    const { bytes, contentType } = await downloadBinary(existing.fileHref, isOkxDownloadHost, fetchImpl);
    const extension = contentType?.includes('zip') ? 'zip' : contentType?.includes('gzip') ? 'gz' : 'bin';
    const file = output.writeFile('bills-archive', `${year}-${quarter}.${extension}`, bytes);
    logger.info(`OKX: archive ${year} ${quarter} downloaded`);
    return { state: 'downloaded', file };
  }
  if (existing?.state === 'ongoing') return { state: 'ongoing' };

  await client.post<{ result: string }>(path, { year, quarter }, 250);
  logger.info(`OKX: archive ${year} ${quarter} requested — run the same command again in ~2 hours to download it`);
  return { state: 'requested' };
}

/** OKX returns pre-signed links on its own/CDN domains; host list is deliberately narrow. */
export function isOkxDownloadHost(hostname: string): boolean {
  return hostname === 'okx.com' || hostname.endsWith('.okx.com') || hostname.endsWith('.okx-dns.com') || hostname.endsWith('.amazonaws.com') || hostname.endsWith('.aliyuncs.com');
}
