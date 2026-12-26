import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@finoryt/database';
import { PRISMA } from '../database.module.js';
import { CurrentUser } from '../auth/session.guard.js';
import type { SessionUser } from '../auth/auth.service.js';
import { JOB_QUEUE, type JobQueue } from '../jobs/job-queue.js';
import { SYNC_JOB, SYNC_SOURCES, type SyncJobData, type SyncStats } from './sync.service.js';

/** A run that is still QUEUED/RUNNING after this long is considered dead (crashed worker). */
export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;
const SUPPORTED = SYNC_SOURCES;

export interface SyncRunView {
  id: string;
  status: string;
  origin: string;
  trigger: string;
  adapterVersion: string;
  startedAt: string;
  finishedAt: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  stats: Partial<SyncStats>;
}

export interface StartOptions {
  trigger?: 'USER' | 'SCHEDULE';
  delaySeconds?: number;
}

export interface CoverageView {
  lastSyncAt: string | null;
  datasets: { name: string; from: string | null; to: string | null; records: number; historyLimit: string }[];
  limitations: string[];
}

@Injectable()
export class SyncRunsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  private async ownedAccount(userId: string, accountId: string) {
    const account = await this.prisma.exchangeAccount.findFirst({ where: { id: accountId, userId }, include: { credential: true } });
    if (!account) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND' });
    return account;
  }

  private view(run: Awaited<ReturnType<PrismaClient['syncRun']['findFirstOrThrow']>>): SyncRunView {
    return {
      id: run.id,
      status: run.status,
      origin: run.origin,
      trigger: run.trigger,
      adapterVersion: run.adapterVersion,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      periodFrom: run.periodFrom?.toISOString() ?? null,
      periodTo: run.periodTo?.toISOString() ?? null,
      errorCode: run.errorCode,
      errorMessage: run.errorMessage,
      stats: (run.stats ?? {}) as Partial<SyncStats>,
    };
  }

  async start(userId: string, accountId: string, { trigger = 'USER', delaySeconds = 0 }: StartOptions = {}): Promise<SyncRunView> {
    const account = await this.ownedAccount(userId, accountId);
    if (!SUPPORTED.has(account.source)) {
      throw new UnprocessableEntityException({ code: 'SOURCE_SYNC_NOT_SUPPORTED', detail: `In-app sync for ${account.source} is not available yet.` });
    }
    if (!account.credential || account.credential.revokedAt) {
      throw new UnprocessableEntityException({ code: 'CREDENTIAL_NOT_FOUND', detail: 'Store read-only API credentials first.' });
    }
    // Release runs abandoned by a crashed worker so the account is not blocked forever.
    await this.prisma.syncRun.updateMany({
      where: { accountId, status: { in: ['QUEUED', 'RUNNING'] }, startedAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } },
      data: { status: 'FAILED', errorCode: 'STALE', errorMessage: 'The run did not finish in time and was released.', finishedAt: new Date() },
    });

    let run;
    try {
      run = await this.prisma.syncRun.create({ data: { userId, accountId, origin: 'API', trigger, adapterVersion: 'pending' } });
    } catch (error) {
      // Partial unique index SyncRun_one_active_per_account
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'SYNC_ALREADY_RUNNING', detail: 'A sync for this account is already queued or running.' });
      throw error;
    }

    const data: SyncJobData = { userId, accountId, syncRunId: run.id };
    try {
      await this.queue.send(SYNC_JOB, data, { singletonKey: accountId, retryLimit: 2, retryBackoff: true, retryDelay: 30, expireInSeconds: 3600, ...(delaySeconds > 0 && { startAfter: delaySeconds }) });
    } catch {
      await this.prisma.syncRun.update({ where: { id: run.id }, data: { status: 'FAILED', errorCode: 'ENQUEUE_FAILED', errorMessage: 'The job queue is not available.', finishedAt: new Date() } });
      throw new ServiceUnavailableException({ code: 'ENQUEUE_FAILED', detail: 'The job queue is not available.' });
    }
    await this.prisma.auditLog.create({ data: { userId, actor: trigger === 'USER' ? userId : 'scheduler', action: 'sync.requested', entity: 'exchangeAccount', entityId: accountId, after: { syncRunId: run.id } } });
    return this.view(run);
  }

  async list(userId: string, accountId: string): Promise<SyncRunView[]> {
    await this.ownedAccount(userId, accountId);
    const runs = await this.prisma.syncRun.findMany({ where: { accountId, userId }, orderBy: { startedAt: 'desc' }, take: 50 });
    return runs.map((r) => this.view(r));
  }

  async get(userId: string, runId: string): Promise<SyncRunView> {
    const run = await this.prisma.syncRun.findFirst({ where: { id: runId, userId } });
    if (!run) throw new NotFoundException({ code: 'SYNC_RUN_NOT_FOUND' });
    return this.view(run);
  }

  /** Covered period per dataset across completed runs, plus stored record counts and known limitations. */
  async coverage(userId: string, accountId: string): Promise<CoverageView> {
    await this.ownedAccount(userId, accountId);
    const runs = await this.prisma.syncRun.findMany({ where: { accountId, userId, status: { in: ['SUCCEEDED', 'PARTIAL'] } }, orderBy: { finishedAt: 'desc' } });
    const counts = await this.prisma.rawRecord.groupBy({ by: ['dataset'], where: { accountId, userId }, _count: { _all: true } });
    const datasets = new Map<string, { from: string | null; to: string | null; historyLimit: string }>();
    for (const run of runs) {
      for (const [name, d] of Object.entries((run.stats as Partial<SyncStats>)?.datasets ?? {})) {
        const prev = datasets.get(name);
        datasets.set(name, {
          from: [prev?.from, d.from].filter((v): v is string => !!v).sort()[0] ?? null,
          to: [prev?.to, d.to].filter((v): v is string => !!v).sort().at(-1) ?? null,
          historyLimit: d.historyLimit,
        });
      }
    }
    return {
      lastSyncAt: runs[0]?.finishedAt?.toISOString() ?? null,
      datasets: [...datasets].map(([name, d]) => ({ name, ...d, records: counts.find((c) => c.dataset === name)?._count._all ?? 0 })),
      limitations: (runs[0]?.stats as Partial<SyncStats> | undefined)?.warnings ?? [],
    };
  }
}

@ApiTags('sync')
@Controller()
export class SyncController {
  constructor(@Inject(SyncRunsService) private readonly runs: SyncRunsService) {}

  @Post('accounts/:id/sync')
  @HttpCode(202)
  @ApiOperation({ summary: 'Queue a read-only sync of the account (one active run per account)' })
  start(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<SyncRunView> {
    return this.runs.start(user.id, id);
  }

  @Get('accounts/:id/sync-runs')
  @ApiOperation({ summary: 'Sync run journal of the account' })
  list(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<SyncRunView[]> {
    return this.runs.list(user.id, id);
  }

  @Get('accounts/:id/coverage')
  @ApiOperation({ summary: 'Covered period per dataset and known source limitations' })
  coverage(@CurrentUser() user: SessionUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<CoverageView> {
    return this.runs.coverage(user.id, id);
  }

  @Get('sync-runs/:runId')
  get(@CurrentUser() user: SessionUser, @Param('runId', new ParseUUIDPipe()) runId: string): Promise<SyncRunView> {
    return this.runs.get(user.id, runId);
  }
}

@Module({ controllers: [SyncController], providers: [SyncRunsService] })
export class SyncModule {}
