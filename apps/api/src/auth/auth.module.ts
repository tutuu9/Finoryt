import { Controller, Get, Global, Inject, Module, type DynamicModule, type OnModuleDestroy } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import pg from 'pg';
import type { AppConfig } from '../config.js';
import { createAuth, type FinorytAuth } from './auth.factory.js';
import { AUTH, AuthService, type SessionUser } from './auth.service.js';
import { CurrentUser, SessionGuard } from './session.guard.js';
import { SetupController, SetupTokenService } from './setup.js';

const AUTH_POOL = Symbol('AUTH_POOL');

@ApiTags('auth')
@Controller('me')
export class MeController {
  @Get()
  @ApiOperation({ summary: 'The signed-in user' })
  me(@CurrentUser() user: SessionUser): SessionUser {
    return user;
  }
}

class PoolCloser implements OnModuleDestroy {
  constructor(@Inject(AUTH_POOL) private readonly pool: pg.Pool) {}
  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({})
export class AuthModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AuthModule,
      controllers: [SetupController, MeController],
      providers: [
        { provide: AUTH_POOL, useFactory: () => new pg.Pool({ connectionString: config.databaseUrl, max: 5 }) },
        { provide: AUTH, inject: [AUTH_POOL], useFactory: (pool: pg.Pool): FinorytAuth => createAuth(config, pool) },
        PoolCloser,
        AuthService,
        SetupTokenService,
        { provide: APP_GUARD, useClass: SessionGuard },
      ],
      exports: [AUTH, AuthService, SetupTokenService],
    };
  }
}
