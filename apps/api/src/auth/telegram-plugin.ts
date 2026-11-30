/**
 * Better Auth plugin: `POST /api/auth/sign-in/telegram {initData}` signs a linked Telegram user into the
 * web app opened as a Mini App (ADR-0011, #55). Creates a normal Better Auth session and cookie.
 */
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import type pg from 'pg';
import { validateInitData } from '../telegram/init-data.js';

export function telegramPlugin(botToken: string, pool: pg.Pool) {
  return {
    id: 'finoryt-telegram',
    endpoints: {
      signInTelegram: createAuthEndpoint('/sign-in/telegram', { method: 'POST' }, async (ctx) => {
        const initData = (ctx.body as { initData?: unknown } | undefined)?.initData;
        const result = validateInitData(typeof initData === 'string' ? initData : '', botToken);
        if (!result.ok) throw new APIError('UNAUTHORIZED', { message: 'Telegram sign-in failed.', code: `TELEGRAM_${result.reason}` });

        const { rows } = await pool.query<{ userId: string }>('SELECT "userId" FROM "TelegramLink" WHERE "telegramUserId" = $1 AND "revokedAt" IS NULL LIMIT 1', [result.telegramUserId.toString()]);
        const userId = rows[0]?.userId;
        if (!userId) throw new APIError('UNAUTHORIZED', { message: 'This Telegram account is not linked.', code: 'TELEGRAM_NOT_LINKED' });

        const user = await ctx.context.internalAdapter.findUserById(userId);
        if (!user) throw new APIError('UNAUTHORIZED', { message: 'User not found.', code: 'TELEGRAM_NOT_LINKED' });
        const session = await ctx.context.internalAdapter.createSession(userId);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ user: { id: user.id, email: user.email, name: user.name } });
      }),
    },
    rateLimit: [{ pathMatcher: (path: string) => path === '/sign-in/telegram', window: 60, max: 10 }],
  } satisfies BetterAuthPlugin;
}
