/** Bot behaviour against a fake Telegram Bot API (no network): grammY transformer captures outgoing calls. */
import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';

/** Random key-shaped string per run (no secret-looking literals in the repo). */
const fakeKey = (): string => `k1${randomBytes(18).toString('hex')}`;
import type { Update } from 'grammy/types';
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
  const replies = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text);
  return { send, calls, replies };
}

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
