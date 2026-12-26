/**
 * Runs one account sync inside the app (FIN-025, #21):
 *   decrypt credential → read-only API sync into memory → raw records (idempotent) →
 *   ledger events + legs + rule classification → run journal with coverage.
 *
 * Every run re-maps ALL stored raw records of the account with the current mapper, so a mapper fix
 * also reaches history that an incremental window no longer fetches. Events still waiting for review
 * with a rule-made classification are re-classified when the rules now say something else;
 * user decisions are never touched.
 *
 * Safe to retry: raw records are unique per (account, idempotency key) and events have deterministic
 * ids, so a crashed or repeated run never duplicates data. Each chunk is written in one transaction.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@finoryt/database';
import {
  BYBIT_ADAPTER_VERSION,
  BybitEuClient,
  isKeyRejected,
  mapBybitEu,
  mapMexc,
  mapOkxEu,
  MemorySink,
  MEXC_ADAPTER_VERSION,
  MEXC_HISTORY_START,
  MEXC_TRANSFER_WINDOW_DAYS,
  MexcClient,
  NotReadOnlyKeyError,
  OKX_ADAPTER_VERSION,
  OkxEuClient,
  syncBybitEu,
  syncMexc,
  syncOkxEu,
  TRADE_HISTORY,
  type FetchLike,
  type Logger,
  type OkxDatasets,
  type BybitDatasets,
  type MexcDatasets,
  type Sleep,
  type SyncSink,
} from '@finoryt/integrations';
import { AssetQualifier, classifyEvent, type LedgerEvent, type RawRecord } from '@finoryt/ledger';
import { canonicalJson, warsawLocalDate } from '@finoryt/shared';
import type { ApiCredentials, CredentialCipher } from '../accounts/credential-cipher.js';
import { openStoredCredential } from '../accounts/credential-store.js';

export const SYNC_JOB = 'sync.account';
export const OKX_HISTORY_START = Date.parse('2021-02-01T00:00:00Z');
const DAY_MS = 86_400_000;
const OVERLAP_MS = 7 * DAY_MS;
const CHUNK = 500;

export interface SyncJobData {
  userId: string;
  accountId: string;
  syncRunId: string;
}

export class SyncError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'SyncError';
  }
}

export interface SyncDeps {
  prisma: PrismaClient;
  cipher: CredentialCipher;
  okxClient?: (credentials: ApiCredentials) => OkxEuClient;
  bybitClient?: (credentials: ApiCredentials) => BybitEuClient;
  mexcClient?: (credentials: ApiCredentials) => MexcClient;
  /** Download fetch for Bybit report files (tests inject a fake). */
  bybitFetch?: FetchLike;
  bybitSleep?: Sleep;
  /** Converts every folder of ORC part files under `dir` into `<folder>.jsonl` (default: Python + pyarrow). */
  orcConverter?: (dir: string) => Promise<void>;
  now?: () => Date;
  logger?: Logger;
}

export type SyncSource = keyof typeof TRADE_HISTORY;
export const SYNC_SOURCES: ReadonlySet<string> = new Set(Object.keys(TRADE_HISTORY));

type Mapper = (accountId: string, datasets: Record<string, readonly unknown[]>) => ReturnType<typeof mapOkxEu>;

/** What one source returned, before anything is written to the database. */
interface Fetched {
  datasets: Record<string, unknown[]>;
  coverage: Record<string, DatasetCoverage>;
  warnings: string[];
  /** A dataset could not be downloaded completely. */
  failed: boolean;
  fromMs: number;
  adapterVersion: string;
  mapper: Mapper;
}

