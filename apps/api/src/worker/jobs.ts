/**
 * Background job registry (ADR-0007: pg-boss on PostgreSQL). Every job payload carries `userId`
 * and handlers re-check ownership before touching data (docs/security/threat-model.md).
 */
import type { PgBoss } from 'pg-boss';
import { REMINDERS_JOB, type ReminderService } from '../calendar/reminders.js';
import { AUTO_SYNC_JOB, type AutoSyncService } from '../sync/auto-sync.js';
import { SYNC_JOB, SyncService, type SyncDeps, type SyncJobData } from '../sync/sync.service.js';

export interface JobDefinition<T extends object = object> {
  name: string;
  handle(data: T): Promise<unknown>;
}

/** Proves the worker loop end to end; used by tests. */
export const heartbeatJob: JobDefinition<{ sentAt: string }> = {
  name: 'system.heartbeat',
  async handle(data) {
    return { receivedAt: new Date().toISOString(), sentAt: data.sentAt };
  },
};

export function syncJob(deps: SyncDeps): JobDefinition<SyncJobData> {
  const service = new SyncService(deps);
  return {
    name: SYNC_JOB,
    async handle(data) {
      if (typeof data?.userId !== 'string' || typeof data?.accountId !== 'string' || typeof data?.syncRunId !== 'string') {
        throw new Error('Invalid sync job payload');
      }
      return service.run({ userId: data.userId, accountId: data.accountId, syncRunId: data.syncRunId });
    },
  };
}

export function remindersJob(service: ReminderService): JobDefinition {
  return { name: REMINDERS_JOB, handle: () => service.runDaily() };
}

export function autoSyncJob(service: AutoSyncService): JobDefinition {
  return { name: AUTO_SYNC_JOB, handle: () => service.tick() };
}

export function createJobs(deps?: SyncDeps, reminders?: ReminderService, autoSync?: AutoSyncService): JobDefinition[] {
  const jobs: JobDefinition[] = [heartbeatJob as JobDefinition];
  if (deps) jobs.push(syncJob(deps) as JobDefinition);
  if (reminders) jobs.push(remindersJob(reminders));
  if (autoSync) jobs.push(autoSyncJob(autoSync));
  return jobs;
}

/** `pollingIntervalSeconds` defaults to 2 in pg-boss; tests poll more often. */
export async function registerJobs(boss: PgBoss, jobs: readonly JobDefinition[] = createJobs(), options: { pollingIntervalSeconds?: number } = {}): Promise<void> {
  for (const job of jobs) {
    await boss.createQueue(job.name);
    await boss.work<object>(job.name, options, async (batch) => {
      const results = [];
      for (const item of batch) results.push(await job.handle(item.data));
      return results;
    });
  }
}
