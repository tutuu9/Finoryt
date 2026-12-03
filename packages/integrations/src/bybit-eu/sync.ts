/**
 * Bybit EU Tax API sync: request reports in 60-day windows, poll, download ORC part files.
 * ORC is not parsed here (no mature JS reader); see scripts/orc-to-jsonl.py.
 */
import { basename } from 'node:path';
import { downloadBinary, type FetchLike, type Logger, type Sleep } from '../core/http.js';
import type { SyncSink } from '../core/output.js';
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
  output: SyncSink;
  /** Optional earliest date (ms); defaults to the account registration date. */
  fromMs?: number;
  reports?: BybitReportKey[];
  maxWaitMs?: number;
  pollIntervalMs?: number;
  /** Pause between two Tax API calls. A burst of calls was answered with HTTP 403 "denied access" (2026-12-03). */
  requestGapMs?: number;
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
  const pollIntervalMs = options.pollIntervalMs ?? 15_000;
  const requestGapMs = options.requestGapMs ?? 1500;
  let calls = 0;
  // Every Tax API call goes through here so calls are spaced out.
  const call = async <T>(path: string, body: Record<string, string>): Promise<T> => {
    if (calls++ > 0) await sleep(requestGapMs);
    return client.call<T>(path, body);
  };

  output.warn('Bybit EU exposes no endpoint to verify API key permissions. Create the key with read-only permissions only.');

  const { registerTime } = await call<{ registerTime: string }>(BYBIT_EU_TAX_PATHS.registerTime, {});
  const registeredMs = Number(registerTime) * 1000;
  const validRegistration = Number.isFinite(registeredMs) && registeredMs > 0;
  // An explicit --from wins; otherwise start at the registration date reported by Bybit.
  const fromMs = startOfUtcDay(options.fromMs ?? (validRegistration ? registeredMs : 0));
  const toMs = startOfUtcDay(now()) + DAY_MS; // endTime is exclusive and day-precise
  logger.info(`Bybit EU: registration date reported as ${validRegistration ? isoDate(registeredMs) : 'unknown'}; syncing ${isoDate(fromMs)} → ${isoDate(toMs - DAY_MS)}`);
  if (validRegistration && options.fromMs === undefined && now() - registeredMs < 30 * DAY_MS) {
    const message = `Bybit EU reports a registration date of ${isoDate(registeredMs)}. If your account is older, re-run with --from YYYY-MM-DD.`;
    output.warn(message);
    logger.warn(message);
  }

  const keys = reports.map((key) => {
    const [type, number] = key.split('/') as [string, string];
    const dataset = key.replace('&', 'AND').replace('/', '-').toLowerCase();
    output.declare(dataset, {
      endpoint: `${BYBIT_EU_TAX_PATHS.create} type=${type} number=${number}`,
      description: BYBIT_REPORTS[key],
      historyLimit: 'max 60 days per request; history depth not stated',
    });
    return { key, type, number, dataset };
  });

  const allWindows = windows(fromMs, toMs, MAX_WINDOW_DAYS);
  for (const [index, window] of allWindows.entries()) {
    const label = `${isoDate(window.start)}_${isoDate(window.end)}`;
    logger.info(`Bybit EU: window ${index + 1}/${allWindows.length} (${label}) — requesting ${keys.length} report(s)`);
    const fail = (key: string, error: unknown): void => {
      const message = `${key} ${label}: ${(error as Error).message}`;
      output.warn(message);
      logger.warn(`Bybit EU: ${message}`);
    };

    // 1) request every report type for this window
    const pending: { key: string; dataset: string; queryId: string }[] = [];
    for (const k of keys) {
      try {
        const { queryId } = await call<{ queryId: string }>(BYBIT_EU_TAX_PATHS.create, {
          type: k.type,
          number: k.number,
          startTime: String(Math.floor(window.start / 1000)),
          endTime: String(Math.floor(window.end / 1000)),
        });
        pending.push({ key: k.key, dataset: k.dataset, queryId });
      } catch (error) {
        fail(k.key, error);
      }
    }

    // 2) poll them together
    const ready: typeof pending = [];
    const deadline = now() + maxWaitMs;
    let lastProgress = now();
    while (pending.length > 0) {
      if (now() > deadline) {
        for (const p of pending.splice(0)) fail(p.key, new Error(`report still processing after ${Math.round(maxWaitMs / 60000)} min`));
        break;
      }
      await sleep(pollIntervalMs);
      for (const p of [...pending]) {
        try {
          const { status } = await call<{ status: string }>(BYBIT_EU_TAX_PATHS.status, { queryId: p.queryId });
          if (status === '0' || status === '1') continue;
          pending.splice(pending.indexOf(p), 1);
          if (status === '2') ready.push(p);
          else fail(p.key, new Error(`report status ${status === '-1' ? 'failed' : status === '3' ? 'expired' : status}`));
        } catch (error) {
          pending.splice(pending.indexOf(p), 1);
          fail(p.key, error);
        }
      }
      if (pending.length > 0 && now() - lastProgress >= 60_000) {
        logger.info(`Bybit EU: waiting for ${pending.length} report(s) to be generated…`);
        lastProgress = now();
      }
    }

    // 3) download finished reports
    for (const p of ready) {
      try {
        const { url } = await call<{ url: string }>(BYBIT_EU_TAX_PATHS.url, { queryId: p.queryId });
        const list = parseFileList(url);
        let saved = 0;
        for (const file of list.Files) {
          if (basename(file) === '_SUCCESS') continue;
          const { bytes } = await downloadBinary(`${list.Basepath}${file}`, isBybitDownloadHost, options.fetch);
          output.writeFile(p.dataset, `${label}/${basename(file)}`, bytes);
          saved++;
        }
        logger.info(`Bybit EU: ${p.key} ${label}: ${saved} file(s)`);
      } catch (error) {
        fail(p.key, error);
      }
    }
  }
  output.warn('Bybit EU Tax API has no convert/swap or card-spending report; those need a file export or manual entry.');
  output.warn('Downloaded files are ORC. Convert with scripts/orc-to-jsonl.py, then run "finoryt-sync summarize".');
}
