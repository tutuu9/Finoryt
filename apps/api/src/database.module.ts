import { Global, Inject, Injectable, Module, type DynamicModule, type OnModuleDestroy } from '@nestjs/common';
import { createPrismaClient, type PrismaClient } from '@finoryt/database';
import type { AppConfig } from './config.js';

export const PRISMA = Symbol('PRISMA');
export const APP_CONFIG = Symbol('APP_CONFIG');

/** Minimal surface used by health checks; lets tests substitute a fake without a database. */
export interface DatabasePing {
  ping(): Promise<void>;
}
export const DATABASE_PING = Symbol('DATABASE_PING');

@Injectable()
class PrismaLifecycle implements OnModuleDestroy {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}
  async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
  }
}

/** Global: configuration and database access are available to every module. */
@Global()
@Module({})
export class DatabaseModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: PRISMA, useFactory: () => createPrismaClient(config.databaseUrl) },
        {
          provide: DATABASE_PING,
          inject: [PRISMA],
          useFactory: (prisma: PrismaClient): DatabasePing => ({
            ping: async () => {
              await prisma.$queryRaw`SELECT 1`;
            },
          }),
        },
        PrismaLifecycle,
      ],
      exports: [APP_CONFIG, PRISMA, DATABASE_PING],
    };
  }
}
