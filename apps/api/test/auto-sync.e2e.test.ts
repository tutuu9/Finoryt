/** Scheduled sync (#50) on a real PostgreSQL. Skipped without Docker locally; mandatory in CI. */
import { MexcClient } from '@finoryt/integrations';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CREDENTIAL_CIPHER, type AccountView } from '../src/accounts/accounts.module.js';
import type { CredentialCipher } from '../src/accounts/credential-cipher.js';
import { JOB_QUEUE, type JobQueue } from '../src/jobs/job-queue.js';
import { AUTO_SYNC_JOB, AutoSyncService } from '../src/sync/auto-sync.js';
import { SyncRunsService } from '../src/sync/sync.module.js';
import { SYNC_JOB, SyncService, type SyncJobData } from '../src/sync/sync.service.js';
import { TelegramLinkService } from '../src/telegram/link.service.js';
import { fakeMexcFetch } from './fake-mexc.js';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

describe.skipIf(!dockerAvailable)('automatic sync', { timeout: 180_000 }, () => {
  let h: Harness;
  let mexc: string;
  let autoSync: AutoSyncService;
  const exchange = fakeMexcFetch();
  const jobs: { data: SyncJobData; options: object | undefined }[] = [];
  const sent: { to: bigint; text: string }[] = [];
  let telegramDown = false;

  const view = async (id: string): Promise<AccountView> => (await h.agent.get('/api/v1/accounts').expect(200)).body.find((a: AccountView) => a.id === id);
  const saveKey = (id: string) => h.agent.put(`/api/v1/accounts/${id}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'readonly-mexc-synthetic', apiSecret: 'synthetic-mexc-secret' }).expect(200);
  const setAutoSync = (id: string, enabled: boolean) => h.agent.patch(`/api/v1/accounts/${id}`).set('Origin', TEST_ORIGIN).send({ autoSync: enabled }).expect(200);

  /** Moves everything that has happened to the MEXC account into the past. */
  const pass = async (hours: number): Promise<void> => {
    await h.prisma.$executeRaw`UPDATE "SyncRun" SET "startedAt" = "startedAt" - ${hours} * interval '1 hour', "finishedAt" = "finishedAt" - ${hours} * interval '1 hour', "periodTo" = "periodTo" - ${hours} * interval '1 hour' WHERE "accountId" = ${mexc}::uuid`;
    await h.prisma.$executeRaw`UPDATE "Credential" SET "createdAt" = "createdAt" - ${hours} * interval '1 hour' WHERE "accountId" = ${mexc}::uuid`;
  };
  /** Does the worker's part for the queued job. */
  const work = async (): Promise<string> => {
    const service = new SyncService({
      prisma: h.prisma,
      cipher: h.app.get<CredentialCipher>(CREDENTIAL_CIPHER),
      mexcClient: (c) => new MexcClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret }, fetch: exchange.fetch, sleep: async () => undefined }),
    });
    const outcome = await service.run(jobs.at(-1)!.data);
    return outcome.errorCode ?? outcome.status;
  };

  beforeAll(async () => {
    h = await startHarness();
    const links = new TelegramLinkService(h.prisma);
    await links.consume((await links.createCode(h.userId)).code, 8001n);
    const other = await h.createUser('auto-sync-other@example.test', 'synthetic other password 5');
    await links.consume((await links.createCode(other)).code, 8002n);

    const runs = new SyncRunsService(h.prisma, { send: async (name, data, options) => (expect(name).toBe(SYNC_JOB), jobs.push({ data: data as SyncJobData, options }), 'job') });
    autoSync = new AutoSyncService(h.prisma, runs, {
      send: async (to, text) => {
        if (telegramDown) throw new Error('telegram down');
        sent.push({ to, text });
      },
    });
    mexc = (await h.agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source: 'MEXC', label: 'Synthetic MEXC' }).expect(201)).body.id;
  }, 180_000);
  afterAll(() => h?.stop());

  it('skips accounts without a key, synced recently or with a key saved just now', async () => {
    expect((await view(mexc)).autoSync).toBeNull();
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 0 });
    await saveKey(mexc);
    expect((await view(mexc)).autoSync).toEqual({ enabled: true, intervalDays: 1, paused: false });
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 0 });
  });

  it('offers no schedule for a source that is only read on request', async () => {
    const { id } = (await h.agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source: 'TRADING_212', label: 'Synthetic broker' }).expect(201)).body;
    await saveKey(id);
    expect(await view(id)).toMatchObject({ source: 'TRADING_212', autoSync: null, credential: { maskedKey: expect.any(String) } });
  });

  it('skips accounts whose automatic sync is turned off by their owner', async () => {
    await pass(2);
    expect((await setAutoSync(mexc, false)).body.autoSync.enabled).toBe(false);
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 0 });

    const other = await h.signIn('auto-sync-other@example.test', 'synthetic other password 5');
    await other.patch(`/api/v1/accounts/${mexc}`).set('Origin', TEST_ORIGIN).send({ autoSync: true }).expect(404);
    await h.agent.patch(`/api/v1/accounts/${mexc}`).set('Origin', TEST_ORIGIN).send({ autoSync: 'yes' }).expect(400);
    expect((await view(mexc)).autoSync?.enabled).toBe(false);

    await setAutoSync(mexc, true);
    expect(await h.prisma.auditLog.count({ where: { userId: h.userId, action: 'account.updated', entityId: mexc } })).toBe(2);
  });

  it('never overlaps: parallel ticks and the user get one run', async () => {
    const ticks = await Promise.all([autoSync.tick(), autoSync.tick(), autoSync.tick()]);
    expect(ticks.reduce((sum, t) => sum + t.queued, 0)).toBe(1);
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 0 });
    await h.agent.post(`/api/v1/accounts/${mexc}/sync`).set('Origin', TEST_ORIGIN).expect(409);

    const runs = await h.prisma.syncRun.findMany({ where: { accountId: mexc } });
    expect(runs).toMatchObject([{ status: 'QUEUED', trigger: 'SCHEDULE' }]);
    expect(jobs).toMatchObject([{ data: { userId: h.userId, accountId: mexc, syncRunId: runs[0]!.id }, options: { singletonKey: mexc, retryLimit: 2, retryBackoff: true } }]);
    expect(await h.prisma.auditLog.count({ where: { action: 'sync.requested', entityId: mexc, actor: 'scheduler' } })).toBe(1);
    expect(await work()).toBe('PARTIAL'); // the fixture has malformed records on purpose
  });

  it('syncs MEXC again a day later', async () => {
    await pass(23);
    expect((await autoSync.tick()).queued).toBe(0);
    await pass(2);
    expect((await autoSync.tick()).queued).toBe(1);
  });

  it('a rejected key is reported once and then no longer tried', async () => {
    exchange.state.rejectKey = true;
    expect(await work()).toBe('KEY_REJECTED');

    telegramDown = true;
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 0 });
    telegramDown = false;
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 1 }); // the failed message is sent again
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(8001n);
    expect(sent[0]!.text).toContain('Synthetic MEXC');
    expect(sent[0]!.text).not.toMatch(/readonly-mexc|synthetic-mexc-secret|10072/);

    await pass(2);
    expect(await autoSync.tick()).toEqual({ queued: 1, notified: 0 });
    expect((await view(mexc)).autoSync?.paused).toBe(false);
    expect(await work()).toBe('KEY_REJECTED');
    expect((await view(mexc)).autoSync?.paused).toBe(true);
    await pass(24 * 10);
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 0 });
    expect(sent).toHaveLength(1);
  });

  it('continues with a new key and reports the next series of failures once', async () => {
    exchange.state.rejectKey = false;
    await saveKey(mexc);
    expect((await view(mexc)).autoSync?.paused).toBe(false);
    expect((await autoSync.tick()).queued).toBe(1);
    expect(await work()).toBe('PARTIAL');

    const fail = async (status: 'FAILED' | 'PARTIAL') => {
      await pass(26);
      await h.prisma.syncRun.create({ data: { userId: h.userId, accountId: mexc, origin: 'API', trigger: 'SCHEDULE', adapterVersion: 'x', status, finishedAt: new Date(), ...(status === 'FAILED' && { errorCode: 'EXCHANGE_ERROR' }) } });
      return (await autoSync.tick()).notified;
    };
    expect(await fail('FAILED')).toBe(1);
    expect(await fail('FAILED')).toBe(0);
    expect(await fail('PARTIAL')).toBe(1); // another reason
    expect(await fail('FAILED')).toBe(0);
    expect(sent.slice(1).every((m) => m.to === 8001n)).toBe(true);
  });

  it('does not report a failure the user has just seen, or one of a turned off account', async () => {
    const add = (trigger: 'USER' | 'SCHEDULE', startedAt = new Date()) =>
      h.prisma.syncRun.create({ data: { userId: h.userId, accountId: mexc, origin: 'API', trigger, adapterVersion: 'x', status: 'FAILED', errorCode: 'KEY_NOT_READ_ONLY', startedAt, finishedAt: startedAt } });
    await add('USER');
    expect((await autoSync.tick()).notified).toBe(0);
    await add('SCHEDULE');
    await setAutoSync(mexc, false);
    expect(await autoSync.tick()).toEqual({ queued: 0, notified: 0 });
  });

  it('runs as a background job: a due account is synced by the worker', async () => {
    await h.prisma.$executeRaw`UPDATE "SyncRun" SET "startedAt" = "startedAt" - interval '8 days', "finishedAt" = "finishedAt" - interval '8 days', "periodTo" = "periodTo" - interval '8 days' WHERE "accountId" = ${h.accountId}::uuid`;
    await h.app.get<JobQueue>(JOB_QUEUE).send(AUTO_SYNC_JOB, {});
    const scheduled = () => h.prisma.syncRun.findFirst({ where: { accountId: h.accountId, trigger: 'SCHEDULE' } });
    await expect.poll(async () => (await scheduled())?.status, { timeout: 30_000, interval: 250 }).toMatch(/^(SUCCEEDED|PARTIAL)$/);
    expect((await scheduled())?.periodTo).not.toBeNull();
  });
});
