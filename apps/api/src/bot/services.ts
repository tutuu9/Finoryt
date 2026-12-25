/**
 * What the bot can read and do, built on the existing application services (no new business logic).
 */
import { duplicateIds } from '../finance/duplicates.js';
import { HttpException } from '@nestjs/common';
import type { PrismaClient } from '@finoryt/database';
import type { FetchLike } from '@finoryt/integrations';
import type { JobQueue } from '../jobs/job-queue.js';
import { SyncRunsService } from '../sync/sync.module.js';
import { CalculationService, type SnapshotView } from '../tax/calculation.service.js';

export interface Prefs {
  showAmounts: boolean;
  locale: 'pl' | 'en';
  taxYear: number;
  remindersEnabled: boolean;
}

export interface AccountStatus {
  id: string;
  label: string;
  source: string;
  hasCredential: boolean;
  lastRun: { status: string; finishedAt: string | null; errorCode: string | null } | null;
}

export interface BotServices {
  prefs(telegramUserId: bigint): Promise<Prefs>;
  updatePrefs(telegramUserId: bigint, patch: Partial<Prefs>): Promise<Prefs>;
  summary(userId: string, year: number): Promise<SnapshotView | null>;
  recalculate(userId: string, year: number): Promise<SnapshotView | { error: string }>;
  reviewCount(userId: string, year: number): Promise<number>;
  accounts(userId: string): Promise<AccountStatus[]>;
  sync(userId: string, accountId: string): Promise<{ ok: true } | { error: string }>;
}

export const defaultTaxYear = (now = new Date()): number => {
  // Until the filing deadline (30 April) users work on the previous year's return.
  const y = now.getUTCFullYear();
  return now.getUTCMonth() < 4 ? y - 1 : y;
};

const errorCode = (error: unknown): string => {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'object' && body && typeof (body as { code?: unknown }).code === 'string') return (body as { code: string }).code;
  }
  if (error && typeof (error as { code?: unknown }).code === 'string') return (error as { code: string }).code;
  return 'INTERNAL_ERROR';
};

export class PrismaBotServices implements BotServices {
  private readonly calc: CalculationService;
  private readonly runs: SyncRunsService;

  constructor(
    private readonly prisma: PrismaClient,
    queue: JobQueue,
    private readonly now: () => Date = () => new Date(),
    nbpFetch?: FetchLike,
  ) {
    this.calc = new CalculationService(prisma, nbpFetch);
    this.runs = new SyncRunsService(prisma, queue);
  }

  private async link(telegramUserId: bigint) {
    return this.prisma.telegramLink.findFirstOrThrow({ where: { telegramUserId, revokedAt: null } });
  }

  async prefs(telegramUserId: bigint): Promise<Prefs> {
    const l = await this.link(telegramUserId);
    return { showAmounts: l.showAmounts, locale: l.locale === 'en' ? 'en' : 'pl', taxYear: l.taxYear ?? defaultTaxYear(this.now()), remindersEnabled: l.remindersEnabled };
  }

  async updatePrefs(telegramUserId: bigint, patch: Partial<Prefs>): Promise<Prefs> {
    const l = await this.link(telegramUserId);
    await this.prisma.telegramLink.update({ where: { id: l.id }, data: patch });
    return this.prefs(telegramUserId);
  }

  summary(userId: string, year: number): Promise<SnapshotView | null> {
    return this.calc.latest(userId, year);
  }

  async recalculate(userId: string, year: number) {
    try {
      return await this.calc.calculate(userId, year);
    } catch (error) {
      return { error: errorCode(error) };
    }
  }

  async reviewCount(userId: string, year: number): Promise<number> {
    return this.prisma.classification.count({
      where: { supersededAt: null, reviewStatus: 'NEEDS_REVIEW', event: { userId, id:{notIn:await duplicateIds(this.prisma,userId)}, status: 'ACTIVE', localDate: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: new Date(`${year}-12-31T00:00:00Z`) } } },
    });
  }

  async accounts(userId: string): Promise<AccountStatus[]> {
    const rows = await this.prisma.exchangeAccount.findMany({
      where: { userId },
      include: { credential: true, syncRuns: { orderBy: { startedAt: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((a) => ({
      id: a.id,
      label: a.label,
      source: a.source,
      hasCredential: a.source !== 'TRADING_212' && !!a.credential && !a.credential.revokedAt,
      lastRun: a.syncRuns[0] ? { status: a.syncRuns[0].status, finishedAt: a.syncRuns[0].finishedAt?.toISOString() ?? null, errorCode: a.syncRuns[0].errorCode } : null,
    }));
  }

  async sync(userId: string, accountId: string) {
    try {
      await this.runs.start(userId, accountId); // ownership checked inside
      return { ok: true } as const;
    } catch (error) {
      return { error: errorCode(error) };
    }
  }
}
