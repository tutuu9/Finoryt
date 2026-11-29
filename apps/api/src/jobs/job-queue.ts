import { Global, Inject, Injectable, Logger, Module, type DynamicModule, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { PgBoss, type SendOptions } from 'pg-boss';
import type { AppConfig } from '../config.js';
import { APP_CONFIG } from '../database.module.js';

export const PGBOSS_SCHEMA = 'pgboss';
export const JOB_QUEUE = Symbol('JOB_QUEUE');

/** What the API needs from the queue: enqueue only. The worker process does the processing. */
export interface JobQueue {
  send(name: string, data: object, options?: SendOptions): Promise<string | null>;
}

/** pg-boss in "producer" mode: no supervision or cron scheduling inside the API process. */
@Injectable()
export class PgBossJobQueue implements JobQueue, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('JobQueue');
  private readonly boss: PgBoss;
  private readonly queues = new Set<string>();

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.boss = new PgBoss({ connectionString: config.databaseUrl, schema: PGBOSS_SCHEMA, supervise: false, schedule: false });
    this.boss.on('error', (error: Error) => this.logger.error(`pg-boss: ${error.message}`));
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss.stop({ graceful: false });
  }

  async send(name: string, data: object, options?: SendOptions): Promise<string | null> {
    if (!this.queues.has(name)) {
      await this.boss.createQueue(name);
      this.queues.add(name);
    }
    return this.boss.send(name, data, options ?? {});
  }
}

@Global()
@Module({})
export class JobsModule {
  static forRoot(): DynamicModule {
    return { module: JobsModule, providers: [{ provide: JOB_QUEUE, useClass: PgBossJobQueue }], exports: [JOB_QUEUE] };
  }
}
