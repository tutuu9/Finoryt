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
import type { PrismaClient } from '@finoryt/database';
import { MemorySink, mapOkxEu, NotReadOnlyKeyError, OKX_ADAPTER_VERSION, OkxEuClient, syncOkxEu, type Logger, type OkxDatasets } from '@finoryt/integrations';
import { AssetQualifier, classifyEvent, type LedgerEvent } from '@finoryt/ledger';
import { warsawLocalDate } from '@finoryt/shared';
import type { ApiCredentials, CredentialCipher } from '../accounts/credential-cipher.js';
import { openStoredCredential } from '../accounts/credential-store.js';

export const SYNC_JOB = 'sync.account';
export const OKX_HISTORY_START = Date.parse('2021-02-01T00:00:00Z');
const OVERLAP_MS = 7 * 86_400_000;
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
  now?: () => Date;
  logger?: Logger;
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
  warnings: string[];
}

export type SyncOutcome = { status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'IGNORED'; stats?: SyncStats; errorCode?: string };

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function coverage(records: readonly unknown[], historyLimit: string): DatasetCoverage {
  let min = Infinity;
  let max = -Infinity;
  for (const r of records) {
    const ts = Number((r as Record<string, unknown>).ts);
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

/** Error code/message safe to store and show: exchange error text, never request headers or secrets. */
function describe(error: unknown): { code: string; message: string } {
  if (error instanceof SyncError) return { code: error.code, message: error.message };
  if (error instanceof NotReadOnlyKeyError) return { code: 'KEY_NOT_READ_ONLY', message: error.message };
  const name = (error as Error)?.name;
  if (name === 'HttpError' || name === 'OkxApiError') return { code: 'EXCHANGE_ERROR', message: (error as Error).message.slice(0, 500) };
  return { code: 'INTERNAL_ERROR', message: `Unexpected ${name ?? 'error'}` };
}

export class SyncService {
  private readonly assets = new AssetQualifier();
  private readonly now: () => Date;
  private readonly okxClient: (credentials: ApiCredentials) => OkxEuClient;

  constructor(private readonly deps: SyncDeps) {
    this.now = deps.now ?? (() => new Date());
    this.okxClient = deps.okxClient ?? ((credentials) => new OkxEuClient({ credentials: { apiKey: credentials.apiKey, apiSecret: credentials.apiSecret, passphrase: credentials.passphrase ?? '' }, ...(deps.logger && { logger: deps.logger }) }));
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
      if (run.account.source !== 'OKX_EU') throw new SyncError('SOURCE_SYNC_NOT_SUPPORTED', `In-app sync for ${run.account.source} is not available yet.`);
      const credential = run.account.credential;
      if (!credential || credential.revokedAt) throw new SyncError('CREDENTIAL_NOT_FOUND', 'Store read-only API credentials first.');
      const credentials = openStoredCredential(this.deps.cipher, credential);
      await prisma.credential.update({ where: { accountId: run.accountId }, data: { lastUsedAt: this.now() } });

      const fromMs = await this.syncStart(run.accountId, run.id);
      const sink = new MemorySink();
      const silent: Logger = { info: () => undefined, warn: () => undefined };
      await syncOkxEu({ client: this.okxClient(credentials), output: sink, fromMs, logger: this.deps.logger ?? silent });

      const stats = await this.persist(job, run.id, sink);
      const datasetFailed = sink.warnings.some((w) => [...sink.datasets.keys()].some((name) => w.startsWith(`${name}:`)));
      const status = datasetFailed || Object.keys(stats.issues).length > 0 ? 'PARTIAL' : 'SUCCEEDED';
      await prisma.syncRun.update({
        where: { id: run.id },
        data: { status, adapterVersion: OKX_ADAPTER_VERSION, periodFrom: new Date(fromMs), periodTo: this.now(), finishedAt: this.now(), stats: stats as never },
      });
      return { status, stats };
    } catch (error) {
      const { code, message } = describe(error);
      await prisma.syncRun.update({ where: { id: run.id }, data: { status: 'FAILED', errorCode: code, errorMessage: message, finishedAt: this.now() } });
      return { status: 'FAILED', errorCode: code };
    }
  }

  /** Incremental: from the end of the last completed run minus an overlap, else the start of OKX history. */
  private async syncStart(accountId: string, currentRunId: string): Promise<number> {
    const last = await this.deps.prisma.syncRun.findFirst({
      where: { accountId, id: { not: currentRunId }, status: { in: ['SUCCEEDED', 'PARTIAL'] }, periodTo: { not: null } },
      orderBy: { periodTo: 'desc' },
    });
    return last?.periodTo ? Math.max(OKX_HISTORY_START, last.periodTo.getTime() - OVERLAP_MS) : OKX_HISTORY_START;
  }

  private async persist(job: SyncJobData, syncRunId: string, sink: MemorySink): Promise<SyncStats> {
    const { prisma } = this.deps;
    const datasets: OkxDatasets = {};
    const cov: Record<string, DatasetCoverage> = {};
    for (const [name, d] of sink.datasets) {
      (datasets as Record<string, unknown[]>)[name] = d.records;
      cov[name] = coverage(d.records, d.historyLimit);
    }
    const fetched = mapOkxEu(job.accountId, datasets);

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
    const stored: Record<string, unknown[]> = {};
    for (const r of await prisma.rawRecord.findMany({ where: { accountId: job.accountId }, select: { dataset: true, payload: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })) {
      (stored[r.dataset] ??= []).push(r.payload);
    }
    const mapped = mapOkxEu(job.accountId, stored as OkxDatasets);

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
      warnings: sink.warnings,
    };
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
