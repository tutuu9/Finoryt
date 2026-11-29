/**
 * Bybit EU Tax API sync: request reports in 60-day windows, poll, download ORC part files.
 * ORC is not parsed here (no mature JS reader); see scripts/orc-to-jsonl.py.
 */
import { basename } from 'node:path';
import { downloadBinary, type FetchLike, type Logger, type Sleep } from '../core/http.js';
import { SyncOutput } from '../core/output.js';
import { DAY_MS, isoDate, startOfUtcDay, windows } from '../core/time.js';
import { BYBIT_EU_TAX_PATHS, type BybitEuClient } from './client.js';

export const BYBIT_ADAPTER_VERSION = '0.1.0';

/** Report types from https://bybit-exchange.github.io/eu-docs/tax/enum (checked 2026-11-29). */
export const BYBIT_REPORTS = {
  'TRADE/1': 'Spot trade history',
  'DEPOSIT&WITHDRAWAL/1': 'Crypto deposit',
  'DEPOSIT&WITHDRAWAL/2': 'P2P',
  'DEPOSIT&WITHDRAWAL/3': 'Fiat deposit and withdraw',
  'DEPOSIT&WITHDRAWAL/4': 'Express order (card) deposit',
  'DEPOSIT&WITHDRAWAL/5': 'Third-party deposit',
  'DEPOSIT&WITHDRAWAL/6': 'Crypto withdraw',
  'DEPOSIT&WITHDRAWAL/7': 'NFT deposit and withdrawal',
  'EARN/1': 'Bybit Savings yield',
  'EARN/2': 'Liquidity mining liquidity',
  'EARN/3': 'Liquidity mining yield',
  'EARN/4': 'Liquidity mining swap',
  'EARN/5': 'Dual asset swap',
  'EARN/6': 'DeFi mining yield',
  'EARN/7': 'Launchpool yield',
  'EARN/8': 'Sharkfin yield',
  'BONUS/1': 'Coupon',
  'BONUS/2': 'Bonus',
  'AIRDROP/1': 'Airdrop',
} as const;
export type BybitReportKey = keyof typeof BYBIT_REPORTS;

export const DEFAULT_BYBIT_REPORTS: BybitReportKey[] = [
  'TRADE/1',
  'DEPOSIT&WITHDRAWAL/1',
  'DEPOSIT&WITHDRAWAL/2',
  'DEPOSIT&WITHDRAWAL/3',
  'DEPOSIT&WITHDRAWAL/4',
  'DEPOSIT&WITHDRAWAL/5',
  'DEPOSIT&WITHDRAWAL/6',
];

const MAX_WINDOW_DAYS = 60;

export interface FileList {
  Files: string[];
  Basepath: string;
}

export function parseFileList(raw: string): FileList {
  const parsed = JSON.parse(raw) as Partial<FileList>;
  if (!Array.isArray(parsed.Files) || typeof parsed.Basepath !== 'string') throw new Error('Unexpected file list format');
  const base = new URL(parsed.Basepath);
  if (base.protocol !== 'https:' || !isBybitDownloadHost(base.hostname)) throw new Error(`Unexpected download host ${base.hostname}`);
  return { Files: parsed.Files, Basepath: parsed.Basepath };
}

export function isBybitDownloadHost(hostname: string): boolean {
  return hostname.endsWith('.amazonaws.com');
}

export interface BybitSyncOptions {
  client: BybitEuClient;
  output: SyncOutput;
  /** Optional earliest date (ms); defaults to the account registration date. */
  fromMs?: number;
  reports?: BybitReportKey[];
  maxWaitMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: Sleep;
  fetch?: FetchLike;
  logger: Logger;
}

export async function syncBybitEu(options: BybitSyncOptions): Promise<void> {
  const { client, output, logger } = options;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const reports = options.reports ?? DEFAULT_BYBIT_REPORTS;
  const maxWaitMs = options.maxWaitMs ?? 15 * 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 5000;

  output.warn('Bybit EU exposes no endpoint to verify API key permissions. Create the key with read-only permissions only.');

  const { registerTime } = await client.call<{ registerTime: string }>(BYBIT_EU_TAX_PATHS.registerTime, {});
  const registeredMs = Number(registerTime) * 1000;
  const fromMs = startOfUtcDay(Math.max(options.fromMs ?? 0, Number.isFinite(registeredMs) ? registeredMs : 0));
  const toMs = startOfUtcDay(now()) + DAY_MS; // endTime is exclusive and day-precise
  logger.info(`Bybit EU: registered ${isoDate(registeredMs)}, syncing ${isoDate(fromMs)} → ${isoDate(toMs - DAY_MS)}`);

  for (const key of reports) {
    const [type, number] = key.split('/') as [string, string];
    const dataset = key.replace('&', 'AND').replace('/', '-').toLowerCase();
    output.declare(dataset, {
      endpoint: `${BYBIT_EU_TAX_PATHS.create} type=${type} number=${number}`,
      description: BYBIT_REPORTS[key],
      historyLimit: 'max 60 days per request; history depth not stated',
    });

    for (const window of windows(fromMs, toMs, MAX_WINDOW_DAYS)) {
      const label = `${isoDate(window.start)}_${isoDate(window.end)}`;
      try {
        const { queryId } = await client.call<{ queryId: string }>(BYBIT_EU_TAX_PATHS.create, {
          type,
          number,
          startTime: String(Math.floor(window.start / 1000)),
          endTime: String(Math.floor(window.end / 1000)),
        });

        const deadline = now() + maxWaitMs;
        let status = '0';
        while (status === '0' || status === '1') {
          if (now() > deadline) throw new Error(`report still processing after ${Math.round(maxWaitMs / 60000)} min`);
          await sleep(pollIntervalMs);
          ({ status } = await client.call<{ status: string }>(BYBIT_EU_TAX_PATHS.status, { queryId }));
        }
        if (status !== '2') throw new Error(`report status ${status === '-1' ? 'failed' : status === '3' ? 'expired' : status}`);

        const { url } = await client.call<{ url: string }>(BYBIT_EU_TAX_PATHS.url, { queryId });
        const list = parseFileList(url);
        let saved = 0;
        for (const file of list.Files) {
          if (basename(file) === '_SUCCESS') continue;
          const { bytes } = await downloadBinary(`${list.Basepath}${file}`, isBybitDownloadHost, options.fetch);
          output.writeFile(dataset, `${label}/${basename(file)}`, bytes);
          saved++;
        }
        logger.info(`Bybit EU: ${key} ${label}: ${saved} file(s)`);
      } catch (error) {
        const message = `${key} ${label}: ${(error as Error).message}`;
        output.warn(message);
        logger.warn(`Bybit EU: ${message}`);
      }
    }
  }
  output.warn('Bybit EU Tax API has no convert/swap or card-spending report; those need a file export or manual entry.');
  output.warn('Downloaded files are ORC. Convert with scripts/orc-to-jsonl.py, then run "finoryt-sync summarize".');
}
