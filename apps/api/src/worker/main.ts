import { Logger } from '@nestjs/common';
import { createPrismaClient } from '@finoryt/database';
import { PgBoss } from 'pg-boss';
import { CredentialCipher } from '../accounts/credential-cipher.js';
import { loadConfig } from '../config.js';
import { PGBOSS_SCHEMA } from '../jobs/job-queue.js';
import { createJobs, registerJobs } from './jobs.js';

const logger = new Logger('Worker');
const config = loadConfig();
const prisma = createPrismaClient(config.databaseUrl);
const jobs = createJobs({
  prisma,
  cipher: new CredentialCipher(config.credentialKeys),
  logger: { info: (m) => logger.log(m), warn: (m) => logger.warn(m) },
});

const boss = new PgBoss({ connectionString: config.databaseUrl, schema: PGBOSS_SCHEMA });
boss.on('error', (error: Error) => logger.error(`pg-boss: ${error.message}`));

await boss.start();
await registerJobs(boss, jobs);
logger.log(`Worker started with ${jobs.length} queue(s): ${jobs.map((j) => j.name).join(', ')}`);

const shutdown = async (signal: string): Promise<void> => {
  logger.log(`${signal} received, finishing active jobs…`);
  await boss.stop({ graceful: true, timeout: 30_000 });
  await prisma.$disconnect();
  process.exitCode = 0;
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
