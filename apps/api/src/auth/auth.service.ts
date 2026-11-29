import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@finoryt/database';
import { fromNodeHeaders } from 'better-auth/node';
import { hashPassword } from 'better-auth/crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { PRISMA } from '../database.module.js';
import type { FinorytAuth } from './auth.factory.js';

export const AUTH = Symbol('AUTH');

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(AUTH) private readonly auth: FinorytAuth,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  async sessionUser(headers: IncomingHttpHeaders): Promise<SessionUser | null> {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(headers) });
    if (!session) return null;
    return { id: session.user.id, email: session.user.email, name: session.user.name };
  }

  userCount(): Promise<number> {
    return this.prisma.user.count();
  }

  /**
   * Creates a user with an email/password login, bypassing the disabled public sign-up.
   * Used only by the first-run setup and by tests. The password hash format is Better Auth's own.
   */
  async createUserWithPassword(input: { email: string; password: string; name: string }): Promise<SessionUser> {
    const hash = await hashPassword(input.password);
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { email: input.email.toLowerCase(), name: input.name, emailVerified: false } });
      await tx.account.create({ data: { userId: created.id, accountId: created.id, providerId: 'credential', password: hash } });
      await tx.auditLog.create({ data: { userId: created.id, actor: 'system', action: 'user.created', entity: 'user', entityId: created.id } });
      return created;
    });
    return { id: user.id, email: user.email, name: user.name };
  }
}
