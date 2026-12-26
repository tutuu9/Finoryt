import { Logger } from '@nestjs/common';
import { createPrismaClient } from '@finoryt/database';
import { Api } from 'grammy';
import { PgBoss } from 'pg-boss';
import { CredentialCipher } from '../accounts/credential-cipher.js';
import { REMINDERS_JOB, ReminderService, type ReminderSender } from '../calendar/reminders.js';
import { loadConfig } from '../config.js';
import { PGBOSS_SCHEMA } from '../jobs/job-queue.js';
import { AUTO_SYNC_CRON, AUTO_SYNC_JOB, AutoSyncService } from '../sync/auto-sync.js';
import { SyncRunsService } from '../sync/sync.module.js';
import { createJobs, registerJobs } from './jobs.js';

const logger = new Logger('Worker');
const config = loadConfig();
const prisma = createPrismaClient(config.databaseUrl);

// Reminders go out through the Telegram bot when a token is configured (ADR-0011).
const telegram = config.telegramBotToken ? new Api(config.telegramBotToken) : null;
const sender: ReminderSender | null = telegram && { send: async (chatId, text) => void (await telegram.sendMessage(chatId.toString(), text)) };
const reminders = sender ? new ReminderService(prisma, sender) : undefined;

const boss = new PgBoss({ connectionString: config.databaseUrl, schema: PGBOSS_SCHEMA });
boss.on('error', (error: Error) => logger.error(`pg-boss: ${error.message}`));

const log = { info: (m: string) => logger.log(m), warn: (m: string) => logger.warn(m) };
const runs = new SyncRunsService(prisma, { send: (name, data, options) => boss.send(name, data, options ?? {}) });
const jobs = createJobs({ prisma, cipher: new CredentialCipher(config.credentialKeys), logger: log }, reminders, new AutoSyncService(prisma, runs, sender, log));

await boss.start();
await registerJobs(boss, jobs);
if (reminders) await boss.schedule(REMINDERS_JOB, '0 9 * * *', {}, { tz: 'Europe/Warsaw' });
await boss.schedule(AUTO_SYNC_JOB, AUTO_SYNC_CRON);
logger.log(`Worker started with ${jobs.length} queue(s): ${jobs.map((j) => j.name).join(', ')}${reminders ? ' (reminders daily 09:00 Europe/Warsaw)' : ''}`);

const shutdown = async (signal: string): Promise<void> => {
  logger.log(`${signal} received, finishing active jobs…`);
  await boss.stop({ graceful: true, timeout: 30_000 });
  await prisma.$disconnect();
  process.exitCode = 0;
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
