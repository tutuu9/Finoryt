import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ProblemDetailsFilter } from './common/problem.filter.js';
import type { AppConfig } from './config.js';
import { DatabaseModule } from './database.module.js';
import { HealthController } from './health/health.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { AccountsModule } from './accounts/accounts.module.js';
import { JobsModule } from './jobs/job-queue.js';
import { SyncModule } from './sync/sync.module.js';
import { TaxModule } from './tax/tax.module.js';
import { EventsModule } from './events/events.module.js';
import { TelegramModule } from './telegram/telegram.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { CalendarModule } from './calendar/calendar.module.js';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [DatabaseModule.forRoot(config), JobsModule.forRoot(), AuthModule.forRoot(config), AccountsModule.forRoot(config), SyncModule, TaxModule.forRoot(), EventsModule, TelegramModule, CalendarModule, FinanceModule],
      controllers: [HealthController],
      providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
    };
  }
}