/** Collects JSON datasets in memory and writes binary report files to a private temporary folder. */
class FileCollectingSink implements SyncSink {
  private readonly memory = new MemorySink();
  readonly datasets = this.memory.datasets;
  readonly warnings = this.memory.warnings;
  constructor(private readonly dir: string) {}
  declare(name: string, meta: Parameters<SyncSink['declare']>[1]): void {
    this.memory.declare(name, meta);
  }
  append(name: string, records: readonly unknown[]): void {
    this.memory.append(name, records);
  }
  warn(message: string): void {
    this.memory.warn(message);
  }
  writeFile(name: string, relativePath: string, bytes: Uint8Array): string {
    const target = join(this.dir, name, relativePath);
    if (!target.startsWith(join(this.dir, name))) throw new Error('Unexpected report file path');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    return target;
  }
}

const ORC_SCRIPT = fileURLToPath(new URL('../../../../scripts/orc-to-jsonl.py', import.meta.url));

/** Runs scripts/orc-to-jsonl.py (ADR-0012, revised): the only ORC reader is pyarrow. */
export function pythonOrcConverter(python = process.env.BYBIT_ORC_PYTHON ?? 'python3'): (dir: string) => Promise<void> {
  return (dir) =>
    new Promise((resolve, reject) => {
      const child = spawn(python, ['-I', ORC_SCRIPT, dir], { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()).length > 2000 && (stderr = stderr.slice(-2000)));
      child.on('error', (error) => reject(new SyncError('ORC_CONVERTER_UNAVAILABLE', `Cannot run the ORC converter: ${error.message}`)));
      child.on('close', (code) => (code === 0 ? resolve() : reject(new SyncError('ORC_CONVERSION_FAILED', `ORC conversion failed: ${stderr.trim().split('\n').at(-1) ?? code}`))));
    });
}

/** Reads `<dir>/<dataset>/**.jsonl` written by the converter. */
function readConverted(dir: string): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const dataset of readdirSync(dir, { withFileTypes: true })) {
    if (!dataset.isDirectory()) continue;
    const rows: unknown[] = (out[dataset.name] = []);
    const walk = (folder: string): void => {
      for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.jsonl')) {
          for (const line of readFileSync(path, 'utf8').split('\n')) if (line.trim() !== '') rows.push(JSON.parse(line));
        }
      }
    };
    walk(join(dir, dataset.name));
  }
  return out;
}

export interface DatasetCoverage {
  fetched: number;
  from: string | null;
  to: string | null;
  historyLimit: string;
}

export interface SyncStats {
  datasets: Record<string, DatasetCoverage>;
  rawFetched: number;
  rawInserted: number;
  rawDuplicates: number;
  eventsInserted: number;
  eventsExisting: number;
  eventsReclassified: number;
  needsReview: number;
  skipped: Record<string, number>;
  issues: Record<string, number>;
  /** Records of the whole stored history that still cannot be mapped (`issues` covers this run only). */
  unmapped: number;
  warnings: string[];
}

export type SyncOutcome = { status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'IGNORED'; stats?: SyncStats; errorCode?: string };

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Time of a record: `ts` on OKX, one field per dataset on MEXC. */
const TIME_FIELDS = ['ts', 'time', 'insertTime', 'applyTime', 'convertTime'] as const;

function coverage(records: readonly unknown[], historyLimit: string): DatasetCoverage {
  let min = Infinity;
  let max = -Infinity;
  for (const r of records) {
    const row = r as Record<string, unknown>;
    const ts = Number(TIME_FIELDS.map((field) => row[field]).find((value) => value !== undefined));
    if (Number.isFinite(ts)) {
      min = Math.min(min, ts);
      max = Math.max(max, ts);
    }
  }
  return {
    fetched: records.length,
    from: Number.isFinite(min) ? new Date(min).toISOString() : null,
    to: Number.isFinite(max) ? new Date(max).toISOString() : null,
    historyLimit,
  };
}

/** Datasets of an in-memory sync. A warning that starts with "<dataset>:" means that dataset is incomplete. */
function collected(sink: MemorySink): Pick<Fetched, 'datasets' | 'coverage' | 'warnings' | 'failed'> {
  const names = [...sink.datasets.keys()];
  return {
    datasets: Object.fromEntries([...sink.datasets].map(([name, d]) => [name, d.records])),
    coverage: Object.fromEntries([...sink.datasets].map(([name, d]) => [name, coverage(d.records, d.historyLimit)])),
    warnings: sink.warnings,
    failed: sink.warnings.some((w) => names.some((name) => w.startsWith(`${name}:`))),
  };
}

