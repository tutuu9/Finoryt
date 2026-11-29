import { Logger } from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { loadConfig } from '../config.js';
import { JOBS, registerJobs } from './jobs.js';

export const PGBOSS_SCHEMA = 'pgboss';

const logger = new Logger('Worker');
const config = loadConfig();
const boss = new PgBoss({ connectionString: config.databaseUrl, schema: PGBOSS_SCHEMA });
boss.on('error', (error: Error) => logger.error(`pg-boss: ${error.message}`));

await boss.start();
await registerJobs(boss);
logger.log(`Worker started with ${JOBS.length} queue(s): ${JOBS.map((j) => j.name).join(', ')}`);

const shutdown = async (signal: string): Promise<void> => {
  logger.log(`${signal} received, finishing active jobs…`);
  await boss.stop({ graceful: true, timeout: 30_000 });
  process.exitCode = 0;
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
