import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { APP_CONFIG, DATABASE_PING, type DatabasePing } from '../database.module.js';
import type { AppConfig } from '../config.js';
import { Public } from '../auth/session.guard.js';

export interface HealthResponse {
  status: 'ok';
  database: 'ok';
  version: string;
}

@ApiTags('system')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DATABASE_PING) private readonly db: DatabasePing,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness and database connectivity' })
  @ApiOkResponse({ description: 'API and database are reachable' })
  @ApiServiceUnavailableResponse({ description: 'Database is unreachable (application/problem+json)' })
  async health(): Promise<HealthResponse> {
    try {
      await this.db.ping();
    } catch {
      // Connection details are not exposed.
      throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE', detail: 'The database is not reachable.' });
    }
    return { status: 'ok', database: 'ok', version: this.config.version };
  }
}
