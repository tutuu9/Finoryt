/**
 * Global guard: every route requires a valid session unless marked @Public().
 * State-changing requests must also come from a trusted Origin (CSRF defence in addition to
 * SameSite=Lax cookies); Better Auth applies the same origin check to its own /api/auth routes.
 */
import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { APP_CONFIG } from '../database.module.js';
import type { AppConfig } from '../config.js';
import { AuthService, type SessionUser } from './auth.service.js';

const PUBLIC = 'finoryt:public';
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC, true);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

type AuthedRequest = Request & { user?: SessionUser };

export function isTrustedOrigin(req: Request, trusted: readonly string[]): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string') return trusted.includes(origin);
  const referer = req.headers.referer;
  if (typeof referer === 'string') {
    try {
      return trusted.includes(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  return false;
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (!SAFE_METHODS.has(req.method) && !isTrustedOrigin(req, this.config.trustedOrigins)) {
      throw new ForbiddenException({ code: 'ORIGIN_NOT_TRUSTED', detail: 'Cross-site request rejected.' });
    }
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const user = await this.auth.sessionUser(req.headers);
    if (!user) throw new UnauthorizedException({ code: 'NOT_AUTHENTICATED', detail: 'Sign in first.' });
    req.user = user;
    return true;
  }
}

/** The signed-in user; only available on non-public routes. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): SessionUser => {
  const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
  if (!user) throw new UnauthorizedException({ code: 'NOT_AUTHENTICATED' });
  return user;
});