/** Error code/message safe to store and show: exchange error text, never request headers or secrets. */
function describe(source: string, error: unknown): { code: string; message: string } {
  if (error instanceof SyncError) return { code: error.code, message: error.message };
  if (error instanceof NotReadOnlyKeyError) return { code: 'KEY_NOT_READ_ONLY', message: error.message };
  const name = (error as Error)?.name;
  if (name === 'HttpError' || name === 'OkxApiError' || name === 'BybitApiError') {
    return { code: isKeyRejected(source as SyncSource, error) ? 'KEY_REJECTED' : 'EXCHANGE_ERROR', message: (error as Error).message.slice(0, 500) };
  }
  return { code: 'INTERNAL_ERROR', message: `Unexpected ${name ?? 'error'}` };
}

export class SyncService {
  private readonly assets = new AssetQualifier();
  private readonly now: () => Date;
  private readonly okxClient: (credentials: ApiCredentials) => OkxEuClient;
  private readonly bybitClient: (credentials: ApiCredentials) => BybitEuClient;
  private readonly mexcClient: (credentials: ApiCredentials) => MexcClient;
  private readonly orcConverter: (dir: string) => Promise<void>;
  private readonly logger: Logger;

  constructor(private readonly deps: SyncDeps) {
    this.now = deps.now ?? (() => new Date());
    this.okxClient = deps.okxClient ?? ((credentials) => new OkxEuClient({ credentials: { apiKey: credentials.apiKey, apiSecret: credentials.apiSecret, passphrase: credentials.passphrase ?? '' }, ...(deps.logger && { logger: deps.logger }) }));
    this.bybitClient =
      deps.bybitClient ?? ((credentials) => new BybitEuClient({ credentials: { apiKey: credentials.apiKey, apiSecret: credentials.apiSecret }, ...(deps.logger && { logger: deps.logger }) }));
    this.mexcClient = deps.mexcClient ?? ((credentials) => new MexcClient({ credentials: { apiKey: credentials.apiKey, apiSecret: credentials.apiSecret }, ...(deps.logger && { logger: deps.logger }) }));
    this.orcConverter = deps.orcConverter ?? pythonOrcConverter();
    this.logger = deps.logger ?? { info: () => undefined, warn: () => undefined };
  }

  async run(job: SyncJobData): Promise<SyncOutcome> {
    const { prisma } = this.deps;
    // Ownership re-check: the run, the account and the user must all match the job payload.
    const run = await prisma.syncRun.findFirst({
      where: { id: job.syncRunId, userId: job.userId, accountId: job.accountId, account: { userId: job.userId } },
      include: { account: { include: { credential: true } } },
    });
    if (!run) return { status: 'IGNORED' };
    if (run.status !== 'QUEUED' && run.status !== 'RUNNING') return { status: 'IGNORED' }; // already finished (retry after success)

    await prisma.syncRun.update({ where: { id: run.id }, data: { status: 'RUNNING', errorCode: null, errorMessage: null } });
    try {
      const source = run.account.source;
      if (!SYNC_SOURCES.has(source)) throw new SyncError('SOURCE_SYNC_NOT_SUPPORTED', `In-app sync for ${source} is not available yet.`);
      const credential = run.account.credential;
      if (!credential || credential.revokedAt) throw new SyncError('CREDENTIAL_NOT_FOUND', 'Store read-only API credentials first.');
      const credentials = openStoredCredential(this.deps.cipher, credential);
      await prisma.credential.update({ where: { accountId: run.accountId }, data: { lastUsedAt: this.now() } });

      const last = await this.lastPeriodEnd(run.accountId, run.id);
      const fetched = await this.fetchSource(source, run.accountId, credentials, last);

      const stats = await this.persist(job, run.id, fetched);
      const status = fetched.failed || Object.keys(stats.issues).length > 0 ? 'PARTIAL' : 'SUCCEEDED';
      await prisma.syncRun.update({
        where: { id: run.id },
        // A dataset that failed to download must be fetched again: a run without periodTo does not move the incremental start.
        data: { status, adapterVersion: fetched.adapterVersion, periodFrom: new Date(fetched.fromMs), periodTo: fetched.failed ? null : this.now(), finishedAt: this.now(), stats: stats as never },
      });
      return { status, stats };
    } catch (error) {
      const { code, message } = describe(run.account.source, error);
      await prisma.syncRun.update({ where: { id: run.id }, data: { status: 'FAILED', errorCode: code, errorMessage: message, finishedAt: this.now() } });
      return { status: 'FAILED', errorCode: code };
    }
  }

