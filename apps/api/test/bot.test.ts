/** Bot behaviour against a fake Telegram Bot API (no network): grammY transformer captures outgoing calls. */
import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';

/** Random key-shaped string per run (no secret-looking literals in the repo). */
const fakeKey = (): string => `k1${randomBytes(18).toString('hex')}`;
import type { Update } from 'grammy/types';
import { formatPln, mainKeyboard } from '../src/bot/menu.js';
import type { SnapshotView } from '../src/tax/calculation.service.js';
import { createBot, INVALID_CODE_REPLY, KEY_WARNING, LINKED_REPLY, looksLikeSecret, NEUTRAL_REPLY, type BotDeps } from '../src/bot/bot.js';

const BOT_INFO = { id: 1, is_bot: true as const, first_name: 'Finoryt', username: 'finoryt_test_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false };

function harness(linkedIds: Set<number>, validCode = 'valid-code-0123456789') {
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  const deps: BotDeps = {
    links: {
      consume: async (code, tg) => {
        if (code !== validCode) return { status: 'invalid' };
        linkedIds.add(Number(tg));
        return { status: 'linked', userId: 'u-1' };
      },
      userFor: async (tg) => (linkedIds.has(Number(tg)) ? 'u-1' : null),
      unlinkTelegram: async (tg) => linkedIds.delete(Number(tg)),
    },
    services: fakeServices(),
  };
  const bot = createBot('123456:TEST-TOKEN-synthetic-not-real-0000', deps, { botInfo: BOT_INFO });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true } as never;
  });
  let updateId = 0;
  const send = (fromId: number, text: string, chatType: 'private' | 'group' = 'private') => {
    const entities = text.startsWith('/') ? [{ type: 'bot_command' as const, offset: 0, length: text.split(' ')[0]!.length }] : undefined;
    const update: Update = {
      update_id: ++updateId,
      message: { message_id: updateId, date: 0, chat: chatType === 'private' ? { id: fromId, type: 'private', first_name: 'U' } : { id: -100, type: 'group', title: 'g' }, from: { id: fromId, is_bot: false, first_name: 'U' }, text, ...(entities && { entities }) },
    } as Update;
    return bot.handleUpdate(update);
  };
  const press = (fromId: number, data: string) =>
    bot.handleUpdate({
      update_id: ++updateId,
      callback_query: { id: String(updateId), chat_instance: 'c', data, from: { id: fromId, is_bot: false, first_name: 'U' }, message: { message_id: 1, date: 0, chat: { id: fromId, type: 'private', first_name: 'U' }, text: 'menu' } },
    } as Update);
  const replies = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text);
  const lastText = () => calls.filter((c) => c.method === 'sendMessage' || c.method === 'editMessageText').at(-1)?.payload.text as string;
  return { send, press, calls, replies, lastText, services: deps.services as ReturnType<typeof fakeServices> };
}

/** In-memory services with a synthetic 2026 snapshot. */
function fakeServices() {
  const state = { prefs: { showAmounts: false, locale: 'pl' as 'pl' | 'en', taxYear: 2026, remindersEnabled: true }, recalcs: 0, synced: [] as string[] };
  const snapshot: SnapshotView = {
    id: 's-1', taxYear: 2026, status: 'PRELIMINARY', ruleSetId: 'PL-2026-v1', engineVersion: '0.1.0', inputHash: 'h', createdAt: '2026-11-30T10:00:00.000Z', stale: false, warnings: [],
    result: {
      fields: { revenue: '4850.00', costsYear: '4200.00', costsPrior: '0.00', income: '650.00', excessCosts: '0.00', taxBase: '650', rate: '0.19', tax: '123.50', foreignTax: '0.00', taxDue: '124' },
      fieldNumbers: { revenue: null, costsYear: null, costsPrior: null, income: null, excessCosts: null, taxBase: null, rate: null, tax: null, foreignTax: null, taxDue: null },
      labelsPl: { revenue: 'Przychód', costsYear: 'Koszty uzyskania przychodów', costsPrior: 'Koszty z lat ubiegłych', income: 'Dochód', excessCosts: 'Koszty niepotrącone', taxBase: 'Podstawa', rate: 'Stawka', tax: 'Podatek', foreignTax: 'Podatek za granicą', taxDue: 'Podatek należny' },
    } as never,
  };
  return {
    state,
    prefs: async () => ({ ...state.prefs }),
    updatePrefs: async (_tg: bigint, patch: Partial<typeof state.prefs>) => Object.assign(state.prefs, patch),
    summary: async () => snapshot,
    recalculate: async () => (state.recalcs++, snapshot),
    reviewCount: async () => 3,
    accounts: async () => [{ id: 'a-1', label: 'OKX', source: 'OKX_EU', hasCredential: true, lastRun: { status: 'SUCCEEDED', finishedAt: '2026-11-30T09:00:00.000Z', errorCode: null } }],
    sync: async (_u: string, id: string) => (state.synced.push(id), { ok: true as const }),
  };
}

