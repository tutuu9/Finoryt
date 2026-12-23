#!/usr/bin/env node
/**
 * finoryt-sync — read-only download of exchange history into a private folder outside the repo.
 *
 *   finoryt-sync okx         --env <file> --out <dir> [--from YYYY-MM-DD]
 *   finoryt-sync okx-archive --env <file> --out <dir> --year 2025 --quarter Q1
 *   finoryt-sync bybit-eu    --env <file> --out <dir> [--from YYYY-MM-DD] [--reports default|all|TRADE/1,...]
 *   finoryt-sync mexc        --env <file> --out <dir> [--from YYYY-MM-DD] [--symbols BTCUSDT,ETHUSDT]
 *   finoryt-sync summarize   --dir <dir>
 *   finoryt-sync okx-preview --dir <out>/okx-eu   (map + classify downloaded OKX data, counts only)
 *
 * Credentials come from the env file: OKX_EU_API_KEY / _API_SECRET / _API_PASSPHRASE,
 * BYBIT_EU_API_KEY / _API_SECRET, MEXC_API_KEY / _API_SECRET. Values are never printed.
 */
import { parseArgs } from 'node:util';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { credentialsFromEnv } from '../core/crypto.js';
import type { Logger } from '../core/http.js';
import { assertOutsideRepo, SyncOutput, writeStructureSummary } from '../core/output.js';
import { parseUtcDate } from '../core/time.js';
import { OkxEuClient } from '../okx-eu/client.js';
import { OKX_ADAPTER_VERSION, okxArchive, syncOkxEu, type Quarter } from '../okx-eu/sync.js';
import { previewOkx } from '../okx-eu/preview.js';
import { BybitEuClient } from '../bybit-eu/client.js';
import { BYBIT_ADAPTER_VERSION, BYBIT_REPORTS, DEFAULT_BYBIT_REPORTS, syncBybitEu, type BybitReportKey } from '../bybit-eu/sync.js';
import { MexcClient } from '../mexc/client.js';
import { MEXC_ADAPTER_VERSION, MEXC_HISTORY_START, syncMexc } from '../mexc/sync.js';

const logger: Logger = {
  info: (m) => process.stderr.write(`${m}\n`),
  warn: (m) => process.stderr.write(`WARN ${m}\n`),
};

function usage(): never {
  process.stderr.write(
    'Usage: finoryt-sync <okx|okx-archive|bybit-eu|mexc|summarize|okx-preview> --env <file> --out <dir> [options]\n' +
      'See packages/integrations/README.md\n',
  );
  process.exit(2);
}

function loadEnv(path: string | undefined): NodeJS.ProcessEnv {
  if (!path) throw new Error('--env <file> is required (keep it outside the repository)');
  const full = resolve(path);
  if (!existsSync(full)) throw new Error(`Env file not found: ${full}`);
  assertOutsideRepo(full);
  process.loadEnvFile(full);
  return process.env;
}

function parseReports(value: string | undefined): BybitReportKey[] {
  if (!value || value === 'default') return DEFAULT_BYBIT_REPORTS;
  if (value === 'all') return Object.keys(BYBIT_REPORTS) as BybitReportKey[];
  const keys = value.split(',').map((k) => k.trim());
  for (const key of keys) if (!(key in BYBIT_REPORTS)) throw new Error(`Unknown Bybit report ${key}`);
  return keys as BybitReportKey[];
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command) usage();
  const { values } = parseArgs({
    args: rest,
    options: {
      env: { type: 'string' },
      out: { type: 'string' },
      dir: { type: 'string' },
      from: { type: 'string' },
      year: { type: 'string' },
      quarter: { type: 'string' },
      reports: { type: 'string' },
      symbols: { type: 'string' },
      'max-wait-min': { type: 'string' },
    },
  });

  if (command === 'summarize') {
    if (!values.dir) usage();
    logger.info(`structure written to ${writeStructureSummary(resolve(values.dir))}`);
    return;
  }
  if (command === 'okx-preview') {
    if (!values.dir) usage();
    const { summaryPath } = previewOkx(assertOutsideRepo(values.dir));
    logger.info(`preview summary: ${summaryPath}  (counts only, safe to share)`);
    return;
  }

  const env = loadEnv(values.env);
  if (!values.out) usage();
  const outRoot = assertOutsideRepo(values.out);

  switch (command) {
    case 'okx': {
      const client = new OkxEuClient({ credentials: credentialsFromEnv('OKX_EU', env, true), logger });
      const output = new SyncOutput(outRoot, 'okx-eu', OKX_ADAPTER_VERSION);
      await syncOkxEu({ client, output, fromMs: parseUtcDate(values.from ?? '2021-02-01'), logger });
      report(output.finish());
      return;
    }
    case 'okx-archive': {
      const quarter = values.quarter as Quarter | undefined;
      if (!values.year || !quarter || !['Q1', 'Q2', 'Q3', 'Q4'].includes(quarter)) throw new Error('--year YYYY and --quarter Q1..Q4 are required');
      const client = new OkxEuClient({ credentials: credentialsFromEnv('OKX_EU', env, true), logger });
      const output = new SyncOutput(outRoot, 'okx-eu', OKX_ADAPTER_VERSION);
      const result = await okxArchive(client, output, values.year, quarter, logger);
      logger.info(`archive state: ${result.state}`);
      return;
    }
    case 'bybit-eu': {
      const client = new BybitEuClient({ credentials: credentialsFromEnv('BYBIT_EU', env), logger });
      const output = new SyncOutput(outRoot, 'bybit-eu', BYBIT_ADAPTER_VERSION);
      await syncBybitEu({
        client,
        output,
        ...(values.from && { fromMs: parseUtcDate(values.from) }),
        reports: parseReports(values.reports),
        maxWaitMs: Number(values['max-wait-min'] ?? '15') * 60_000,
        logger,
      });
      report(output.finish());
      return;
    }
    case 'mexc': {
      const client = new MexcClient({ credentials: credentialsFromEnv('MEXC', env), logger });
      const output = new SyncOutput(outRoot, 'mexc', MEXC_ADAPTER_VERSION);
      await syncMexc({
        client,
        output,
        fromMs: values.from ? parseUtcDate(values.from) : MEXC_HISTORY_START,
        ...(values.symbols && { symbols: values.symbols.split(',').map((s) => s.trim().toUpperCase()) }),
        logger,
      });
      report(output.finish());
      return;
    }
    default:
      usage();
  }
}

function report(paths: { manifestPath: string; structurePath: string }): void {
  logger.info(`manifest:  ${paths.manifestPath}`);
  logger.info(`structure: ${paths.structurePath}  (safe to share: field names and shapes only)`);
}

main().catch((error: unknown) => {
  logger.warn((error as Error).message);
  // exitCode instead of process.exit(): exiting with open keep-alive sockets crashes libuv on Windows.
  process.exitCode = 1;
});
