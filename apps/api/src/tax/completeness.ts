/**
 * Does the ledger contain everything needed for a tax year? (FIN-039, #35)
 * The tax engine only sees the operations it is given, so a missing sync or an exchange API that returns the last
 * few weeks only would otherwise go unnoticed. This service reports, per account, which days of the year are covered
 * by completed syncs and what is wrong; it never changes the calculation.
 *
 * Coverage is conservative: a day counts as covered only when a completed sync asked for all of it.
 */
import { duplicateIds } from '../finance/duplicates.js';
import type { PrismaClient } from '@finoryt/database';
import { TRADE_HISTORY } from '@finoryt/integrations';
import { AssetQualifier } from '@finoryt/ledger';
import { warsawLocalDate } from '@finoryt/shared';
import type { SyncStats } from '../sync/sync.service.js';

/** Inclusive range of Europe/Warsaw calendar days (YYYY-MM-DD). */
export interface DayRange {
  from: string;
  to: string;
}

export type SourceProblem =
  | { code: 'NEVER_SYNCED' }
  /** The latest sync failed. */
  | { code: 'LAST_SYNC_FAILED'; errorCode: string | null }
  /** The latest sync could not download every dataset. */
  | { code: 'LAST_SYNC_INCOMPLETE' }
  /** Days of the year after the last completed sync: syncing again helps. */
  | { code: 'SYNC_OUTDATED'; range: DayRange }
  /** Days the exchange API no longer returns trades for: they must come from another source. */
  | { code: 'TRADES_NOT_COVERED'; ranges: DayRange[] }
  /** Stored records that could not be read as operations. */
  | { code: 'RECORDS_NOT_MAPPED'; count: number };

export interface SourceCompleteness {
  accountId: string;
  label: string;
  source: string;
  lastSyncAt: string | null;
  /** Days of the year whose trades were requested by a completed sync. */
  covered: DayRange[];
  problems: SourceProblem[];
}

export interface CompletenessView {
  taxYear: number;
  /** True when no source has a problem. */
  sourcesComplete: boolean;
  sources: SourceCompleteness[];
  operationsToReview: number;
  /** Assets without a confirmed qualification that keep operations of the year in review. */
  unknownAssets: { asset: string; operations: number }[];
}

export interface CompletedRun {
  periodFrom: Date | null;
  periodTo: Date;
}

/** During the year a sync does not have to be from today. */
const OUTDATED_AFTER_DAYS = 14;
const BEGINNING = '2009-01-01'; // before any exchange existed

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const dayOf = (date: Date): string => warsawLocalDate(date.toISOString());
const max = (a: string, b: string): string => (a > b ? a : b);
const min = (a: string, b: string): string => (a < b ? a : b);
const length = (r: DayRange): number => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 + 1;

/**
 * Days covered by completed syncs, merged and sorted. The first sync of an account always asks for the whole
 * history; `historyDays` is how far back the API really answers.
 */
