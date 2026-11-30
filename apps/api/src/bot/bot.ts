/**
 * Telegram chat bot core (ADR-0011, #54). Talks only to Telegram accounts linked to a Finoryt user.
 * No business logic here: linking via TelegramLinkService; menus/summary come in #56.
 */
import { Bot, type Context, type BotConfig } from 'grammy';
import type { TelegramLinkService } from '../telegram/link.service.js';
import { mainKeyboard, renderAccounts, renderSettings, renderSummary, t } from './menu.js';
import type { BotServices } from './services.js';

export const NEUTRAL_REPLY = 'This is a private Finoryt instance. / To prywatna instancja Finoryt.';
export const LINKED_REPLY = '✅ Telegram linked to your Finoryt account. / Konto Telegram połączone z Finoryt.';
export const INVALID_CODE_REPLY = 'The link code is invalid or expired. Create a new one in Finoryt. / Kod jest nieprawidłowy lub wygasł.';
export const KEY_WARNING =
  '⚠️ Never send API keys in this chat — chats with bots are stored on Telegram servers. Enter keys only in the Finoryt app, and rotate this key on the exchange. / Nigdy nie wysyłaj kluczy API w czacie.';

/** Looks like an API key/secret: one long token of base64/hex-ish characters without spaces. */
export function looksLikeSecret(text: string): boolean {
  return text.split(/\s+/).some((w) => w.length >= 24 && /^[A-Za-z0-9+/=_-]+$/.test(w) && /\d/.test(w) && /[A-Za-z]/.test(w));
}

class RateLimiter {
  private readonly hits = new Map<number, number[]>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}
  allow(id: number): boolean {
    const t = this.now();
    const recent = (this.hits.get(id) ?? []).filter((h) => t - h < this.windowMs);
    recent.push(t);
    this.hits.set(id, recent);
    return recent.length <= this.max;
  }
}

export interface BotDeps {
  links: Pick<TelegramLinkService, 'consume' | 'userFor' | 'unlinkTelegram'>;
  services: BotServices;
  /** Public https URL of the web app, opened as the Mini App. */
  miniAppUrl?: string | null;
  /** Tax years with a rule set (choice in Settings). */
  years?: number[];
  now?: () => number;
}

type FinorytContext = Context & { finorytUserId?: string | null };

export function createBot(token: string, deps: BotDeps, config?: BotConfig<FinorytContext>): Bot<FinorytContext> {
  const bot = new Bot<FinorytContext>(token, config);
  const limiter = new RateLimiter(20, 60_000, deps.now ?? Date.now);

  // Private chats only; per-user rate limit; resolve the linked Finoryt user.
  bot.use(async (ctx, next) => {
    const from = ctx.from;
    if (!from || from.is_bot || ctx.chat?.type !== 'private') return;
    if (!limiter.allow(from.id)) return;
    ctx.finorytUserId = await deps.links.userFor(BigInt(from.id));
    await next();
  });

  const link = async (ctx: FinorytContext, code: string) => {
    const result = await deps.links.consume(code.trim(), BigInt(ctx.from!.id));
    await ctx.reply(result.status === 'linked' ? LINKED_REPLY : INVALID_CODE_REPLY);
  };

  const years = deps.years ?? [2025, 2026];
  const tgId = (ctx: FinorytContext): bigint => BigInt(ctx.from!.id);

  const summaryView = async (ctx: FinorytContext) => {
    const prefs = await deps.services.prefs(tgId(ctx));
    const [snapshot, review] = await Promise.all([deps.services.summary(ctx.finorytUserId!, prefs.taxYear), deps.services.reviewCount(ctx.finorytUserId!, prefs.taxYear)]);
    return { text: renderSummary(prefs, snapshot, review), keyboard: mainKeyboard(prefs.locale, deps.miniAppUrl) };
  };

  /** Replace the menu message in place when coming from a button, otherwise send a new one. */
  const show = async (ctx: FinorytContext, view: { text: string; keyboard: ReturnType<typeof mainKeyboard> }) => {
    if (ctx.callbackQuery?.message) {
      await ctx.editMessageText(view.text, { reply_markup: view.keyboard }).catch(() => undefined); // "not modified" is fine
    } else {
      await ctx.reply(view.text, { reply_markup: view.keyboard });
    }
  };

  bot.command('start', async (ctx) => {
    const code = ctx.match?.trim();
    if (code) return link(ctx, code);
    if (!ctx.finorytUserId) return void (await ctx.reply(NEUTRAL_REPLY));
    await show(ctx, await summaryView(ctx));
  });

  bot.on('callback_query:data', async (ctx) => {
    if (!ctx.finorytUserId) return void (await ctx.answerCallbackQuery());
    const data = ctx.callbackQuery.data;
    const prefs = await deps.services.prefs(tgId(ctx));
    const l = prefs.locale;
    if (data === 'pit') {
      await show(ctx, await summaryView(ctx));
    } else if (data === 'calc') {
      const result = await deps.services.recalculate(ctx.finorytUserId, prefs.taxYear);
      if ('error' in result) await ctx.answerCallbackQuery({ text: `${t('error', l)}: ${result.error}` });
      await show(ctx, await summaryView(ctx));
    } else if (data === 'acc') {
      await show(ctx, renderAccounts(await deps.services.accounts(ctx.finorytUserId), l));
    } else if (data.startsWith('sync:')) {
      const result = await deps.services.sync(ctx.finorytUserId, data.slice(5));
      await ctx.answerCallbackQuery({ text: 'error' in result ? `${t('error', l)}: ${result.error}` : t('syncQueued', l) });
      await show(ctx, renderAccounts(await deps.services.accounts(ctx.finorytUserId), l));
    } else if (data === 'set') {
      await show(ctx, renderSettings(prefs, years));
    } else if (data.startsWith('set:')) {
      const [, key, value] = data.split(':');
      const patch =
        key === 'amounts' ? { showAmounts: value === '1' } : key === 'reminders' ? { remindersEnabled: value === '1' } : key === 'lang' && (value === 'pl' || value === 'en') ? { locale: value } : key === 'year' && years.includes(Number(value)) ? { taxYear: Number(value) } : null;
      const next = patch ? await deps.services.updatePrefs(tgId(ctx), patch as never) : prefs;
      await show(ctx, renderSettings(next, years));
    }
    await ctx.answerCallbackQuery().catch(() => undefined);
  });

  bot.command('link', async (ctx) => {
    const code = ctx.match?.trim();
    if (!code) return void (await ctx.reply(INVALID_CODE_REPLY));
    await link(ctx, code);
  });

  bot.command('unlink', async (ctx) => {
    if (!ctx.finorytUserId) return void (await ctx.reply(NEUTRAL_REPLY));
    await deps.links.unlinkTelegram(BigInt(ctx.from!.id));
    await ctx.reply('Telegram unlinked. / Konto Telegram odłączone.');
  });

  bot.on('message:text', async (ctx) => {
    if (!ctx.finorytUserId) return void (await ctx.reply(NEUTRAL_REPLY));
    if (looksLikeSecret(ctx.message.text)) {
      await ctx.deleteMessage().catch(() => undefined);
      await ctx.reply(KEY_WARNING);
      return;
    }
    await ctx.reply('Use /start for the menu. / Użyj /start.');
  });

  bot.catch((err) => {
    // Never log message contents (may contain secrets) — only the error type.
    console.error(`bot error: ${err.error instanceof Error ? err.error.name : 'unknown'}`);
  });
  return bot;
}