describe('bot menu', () => {
  it('shows the PIT-38 summary with amounts hidden by default', async () => {
    const h = harness(new Set([42]));
    await h.send(42, '/start');
    const text = h.lastText();
    expect(text).toContain('PIT-38');
    expect(text).toContain('Przychód: •••');
    expect(text).toContain('Do sprawdzenia: 3');
    expect(text).not.toMatch(/4\s?850|650|123/);
  });

  it('settings: show amounts (Polish formatting), switch language and year', async () => {
    const h = harness(new Set([42]));
    await h.press(42, 'set:amounts:1');
    await h.press(42, 'pit');
    expect(h.lastText()).toContain('Przychód: 4 850,00 zł');
    expect(h.lastText()).toContain('Podatek należny: 124 zł');
    await h.press(42, 'set:lang:en');
    await h.press(42, 'set:year:2025');
    await h.press(42, 'set:year:1999'); // ignored
    expect(h.services.state.prefs).toEqual({ showAmounts: true, locale: 'en', taxYear: 2025, remindersEnabled: true });
    await h.press(42, 'pit');
    expect(h.lastText()).toContain('To review: 3');
  });

  it('recalculate and sync from buttons', async () => {
    const h = harness(new Set([42]));
    await h.press(42, 'calc');
    expect(h.services.state.recalcs).toBe(1);
    await h.press(42, 'acc');
    expect(h.lastText()).toContain('OKX (OKX_EU)');
    await h.press(42, 'sync:a-1');
    expect(h.services.state.synced).toEqual(['a-1']);
  });

  it('buttons do nothing for unlinked users', async () => {
    const h = harness(new Set());
    await h.press(42, 'calc');
    expect(h.services.state.recalcs).toBe(0);
    expect(h.calls.map((c) => c.method)).toEqual(['answerCallbackQuery']);
  });
});

describe('Mini App buttons', () => {
  it('appear only for an https URL', () => {
    const buttons = (url?: string) => mainKeyboard('pl', url).inline_keyboard.flat();
    expect(buttons('https://tax.example.test').filter((b) => 'web_app' in b).map((b) => (b as { web_app: { url: string } }).web_app.url)).toEqual(['https://tax.example.test', 'https://tax.example.test/review']);
    expect(buttons('http://localhost:3000').some((b) => 'web_app' in b)).toBe(false);
    expect(buttons().some((b) => 'web_app' in b)).toBe(false);
  });
});

describe('formatPln', () => {
  it('formats without floats', () => {
    expect(formatPln('1234567.5', 'pl')).toBe('1 234 567,50 zł');
    expect(formatPln('1234567.5', 'en')).toBe('1,234,567.50 zł');
    expect(formatPln('124', 'pl')).toBe('124 zł');
  });
});

describe('Telegram bot', () => {
  it('unlinked users only get a neutral reply', async () => {
    const h = harness(new Set());
    await h.send(42, '/start');
    await h.send(42, 'hello');
    await h.send(42, '/unlink');
    expect(h.replies()).toEqual([NEUTRAL_REPLY, NEUTRAL_REPLY, NEUTRAL_REPLY]);
  });

  it('links with /start <code> deep link and rejects bad codes', async () => {
    const linked = new Set<number>();
    const h = harness(linked);
    await h.send(42, '/start wrong-code-0000000000');
    await h.send(42, '/start valid-code-0123456789');
    expect(h.replies()).toEqual([INVALID_CODE_REPLY, LINKED_REPLY]);
    expect(linked.has(42)).toBe(true);
  });

  it('unlink removes access', async () => {
    const linked = new Set([42]);
    const h = harness(linked);
    await h.send(42, '/unlink');
    await h.send(42, '/start');
    expect(linked.has(42)).toBe(false);
    expect(h.replies().at(-1)).toBe(NEUTRAL_REPLY);
  });

  it('ignores groups', async () => {
    const h = harness(new Set([42]));
    await h.send(42, '/start', 'group');
    expect(h.calls).toHaveLength(0);
  });

  it('deletes messages that look like API keys and warns', async () => {
    const h = harness(new Set([42]));
    await h.send(42, `my key is ${fakeKey()}`);
    expect(h.calls.map((c) => c.method)).toEqual(['deleteMessage', 'sendMessage']);
    expect(h.replies()).toEqual([KEY_WARNING]);
  });

  it('rate limits per Telegram user', async () => {
    const h = harness(new Set([42]));
    for (let i = 0; i < 25; i++) await h.send(42, 'hi');
    expect(h.replies()).toHaveLength(20);
  });

  it('secret heuristic', () => {
    expect(looksLikeSecret(fakeKey())).toBe(true);
    expect(looksLikeSecret('please sync my OKX account now')).toBe(false);
  });
});
