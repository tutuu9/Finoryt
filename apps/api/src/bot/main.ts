import { Logger } from '@nestjs/common';
import { createPrismaClient } from '@finoryt/database';
import { loadConfig } from '../config.js';
import { TelegramLinkService } from '../telegram/link.service.js';
import { createBot } from './bot.js';

const logger = new Logger('Bot');
const config = loadConfig();
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token || !/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) {
  logger.error('TELEGRAM_BOT_TOKEN is missing or malformed'); // value never printed
  process.exit(1);
}
const prisma = createPrismaClient(config.databaseUrl);
const bot = createBot(token, { links: new TelegramLinkService(prisma) });

const stop = async (): Promise<void> => {
  await bot.stop();
  await prisma.$disconnect();
};
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());

// Long polling: outbound only, no public port needed (ADR-0011).
await bot.start({ onStart: (me) => logger.log(`Bot @${me.username} started (long polling)`), allowed_updates: ['message'] });
