import { Logger } from '@nestjs/common';
import { createPrismaClient } from '@finoryt/database';
import { Api } from 'grammy';
import { PgBoss } from 'pg-boss';
import { CredentialCipher } from '../accounts/credential-cipher.js';
import { REMINDERS_JOB, ReminderService } from '../calendar/reminders.js';
import { loadConfig } from '../config.js';
import { PGBOSS_SCHEMA } from '../jobs/job-queue.js';
import { createJobs, registerJobs } from './jobs.js';

const logger = new Logger('Worker');
const config = loadConfig();
const prisma = createPrismaClient(config.databaseUrl);

// Reminders go out through the Telegram bot when a token is configured (ADR-0011).
const telegram = config.telegramBotToken ? new Api(config.telegramBotToken) : null;
const reminders = telegram
  ? new ReminderService(prisma, { send: async (chatId, text) => void (await telegram.sendMessage(chatId.toString(), text)) })
  : undefined;

const jobs = createJobs(
  { prisma, cipher: new CredentialCipher(config.credentialKeys), logger: { info: (m) => logger.log(m), warn: (m) => logger.warn(m) } },
  reminders,
);

const boss = new PgBoss({ connectionString: config.databaseUrl, schema: PGBOSS_SCHEMA });
boss.on('error', (error: Error) => logger.error(`pg-boss: ${error.message}`));

await boss.start();
await registerJobs(boss, jobs);
if (reminders) await boss.schedule(REMINDERS_JOB, '0 9 * * *', {}, { tz: 'Europe/Warsaw' });
logger.log(`Worker started with ${jobs.length} queue(s): ${jobs.map((j) => j.name).join(', ')}${reminders ? ' (reminders daily 09:00 Europe/Warsaw)' : ''}`);

const shutdown = async (signal: string): Promise<void> => {
  logger.log(`${signal} received, finishing active jobs…`);
  await boss.stop({ graceful: true, timeout: 30_000 });
  await prisma.$disconnect();
  process.exitCode = 0;
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
