/**
 * First-run setup: while the instance has no users, a one-time token is printed to the API log.
 * Whoever controls the server (and therefore the logs) can create the owner account with it.
 * The token lives only in memory, is compared in constant time, and is burned after use or after
 * too many wrong attempts (then a new token is printed).
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, Injectable, Logger, Post, type OnApplicationBootstrap } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AuthService, type SessionUser } from './auth.service.js';
import { Public } from './session.guard.js';

const MAX_ATTEMPTS = 10;

@Injectable()
export class SetupTokenService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Setup');
  private token: Buffer | null = null;
  private attempts = 0;

  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async onApplicationBootstrap(): Promise<void> {
    if ((await this.auth.userCount()) === 0) this.issue();
  }

  /** Exposed for tests only (the token is otherwise visible only in the log). */
  currentTokenForTests(): string | null {
    return this.token ? this.token.toString('base64url') : null;
  }

  /** True while the instance has no users and a setup token is waiting in the log. */
  async required(): Promise<boolean> {
    return this.token !== null && (await this.auth.userCount()) === 0;
  }

  private issue(): void {
    this.token = randomBytes(32);
    this.attempts = 0;
    this.logger.warn(`No users yet. Create the owner account with this one-time setup token: ${this.token.toString('base64url')}`);
  }

  async consume(candidate: string, create: () => Promise<SessionUser>): Promise<SessionUser> {
    if (!this.token || (await this.auth.userCount()) > 0) {
      this.token = null;
      throw new ForbiddenException({ code: 'SETUP_ALREADY_DONE', detail: 'The instance is already set up.' });
    }
    const given = Buffer.from(candidate, 'base64url');
    const ok = given.length === this.token.length && timingSafeEqual(given, this.token);
    if (!ok) {
      this.attempts++;
      if (this.attempts >= MAX_ATTEMPTS) this.issue();
      throw new ForbiddenException({ code: 'SETUP_TOKEN_INVALID', detail: 'Invalid setup token.' });
    }
    this.token = null; // burn before creating, so a concurrent request cannot reuse it
    return create();
  }
}

const SetupBody = z.object({
  token: z.string().min(1).max(200),
  email: z.email().max(254),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(12, 'password must be at least 12 characters').max(128),
});

@ApiTags('system')
@Controller('setup')
export class SetupController {
  constructor(
    @Inject(SetupTokenService) private readonly setup: SetupTokenService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Whether first-run setup is still needed (no users yet); reveals nothing else' })
  async status(): Promise<{ required: boolean }> {
    return { required: await this.setup.required() };
  }

  @Public()
  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Create the owner account with the one-time setup token from the server log' })
  async create(@Body() body: unknown): Promise<SessionUser> {
    const parsed = SetupBody.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', detail: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    const { token, ...user } = parsed.data;
    return this.setup.consume(token, () => this.auth.createUserWithPassword(user));
  }
}