export function coveredDays(runs: readonly CompletedRun[], historyDays: number | null): DayRange[] {
  const sorted = [...runs].sort((a, b) => a.periodTo.getTime() - b.periodTo.getTime());
  const ranges = sorted.map(({ periodFrom, periodTo }, i): DayRange => {
    const requested = i === 0 || !periodFrom ? BEGINNING : addDays(dayOf(periodFrom), 1);
    const available = historyDays === null ? BEGINNING : addDays(dayOf(periodTo), 1 - historyDays);
    // The day of the sync itself was not over yet, and the first day of a window is only partly included.
    return { from: max(requested, available), to: addDays(dayOf(periodTo), -1) };
  });
  const merged: DayRange[] = [];
  for (const range of ranges.filter((r) => r.from <= r.to).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    const previous = merged.at(-1);
    if (previous && range.from <= addDays(previous.to, 1)) previous.to = max(previous.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

/** Splits [from, to] into the parts inside and outside `covered` (merged and sorted). */
export function splitByCoverage(from: string, to: string, covered: readonly DayRange[]): { inside: DayRange[]; outside: DayRange[] } {
  const inside: DayRange[] = [];
  const outside: DayRange[] = [];
  let next = from;
  for (const range of covered) {
    if (range.to < next || range.from > to) continue;
    const part = { from: max(range.from, next), to: min(range.to, to) };
    if (part.from > next) outside.push({ from: next, to: addDays(part.from, -1) });
    inside.push(part);
    next = addDays(part.to, 1);
  }
  if (next <= to) outside.push({ from: next, to });
  return { inside, outside };
}

/**
 * Coverage problems of one account for one year. `historyDays`: how far back the API still returns trades today.
 * `activeFrom`: first day the account had any money in it.
 */
export function coverageProblems(year: number, covered: readonly DayRange[], today: string, historyDays: number | null, activeFrom?: string): { covered: DayRange[]; problems: SourceProblem[] } {
  const from = max(`${year}-01-01`, activeFrom ?? BEGINNING);
  const to = min(`${year}-12-31`, addDays(today, -1));
  if (from > to) return { covered: [], problems: [] };
  const { inside, outside } = splitByCoverage(from, to, covered);

  const problems: SourceProblem[] = [];
  const lastCovered = covered.at(-1)?.to ?? '';
  const missing = outside.filter((r) => r.from <= lastCovered);
  const sinceLastSync = outside.find((r) => r.from > lastCovered);
  // A new sync only helps for the days the API still returns; the older ones are already lost.
  const reachable = { from: historyDays === null ? BEGINNING : addDays(today, 1 - historyDays), to: today };
  const next = sinceLastSync && splitByCoverage(sinceLastSync.from, sinceLastSync.to, [reachable]);
  missing.push(...(next?.outside ?? []));
  const tail = next?.inside[0];
  if (missing.length > 0) problems.push({ code: 'TRADES_NOT_COVERED', ranges: missing });
  if (tail && (to === `${year}-12-31` || length(tail) > OUTDATED_AFTER_DAYS)) problems.push({ code: 'SYNC_OUTDATED', range: tail });
  return { covered: inside, problems };
}

export class CompletenessService {
  private readonly assets = new AssetQualifier();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly today: () => string = () => warsawLocalDate(new Date().toISOString()),
  ) {}

  async get(userId: string, taxYear: number): Promise<CompletenessView> {
    const [accounts, review] = await Promise.all([
      this.prisma.exchangeAccount.findMany({
        where: { userId, source: { in: Object.keys(TRADE_HISTORY) as (keyof typeof TRADE_HISTORY)[] } },
        include: { syncRuns: { where: { origin: 'API', status: { in: ['SUCCEEDED', 'PARTIAL', 'FAILED'] } }, orderBy: { startedAt: 'asc' } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.review(userId, taxYear),
    ]);
    const sources = accounts.map((a) => this.source(a, taxYear));
    return { taxYear, sourcesComplete: sources.every((s) => s.problems.length === 0), sources, ...review };
  }

  private source(
    account: { id: string; label: string; source: string; syncRuns: { status: string; periodFrom: Date | null; periodTo: Date | null; finishedAt: Date | null; errorCode: string | null; stats: unknown }[] },
    taxYear: number,
  ): SourceCompleteness {
    const history = TRADE_HISTORY[account.source as keyof typeof TRADE_HISTORY];
    const statsOf = (run: { stats: unknown }) => (run.stats ?? {}) as Partial<SyncStats>;
    // Only a run that downloaded every dataset has a periodTo.
    const completed = account.syncRuns.filter((r): r is typeof r & { periodTo: Date } => r.status !== 'FAILED' && r.periodTo !== null);
    const latest = account.syncRuns.at(-1);
    const lastWithData = account.syncRuns.filter((r) => r.status !== 'FAILED').at(-1);
    const view = { accountId: account.id, label: account.label, source: account.source, lastSyncAt: lastWithData?.finishedAt?.toISOString() ?? null };

    const problems: SourceProblem[] = [];
    if (latest?.status === 'FAILED') problems.push({ code: 'LAST_SYNC_FAILED', errorCode: latest.errorCode });
    else if (latest && latest.periodTo === null) problems.push({ code: 'LAST_SYNC_INCOMPLETE' });
    if (completed.length === 0) {
      if (problems.length === 0) problems.push({ code: 'NEVER_SYNCED' });
      return { ...view, covered: [], problems };
    }

    const { fundingDataset } = history;
    const firstFunding = fundingDataset
      ? completed.map((r) => statsOf(r).datasets?.[fundingDataset]?.from).filter((v): v is string => !!v).sort()[0]
      : undefined;
    const result = coverageProblems(taxYear, coveredDays(completed, history.days), this.today(), history.days, firstFunding && warsawLocalDate(firstFunding));
    problems.push(...result.problems);

    const last = statsOf(lastWithData!);
    // Runs made before `unmapped` existed only know about the records of that run.
    const unmapped = last.unmapped ?? Object.values(last.issues ?? {}).reduce((sum, n) => sum + n, 0);
    if (unmapped > 0) problems.push({ code: 'RECORDS_NOT_MAPPED', count: unmapped });
    return { ...view, covered: result.covered, problems };
  }

  private async review(userId: string, taxYear: number): Promise<Pick<CompletenessView, 'operationsToReview' | 'unknownAssets'>> {
    const event = { userId, id:{notIn:await duplicateIds(this.prisma,userId)}, status: 'ACTIVE' as const, localDate: { gte: new Date(`${taxYear}-01-01T00:00:00Z`), lte: new Date(`${taxYear}-12-31T00:00:00Z`) } };
    const current = { supersededAt: null, reviewStatus: 'NEEDS_REVIEW' as const, event };
    const [operationsToReview, unknown] = await Promise.all([
      this.prisma.classification.count({ where: current }),
      this.prisma.classification.findMany({ where: { ...current, ruleId: 'unknown-asset' }, select: { event: { select: { legs: { where: { role: { not: 'FEE' } }, select: { asset: true } } } } } }),
    ]);
    const counts = new Map<string, number>();
    for (const { event: e } of unknown) {
      for (const asset of new Set(e.legs.map((l) => l.asset))) if (this.assets.qualify(asset) === 'UNKNOWN') counts.set(asset, (counts.get(asset) ?? 0) + 1);
    }
    const unknownAssets = [...counts].map(([asset, operations]) => ({ asset, operations })).sort((a, b) => b.operations - a.operations || (a.asset < b.asset ? -1 : 1));
    return { operationsToReview, unknownAssets };
  }
}
