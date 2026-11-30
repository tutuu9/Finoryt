import { Controller, Delete, Get, HttpCode, Inject, Module, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PrismaClient } from '@finoryt/database';
import { APP_CONFIG, PRISMA } from '../database.module.js';
import type { AppConfig } from '../config.js';
import { CurrentUser } from '../auth/session.guard.js';
import type { SessionUser } from '../auth/auth.service.js';
import { TelegramLinkService } from './link.service.js';

@ApiTags('telegram')
@Controller('telegram')
export class TelegramController {
  private readonly links: TelegramLinkService;
  constructor(
    @Inject(PRISMA) prisma: PrismaClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.links = new TelegramLinkService(prisma);
  }

  @Post('link-code')
  @HttpCode(201)
  @ApiOperation({ summary: 'One-time code (10 min) to link a Telegram account: send /start <code> to the bot' })
  async linkCode(@CurrentUser() user: SessionUser) {
    const { code, expiresAt } = await this.links.createCode(user.id);
    const bot = this.config.telegramBotUsername;
    return { code, expiresAt: expiresAt.toISOString(), deepLink: bot ? `https://t.me/${bot}?start=${code}` : null };
  }

  @Get('link')
  status(@CurrentUser() user: SessionUser) {
    return this.links.status(user.id);
  }

  @Delete('link')
  @HttpCode(204)
  async unlink(@CurrentUser() user: SessionUser): Promise<void> {
    await this.links.unlinkUser(user.id);
  }
}

@Module({ controllers: [TelegramController] })
export class TelegramModule {}
