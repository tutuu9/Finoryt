/** Bot services on a real PostgreSQL with synced synthetic OKX data (#56). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaBotServices } from '../src/bot/services.js';
import { JOB_QUEUE, type JobQueue } from '../src/jobs/job-queue.js';
import { TelegramLinkService } from '../src/telegram/link.service.js';
import { fakeNbpFetch } from './fake-nbp.js';
import { dockerAvailable, startHarness, type Harness } from './harness.js';

describe.skipIf(!dockerAvailable)('bot services', { timeout: 180_000 }, () => {
  let h: Harness;
  let services: PrismaBotServices;
  beforeAll(async () => {
    h = await startHarness();
    const links = new TelegramLinkService(h.prisma);
    await links.consume((await links.createCode(h.userId)).code, 901n);
    services = new PrismaBotServices(h.prisma, h.app.get<JobQueue>(JOB_QUEUE), () => new Date('2026-11-30T12:00:00Z'), fakeNbpFetch().fetch);
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });

  it('prefs default to hidden amounts, Polish, current year; updates persist', async () => {
    expect(await services.prefs(901n)).toEqual({ showAmounts: false, locale: 'pl', taxYear: 2026, remindersEnabled: true });
    expect(await services.updatePrefs(901n, { showAmounts: true, locale: 'en' })).toEqual({ showAmounts: true, locale: 'en', taxYear: 2026, remindersEnabled: true });
  });

  it('summary, recalculation and review count come from the real services', async () => {
    expect(await services.summary(h.userId, 2026)).toBeNull();
    const snap = await services.recalculate(h.userId, 2026);
    expect('error' in snap).toBe(false);
    expect((await services.summary(h.userId, 2026))?.result.fields?.revenue).toBe('2167.50');
    expect(await services.reviewCount(h.userId, 2026)).toBe(10);
    expect(await services.recalculate(h.userId, 2027)).toEqual({ error: 'UNSUPPORTED_YEAR' });
  });

  it('accounts show the last run; sync is queued or reports the error code', async () => {
    const [acc] = await services.accounts(h.userId);
    expect(acc).toMatchObject({ label: 'OKX', source: 'OKX_EU', hasCredential: true, lastRun: { status: 'PARTIAL' } });
    const result = await services.sync(h.userId, acc!.id);
    expect(['ok' in result ? 'ok' : result.error]).toEqual(expect.arrayContaining([expect.stringMatching(/^(ok|SYNC_ALREADY_RUNNING)$/)]));
    expect(await services.sync(h.userId, '00000000-0000-4000-8000-000000000000')).toEqual({ error: 'ACCOUNT_NOT_FOUND' });
  });
});
