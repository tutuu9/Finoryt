/** Telegram linking on a real PostgreSQL: single use, expiry, one active link per Telegram account, API. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TelegramLinkService } from '../src/telegram/link.service.js';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

describe.skipIf(!dockerAvailable)('Telegram linking', { timeout: 180_000 }, () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });

  it('API issues a code; the code links once and is stored only as a hash', async () => {
    const { code, expiresAt } = (await h.agent.post('/api/v1/telegram/link-code').set('Origin', TEST_ORIGIN).expect(201)).body;
    expect(code).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(new Date(expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
    expect(JSON.stringify(await h.prisma.telegramLinkCode.findMany())).not.toContain(code);

    const links = new TelegramLinkService(h.prisma);
    const results = await Promise.all([links.consume(code, 777n), links.consume(code, 778n)]);
    expect(results.filter((r) => r.status === 'linked')).toHaveLength(1);
    expect(await links.userFor(777n) ?? await links.userFor(778n)).toBe(h.userId);
    expect((await h.agent.get('/api/v1/telegram/link').expect(200)).body.linked).toBe(true);
    expect(await h.prisma.auditLog.count({ where: { action: 'telegram.linked' } })).toBe(1);
  });

  it('expired codes are rejected', async () => {
    const past = new TelegramLinkService(h.prisma, () => new Date(Date.now() - 11 * 60 * 1000));
    const { code } = await past.createCode(h.userId);
    expect(await new TelegramLinkService(h.prisma).consume(code, 900n)).toEqual({ status: 'invalid' });
  });

  it('a Telegram account linked to one user cannot be taken by another', async () => {
    const other = await h.createUser('tg-other@example.test', 'synthetic other password 7');
    const links = new TelegramLinkService(h.prisma);
    await links.consume((await links.createCode(h.userId)).code, 555n);
    expect(await links.consume((await links.createCode(other)).code, 555n)).toEqual({ status: 'already_linked_other' });
    expect(await links.userFor(555n)).toBe(h.userId);
  });

  it('unlinking via API revokes access', async () => {
    await h.agent.delete('/api/v1/telegram/link').set('Origin', TEST_ORIGIN).expect(204);
    const links = new TelegramLinkService(h.prisma);
    expect(await links.userFor(555n)).toBeNull();
    expect((await h.agent.get('/api/v1/telegram/link').expect(200)).body.linked).toBe(false);
  });
});
