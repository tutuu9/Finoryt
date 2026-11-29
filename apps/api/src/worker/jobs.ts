/**
 * Background job registry (ADR-0007: pg-boss on PostgreSQL). Every job payload carries `userId`
 * and handlers must re-check ownership before touching data (docs/security/threat-model.md).
 * Real jobs (sync, import, recalculation, export, reminders) are registered here as they land.
 */
import type { PgBoss } from 'pg-boss';

export interface JobDefinition<T extends object = object> {
  name: string;
  handle(data: T): Promise<unknown>;
}

/** Proves the worker loop end to end; used by health checks and tests. */
export const heartbeatJob: JobDefinition<{ sentAt: string }> = {
  name: 'system.heartbeat',
  async handle(data) {
    return { receivedAt: new Date().toISOString(), sentAt: data.sentAt };
  },
};

export const JOBS: readonly JobDefinition[] = [heartbeatJob as JobDefinition];

export async function registerJobs(boss: PgBoss, jobs: readonly JobDefinition[] = JOBS): Promise<void> {
  for (const job of jobs) {
    await boss.createQueue(job.name);
    await boss.work<object>(job.name, async (batch) => {
      const results = [];
      for (const item of batch) results.push(await job.handle(item.data));
      return results;
    });
  }
}
