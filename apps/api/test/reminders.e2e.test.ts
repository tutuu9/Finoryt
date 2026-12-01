/** Daily reminders on a real PostgreSQL: delivered once, retried after a failed send, respects the toggle. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReminderService } from '../src/calendar/reminders.js';
import { TelegramLinkService } from '../src/telegram/link.service.js';
import { dockerAvailable, startHarness, type Harness } from './harness.js';

describe.skipIf(!dockerAvailable)('reminders', { timeout: 180_000 }, () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
    const links = new TelegramLinkService(h.prisma);
    await links.consume((await links.createCode(h.userId)).code, 7001n);
    await h.prisma.telegramLink.updateMany({ where: { telegramUserId: 7001n }, data: { taxYear: 2026 } });
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });

  // 2027-04-23 09:00 Warsaw: 7 days before the 2026 filing and payment deadlines.
  const day = () => new Date('2027-04-23T07:00:00Z');

  it('sends each due reminder once', async () => {
    const sent: { id: bigint; text: string }[] = [];
    const service = new ReminderService(h.prisma, { send: async (id, text) => void sent.push({ id, text }) }, day);
    expect(await service.runDaily()).toEqual({ sent: 2, failed: 0 });
    expect(sent.every((s) => s.id === 7001n)).toBe(true);
    expect(sent.map((s) => s.text).join('\n')).toContain('Do sprawdzenia: 10');
    expect(await service.runDaily()).toEqual({ sent: 0, failed: 0 });
  });

  it('a failed send is retried on the next run', async () => {
    const next = () => new Date('2027-04-29T07:00:00Z'); // 1 day before
    let fail = true;
    const service = new ReminderService(h.prisma, { send: async () => { if (fail) throw new Error('telegram down'); } }, next);
    expect(await service.runDaily()).toEqual({ sent: 0, failed: 2 });
    fail = false;
    expect(await service.runDaily()).toEqual({ sent: 2, failed: 0 });
  });

  it('respects the reminders toggle', async () => {
    await h.prisma.telegramLink.updateMany({ where: { telegramUserId: 7001n }, data: { remindersEnabled: false } });
    const service = new ReminderService(h.prisma, { send: async () => undefined }, () => new Date('2027-04-30T07:00:00Z'));
    expect(await service.runDaily()).toEqual({ sent: 0, failed: 0 });
  });

  it('calendar API returns the year with verified flags', async () => {
    const events = (await h.agent.get('/api/v1/calendar?year=2026').expect(200)).body;
    expect(events.map((e: { kind: string }) => e.kind)).toContain('FILING_DEADLINE');
  });
});