  private fetchSource(source: string, accountId: string, credentials: ApiCredentials, last: number | undefined): Promise<Fetched> {
    if (source === 'OKX_EU') return this.fetchOkx(credentials, last);
    if (source === 'MEXC') return this.fetchMexc(accountId, credentials, last);
    return this.fetchBybit(credentials, last);
  }

  private async fetchOkx(credentials: ApiCredentials, last: number | undefined): Promise<Fetched> {
    const fromMs = last ? Math.max(OKX_HISTORY_START, last - OVERLAP_MS) : OKX_HISTORY_START;
    const sink = new MemorySink();
    await syncOkxEu({ client: this.okxClient(credentials), output: sink, fromMs, logger: this.logger });
    return { ...collected(sink), fromMs, adapterVersion: OKX_ADAPTER_VERSION, mapper: (id, ds) => mapOkxEu(id, ds as OkxDatasets) };
  }

  private async fetchMexc(accountId: string, credentials: ApiCredentials, last: number | undefined): Promise<Fetched> {
    // Deposits and withdrawals change status long after they were created, so the whole API window is read again.
    const fromMs = last ? Math.min(last - OVERLAP_MS, this.now().getTime() - MEXC_TRANSFER_WINDOW_DAYS * DAY_MS) : MEXC_HISTORY_START;
    const seen = await this.deps.prisma.eventLeg.findMany({ where: { event: { accountId } }, distinct: ['asset'], select: { asset: true } });
    const sink = new MemorySink();
    await syncMexc({ client: this.mexcClient(credentials), output: sink, fromMs, knownAssets: seen.map((l) => l.asset), now: () => this.now().getTime(), logger: this.logger });
    sink.datasets.delete('balances'); // only needed to find the traded symbols; Finoryt does not keep balances
    return { ...collected(sink), fromMs, adapterVersion: MEXC_ADAPTER_VERSION, mapper: (id, ds) => mapMexc(id, ds as MexcDatasets) };
  }

