/**
 * Better Auth instance (ADR-0008). Email + password only, public sign-up disabled: the owner account is
 * created through the one-time setup token (see setup.service.ts). Sessions live in PostgreSQL.
 */
import { betterAuth } from 'better-auth';
import pg from 'pg';
import type { AppConfig } from '../config.js';
import { telegramPlugin } from './telegram-plugin.js';

export function createAuth(config: AppConfig, pool: pg.Pool) {
  return betterAuth({
    appName: 'Finoryt',
    baseURL: config.publicUrl,
    basePath: '/api/auth',
    secret: config.authSecret,
    database: pool,
    trustedOrigins: config.trustedOrigins,
    user: { modelName: 'User' },
    session: {
      modelName: 'Session',
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily while active
    },
    account: { modelName: 'Account' },
    verification: { modelName: 'Verification' },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    rateLimit: {
      enabled: true, // also outside production
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
      },
    },
    advanced: {
      database: { generateId: 'uuid' },
      useSecureCookies: config.secureCookies,
      cookiePrefix: 'finoryt',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure: config.secureCookies },
    },
    telemetry: { enabled: false },
    plugins: config.telegramBotToken ? [telegramPlugin(config.telegramBotToken, pool)] : [],
  });
}

export type FinorytAuth = ReturnType<typeof createAuth>;