  /** Bybit EU: asynchronous Tax API reports (ORC files) → pyarrow → JSONL rows. */
  private async fetchBybit(credentials: ApiCredentials, last: number | undefined): Promise<Fetched> {
    const dir = mkdtempSync(join(tmpdir(), 'finoryt-bybit-'));
    try {
      const sink = new FileCollectingSink(dir);
      const startedAt = this.now().getTime();
      await syncBybitEu({
        client: this.bybitClient(credentials),
        output: sink,
        ...(last !== undefined && { fromMs: last - OVERLAP_MS }),
        logger: this.logger,
        ...(this.deps.bybitFetch && { fetch: this.deps.bybitFetch }),
        ...(this.deps.bybitSleep && { sleep: this.deps.bybitSleep }),
      });
      await this.orcConverter(dir);
      const datasets = readConverted(dir);
      const cov: Record<string, DatasetCoverage> = {};
      for (const [name, d] of sink.datasets) cov[name] = { fetched: datasets[name]?.length ?? 0, from: null, to: null, historyLimit: d.historyLimit };
      const warnings = sink.warnings.filter((w) => !w.startsWith('Downloaded files are ORC'));
      return {
        datasets,
        coverage: cov,
        warnings,
        // Failure messages are "<REPORT/N> <window>: …"; general notes start with "Bybit EU".
        failed: warnings.some((w) => /^[A-Z&]+\/\d+ /.test(w)),
        fromMs: last !== undefined ? last - OVERLAP_MS : startedAt,
        adapterVersion: BYBIT_ADAPTER_VERSION,
        mapper: (id, ds) => mapBybitEu(id, ds as BybitDatasets) as ReturnType<typeof mapOkxEu>,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  /** End of the last completed run, used for incremental syncs (minus an overlap). */
  private async lastPeriodEnd(accountId: string, currentRunId: string): Promise<number | undefined> {
    const last = await this.deps.prisma.syncRun.findFirst({
      where: { accountId, id: { not: currentRunId }, status: { in: ['SUCCEEDED', 'PARTIAL'] }, periodTo: { not: null } },
      orderBy: { periodTo: 'desc' },
    });
    return last?.periodTo?.getTime();
  }

  private async persist(job: SyncJobData, syncRunId: string, { datasets, coverage: cov, warnings, mapper }: Fetched): Promise<SyncStats> {
    const { prisma } = this.deps;
    const fetched = mapper(job.accountId, datasets);

    let rawInserted = 0;
    for (const part of chunks(fetched.rawRecords)) {
      const res = await prisma.rawRecord.createMany({
        data: part.map((r) => ({
          userId: job.userId,
          accountId: job.accountId,
          syncRunId,
          dataset: r.dataset,
          externalId: r.externalId ?? null,
          idempotencyKey: r.idempotencyKey,
          payload: r.payload as never,
        })),
        skipDuplicates: true,
      });
      rawInserted += res.count;
    }

    // Re-map the whole stored history (new + earlier runs) with the current mapper.
    const history = await prisma.rawRecord.findMany({ where: { accountId: job.accountId }, select: { id: true, dataset: true, idempotencyKey: true, payload: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    await this.refreshPending(job.accountId, history, fetched.rawRecords);
    const stored: Record<string, unknown[]> = {};
    for (const r of history) (stored[r.dataset] ??= []).push(r.payload);
    const mapped = mapper(job.accountId, stored);

    // Run status and counters describe what THIS run fetched; history re-mapping only adds events/reclassifications.
    const fetchedIds = new Set(fetched.events.map((e) => e.id));
    let fetchedInserted = 0;
    let eventsInserted = 0;
    let reclassified = 0;
    let needsReview = 0;
    for (const part of chunks(mapped.events)) {
      const existing = new Map(
        (
          await prisma.ledgerEvent.findMany({
            where: { id: { in: part.map((e) => e.id) } },
            select: { id: true, status: true, classifications: { where: { supersededAt: null }, select: { id: true, kind: true, reviewStatus: true, ruleId: true, decidedBy: true } } },
          })
        ).map((e) => [e.id, e]),
      );
      const fresh = part.filter((e) => !existing.has(e.id));
      const classified = fresh.map((e) => ({ event: e, c: classifyEvent(e, { assets: this.assets }) }));
      const updates = part.flatMap((e) => {
        const row = existing.get(e.id);
        const current = row?.classifications[0];
        if (!row || row.status !== 'ACTIVE' || !current || current.decidedBy !== 'rule' || current.reviewStatus !== 'NEEDS_REVIEW') return [];
        const c = classifyEvent(e, { assets: this.assets });
        if (c.kind === current.kind && c.reviewStatus === current.reviewStatus && c.ruleId === current.ruleId) return [];
        return [{ event: e, c, previousId: current.id }];
      });
      if (fresh.length === 0 && updates.length === 0) continue;
      await prisma.$transaction(async (tx) => {
        if (fresh.length > 0) {
          await tx.ledgerEvent.createMany({ data: fresh.map((e) => this.eventRow(job.userId, e)), skipDuplicates: true });
          await tx.eventLeg.createMany({ data: fresh.flatMap((e) => e.legs.map((l, position) => ({ eventId: e.id, position, role: l.role, asset: l.asset, quantity: l.quantity }))), skipDuplicates: true });
          await tx.classification.createMany({
            data: classified.map(({ event, c }) => ({ eventId: event.id, kind: c.kind, reviewStatus: c.reviewStatus, ruleId: c.ruleId, reasons: c.reasons, lines: c.lines as never, decidedBy: 'rule' })),
          });
        }
        for (const { event, c, previousId } of updates) {
          const row = this.eventRow(job.userId, event);
          await tx.ledgerEvent.update({ where: { id: event.id }, data: { type: row.type, channel: row.channel, occurredAt: row.occurredAt, localDate: row.localDate, rawKeys: row.rawKeys, note: row.note } });
          await tx.eventLeg.deleteMany({ where: { eventId: event.id } });
          await tx.eventLeg.createMany({ data: event.legs.map((l, position) => ({ eventId: event.id, position, role: l.role, asset: l.asset, quantity: l.quantity })) });
          await tx.classification.update({ where: { id: previousId }, data: { supersededAt: this.now() } });
          await tx.classification.create({
            data: { eventId: event.id, kind: c.kind, reviewStatus: c.reviewStatus, ruleId: c.ruleId, reasons: c.reasons, lines: c.lines as never, decidedBy: 'rule' },
          });
        }
      });
      eventsInserted += fresh.length;
      fetchedInserted += fresh.filter((e) => fetchedIds.has(e.id)).length;
      reclassified += updates.length;
      needsReview += classified.filter(({ c }) => c.reviewStatus === 'NEEDS_REVIEW').length;
    }

    const issues: Record<string, number> = {};
    for (const i of fetched.issues) issues[`${i.dataset}: ${i.message}`] = (issues[`${i.dataset}: ${i.message}`] ?? 0) + 1;
    return {
      datasets: cov,
      rawFetched: fetched.rawRecords.length,
      rawInserted,
      rawDuplicates: fetched.rawRecords.length - rawInserted,
      eventsInserted,
      eventsExisting: fetched.events.length - fetchedInserted,
      eventsReclassified: reclassified,
      needsReview,
      skipped: fetched.skipped,
      issues,
      unmapped: mapped.issues.length,
      warnings,
    };
  }

  /**
   * A record stored before it was final (e.g. a deposit waiting for confirmations) has produced no operation yet.
   * When the exchange now reports a different state, the newer payload replaces it. Records that already back an
   * operation are never changed.
   */
  private async refreshPending(accountId: string, history: { id: string; idempotencyKey: string; payload: unknown }[], fetched: readonly RawRecord[]): Promise<void> {
    const { prisma } = this.deps;
    const latest = new Map(fetched.map((r) => [r.idempotencyKey, r.payload]));
    const changed = history.filter((r) => {
      const payload = latest.get(r.idempotencyKey);
      return payload !== undefined && canonicalJson(payload) !== canonicalJson(r.payload);
    });
    for (const part of chunks(changed)) {
      const events = await prisma.ledgerEvent.findMany({ where: { accountId, rawKeys: { hasSome: part.map((r) => r.idempotencyKey) } }, select: { rawKeys: true } });
      const used = new Set(events.flatMap((e) => e.rawKeys));
      for (const r of part) {
        if (used.has(r.idempotencyKey)) continue;
        const payload = latest.get(r.idempotencyKey);
        await prisma.rawRecord.update({ where: { id: r.id }, data: { payload: payload as never } });
        r.payload = payload;
      }
    }
  }

  private eventRow(userId: string, e: LedgerEvent) {
    return {
      id: e.id,
      userId,
      accountId: e.accountId,
      type: e.type,
      channel: e.channel ?? null,
      occurredAt: new Date(e.occurredAt),
      localDate: new Date(`${warsawLocalDate(e.occurredAt)}T00:00:00Z`),
      rawKeys: e.rawKeys,
      note: e.note ?? null,
    };
  }
}
