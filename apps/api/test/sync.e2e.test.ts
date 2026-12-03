/**
 * In-app sync end to end on a real PostgreSQL: API queues the job in pg-boss, a worker processes it
 * against a fake OKX API (synthetic fixture), data lands in the ledger tables. Skipped without Docker
 * locally; mandatory in CI.
 */
import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { getContainerRuntimeClient } from 'testcontainers';
import { OkxEuClient } from '@finoryt/integrations';
import { PgBoss } from 'pg-boss';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrationsForTests, createPrismaClient, type PrismaClient } from '@finoryt/database';
import { AppModule } from '../src/app.module.js';
import { CredentialCipher } from '../src/accounts/credential-cipher.js';
import { CREDENTIAL_VERIFIER } from '../src/accounts/credential-verifier.js';
import { AuthService } from '../src/auth/auth.service.js';
import { configureApp } from '../src/bootstrap.js';
import { PGBOSS_SCHEMA } from '../src/jobs/job-queue.js';
import { SyncService } from '../src/sync/sync.service.js';
import { createJobs, registerJobs } from '../src/worker/jobs.js';
import { fakeOkxFetch } from './fake-okx.js';
import { fakeNbpFetch } from './fake-nbp.js';
import { NBP_FETCH } from '../src/tax/tax.module.js';
import { TEST_ORIGIN, testConfig } from './helpers.js';

const dockerAvailable = await getContainerRuntimeClient().then(
  () => true,
  () => false,
);
if (!dockerAvailable && process.env.CI) throw new Error('Docker is required for integration tests in CI');

const USER = { email: 'sync-owner@example.test', name: 'Owner', password: 'synthetic sync password 1' };
const noSleep = async (): Promise<void> => undefined;

describe.skipIf(!dockerAvailable)('in-app sync', { timeout: 180_000 }, () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let worker: PgBoss;
  let agent: ReturnType<typeof request.agent>;
  let userId: string;
  let accountId: string;
  let cipher: CredentialCipher;
  const okx = fakeOkxFetch();
  const nbp = fakeNbpFetch();

  const waitForRun = async (runId: string): Promise<{ status: string; stats: Record<string, unknown>; errorCode: string | null }> => {
    for (let i = 0; i < 120; i++) {
      const run = await prisma.syncRun.findUniqueOrThrow({ where: { id: runId } });
      if (!['QUEUED', 'RUNNING'].includes(run.status)) return { status: run.status, stats: run.stats as Record<string, unknown>, errorCode: run.errorCode };
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('sync did not finish');
  };

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    const url = container.getConnectionUri();
    await applyMigrationsForTests(url);
    prisma = createPrismaClient(url);
    const config = testConfig(url);
    cipher = new CredentialCipher(config.credentialKeys);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
      .overrideProvider(CREDENTIAL_VERIFIER)
      .useValue({ verify: async () => ({ status: 'verified', permission: 'read_only' }) })
      .overrideProvider(NBP_FETCH)
      .useValue(nbp.fetch)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, bodyParser: false });
    await configureApp(app, config);
    await app.init();

    worker = new PgBoss({ connectionString: url, schema: PGBOSS_SCHEMA });
    await worker.start();
    await registerJobs(worker, createJobs({ prisma, cipher, okxClient: (c) => new OkxEuClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret, passphrase: c.passphrase ?? '' }, fetch: okx.fetch, sleep: noSleep }) }));

    userId = (await app.get(AuthService).createUserWithPassword(USER)).id;
    agent = request.agent(app.getHttpServer());
    await agent.post('/api/auth/sign-in/email').set('Origin', TEST_ORIGIN).send({ email: USER.email, password: USER.password }).expect(200);
    accountId = (await agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source: 'OKX_EU', label: 'OKX' }).expect(201)).body.id;
  }, 180_000);

  afterAll(async () => {
    await worker?.stop({ graceful: false });
    await app?.close();
    await prisma?.$disconnect();
    await container?.stop();
  });

  it('refuses to sync without credentials and for sources without in-app sync', async () => {
    expect(JSON.parse((await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(422)).text)).toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' });
    const bybit = (await agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source: 'BYBIT_EU', label: 'Bybit' }).expect(201)).body.id;
    expect(JSON.parse((await agent.post(`/api/v1/accounts/${bybit}/sync`).set('Origin', TEST_ORIGIN).expect(422)).text)).toMatchObject({ code: 'SOURCE_SYNC_NOT_SUPPORTED' });
  });

  it('first sync stores raw records, events, legs and classifications', async () => {
    await agent.put(`/api/v1/accounts/${accountId}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'readonly-key-synthetic', apiSecret: 'synthetic-secret-value', passphrase: 'synthetic' }).expect(200);
    const queued = await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(202);
    expect(queued.body.status).toBe('QUEUED');

    const run = await waitForRun(queued.body.id);
    expect(run.status).toBe('PARTIAL'); // the fixture contains one malformed fill on purpose
    expect(run.stats).toMatchObject({ rawFetched: 27, rawInserted: 27, rawDuplicates: 0, issues: { 'spot-fills: fillSz is a JSON number; expected a string': 1 } });

    expect(await prisma.rawRecord.count({ where: { accountId } })).toBe(27);
    const events = await prisma.ledgerEvent.findMany({ where: { accountId }, include: { legs: true, classifications: true } });
    expect(events.length).toBe(run.stats.eventsInserted);
    expect(events.every((e) => e.classifications.length === 1)).toBe(true);
    const buy = events.find((e) => e.rawKeys.includes('ext:spot-fills:b-fill-1'));
    expect(buy?.legs.map((l) => [l.role, l.asset, l.quantity.toFixed()]).sort()).toEqual([['FEE', 'BTC', '0.00001'], ['IN', 'BTC', '0.01'], ['OUT', 'EUR', '950.005']]);
    expect(buy?.localDate.toISOString().slice(0, 10)).toBe('2026-03-10');
    expect(events.filter((e) => e.classifications[0]?.reviewStatus === 'NEEDS_REVIEW').length).toBe(run.stats.needsReview);
  });

  it('a second sync with the same data adds nothing (idempotent)', async () => {
    // Pull the incremental start back so the overlap window re-fetches the March fixture.
    await prisma.syncRun.updateMany({ where: { accountId, status: { in: ['SUCCEEDED', 'PARTIAL'] } }, data: { periodTo: new Date('2026-03-01T00:00:00Z') } });
    const before = { raw: await prisma.rawRecord.count(), events: await prisma.ledgerEvent.count(), legs: await prisma.eventLeg.count(), cls: await prisma.classification.count() };
    const queued = await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(202);
    const run = await waitForRun(queued.body.id);
    expect(run.stats).toMatchObject({ rawFetched: 27, rawInserted: 0, rawDuplicates: 27, eventsInserted: 0 });
    expect({ raw: await prisma.rawRecord.count(), events: await prisma.ledgerEvent.count(), legs: await prisma.eventLeg.count(), cls: await prisma.classification.count() }).toEqual(before);
  });

  it('only one active run per account (API and database)', async () => {
    await worker.offWork('sync.account'); // keep the next run queued
    try {
      await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(202);
      expect(JSON.parse((await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(409)).text)).toMatchObject({ code: 'SYNC_ALREADY_RUNNING' });
      await expect(prisma.syncRun.create({ data: { userId, accountId, origin: 'API', adapterVersion: 'x' } })).rejects.toMatchObject({ code: 'P2002' });
    } finally {
      await registerJobs(worker, createJobs({ prisma, cipher, okxClient: (c) => new OkxEuClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret, passphrase: c.passphrase ?? '' }, fetch: okx.fetch, sleep: noSleep }) }).filter((j) => j.name === 'sync.account'));
    }
    const pending = await prisma.syncRun.findFirstOrThrow({ where: { accountId, status: { in: ['QUEUED', 'RUNNING'] } } });
    expect(['SUCCEEDED', 'PARTIAL']).toContain((await waitForRun(pending.id)).status);
  });

  it('run journal and coverage are visible to the owner only', async () => {
    const runs = (await agent.get(`/api/v1/accounts/${accountId}/sync-runs`).expect(200)).body;
    expect(runs.length).toBe(3);
    const coverage = (await agent.get(`/api/v1/accounts/${accountId}/coverage`).expect(200)).body;
    expect(coverage.datasets.find((d: { name: string }) => d.name === 'spot-fills')).toMatchObject({ records: 6, from: '2026-03-10T10:00:00.120Z', historyLimit: expect.stringContaining('3 months') });
    expect(coverage.limitations.join(' ')).toContain('okx-archive');

    await app.get(AuthService).createUserWithPassword({ email: 'other-sync@example.test', name: 'O', password: 'synthetic other password 3' });
    const other = request.agent(app.getHttpServer());
    await other.post('/api/auth/sign-in/email').set('Origin', TEST_ORIGIN).send({ email: 'other-sync@example.test', password: 'synthetic other password 3' }).expect(200);
    await other.get(`/api/v1/accounts/${accountId}/sync-runs`).expect(404);
    await other.get(`/api/v1/accounts/${accountId}/coverage`).expect(404);
    await other.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(404);
    await other.get(`/api/v1/sync-runs/${runs[0].id}`).expect(404);
  });

  it('the worker ignores jobs whose payload does not match the owner', async () => {
    const run = await prisma.syncRun.create({ data: { userId, accountId, origin: 'API', adapterVersion: 'x' } });
    const service = new SyncService({ prisma, cipher, okxClient: () => { throw new Error('must not be called'); } });
    const otherUser = await prisma.user.findUniqueOrThrow({ where: { email: 'other-sync@example.test' } });
    expect(await service.run({ userId: otherUser.id, accountId, syncRunId: run.id })).toEqual({ status: 'IGNORED' });
    expect((await prisma.syncRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe('QUEUED');
    await prisma.syncRun.update({ where: { id: run.id }, data: { status: 'FAILED' } });
  });

  it('exchange errors fail the run with a stored code and no secrets', async () => {
    const run = await prisma.syncRun.create({ data: { userId, accountId, origin: 'API', adapterVersion: 'x' } });
    const failing = fakeOkxFetch({ failConfig: true });
    const service = new SyncService({ prisma, cipher, okxClient: (c) => new OkxEuClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret, passphrase: c.passphrase ?? '' }, fetch: failing.fetch, sleep: noSleep }) });
    expect(await service.run({ userId, accountId, syncRunId: run.id })).toMatchObject({ status: 'FAILED', errorCode: 'EXCHANGE_ERROR' });
    const stored = await prisma.syncRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(stored.errorMessage).toContain('401');
    expect(stored.errorMessage).not.toContain('synthetic-secret-value');
  });

  // ---- calculation and snapshots (#23) -----------------------------------------------------------

  it('calculates PIT-38 for 2026 from synced operations and NBP rates', async () => {
    const res = await agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201);
    const { result } = res.body;
    // Same numbers as the OKX → ledger → engine unit test (EUR mid 4.2500 from the previous weekday):
    // revenue (480 + 30) × 4.25; costs 950.005×4.25 + 0.48×4.25 + 300×4.25 + 150×4.25
    expect(result.fields).toMatchObject({ revenue: '2167.50', costsYear: '5952.06', costsPrior: '0.00', income: '0.00', excessCosts: '3784.56', taxDue: '0' });
    expect(res.body.status).toBe('PRELIMINARY');
    expect(result.fieldNumbers.revenue).toBeNull(); // 2026 form not verified: no field numbers
    expect(result.labelsPl.revenue).toBe('Przychód');
    const codes = result.blockers.map((b: { code: string }) => b.code);
    expect(codes).toContain('RULE_SET_PROVISIONAL');
    expect(codes).toContain('NEEDS_REVIEW');
    expect(codes).not.toContain('MISSING_RATE');

    // drill-down: revenue entries point at stored events with NBP conversions
    const revenueIds: string[] = result.explanations.revenue.entryIds;
    expect(revenueIds.length).toBe(2);
    const entry = result.entries.find((e: { id: string }) => e.id === revenueIds[0]);
    expect(entry.conversion).toMatchObject({ currency: 'EUR', mid: '4.2500' });
    const eventId = revenueIds[0]!.split(':').slice(0, -1).join(':');
    expect(await prisma.ledgerEvent.count({ where: { id: eventId, userId } })).toBe(1);

    // rates are cached in the database; a recalculation does not refetch covered days
    expect(await prisma.fxRate.count({ where: { currency: 'EUR' } })).toBeGreaterThan(200);
    const callsBefore = nbp.calls.length;
    await agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201);
    expect(nbp.calls.length - callsBefore).toBeLessThanOrEqual(1); // at most the range touching "today"
  });

  it('snapshots are immutable, reproducible and flagged stale after changes', async () => {
    const summary = (await agent.get('/api/v1/tax-years/2026/summary').expect(200)).body;
    expect(summary.stale).toBe(false);
    expect((await agent.get(`/api/v1/snapshots/${summary.id}/verify`).expect(200)).body).toMatchObject({ reproducible: true, inputHash: summary.inputHash });
    const list = (await agent.get('/api/v1/tax-years/2026/snapshots').expect(200)).body;
    expect(list.length).toBe(2);
    expect(list[1].stale).toBe(true);

    // a manual decision on one review item makes the latest snapshot stale
    const review = await prisma.classification.findFirstOrThrow({ where: { reviewStatus: 'NEEDS_REVIEW', supersededAt: null, event: { userId } } });
    await prisma.$transaction([
      prisma.classification.update({ where: { id: review.id }, data: { supersededAt: new Date() } }),
      prisma.classification.create({ data: { eventId: review.eventId, kind: 'OWN_TRANSFER', reviewStatus: 'MANUAL', ruleId: 'manual', reasons: ['synthetic test decision'], lines: [], decidedBy: userId } }),
    ]);
    expect((await agent.get('/api/v1/tax-years/2026/summary').expect(200)).body.stale).toBe(true);
    const fresh = (await agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201)).body;
    expect(fresh.stale).toBe(false);
    expect(fresh.inputHash).not.toBe(summary.inputHash);
  });

  it('a supported year without operations is FINAL with field numbers; unsupported years are refused', async () => {
    const y2025 = (await agent.post('/api/v1/tax-years/2025/calculate').set('Origin', TEST_ORIGIN).expect(201)).body;
    expect(y2025.status).toBe('FINAL');
    expect(y2025.result.fieldNumbers).toMatchObject({ revenue: '36', costsPrior: '38', taxDue: '45' });
    expect(JSON.parse((await agent.post('/api/v1/tax-years/2027/calculate').set('Origin', TEST_ORIGIN).expect(422)).text)).toMatchObject({ code: 'UNSUPPORTED_YEAR' });
  });

  it('snapshots of one user are invisible to another', async () => {
    const own = (await agent.get('/api/v1/tax-years/2026/summary').expect(200)).body;
    const other = request.agent(app.getHttpServer());
    await other.post('/api/auth/sign-in/email').set('Origin', TEST_ORIGIN).send({ email: 'other-sync@example.test', password: 'synthetic other password 3' }).expect(200);
    await other.get(`/api/v1/snapshots/${own.id}`).expect(404);
    await other.get(`/api/v1/snapshots/${own.id}/verify`).expect(404);
    expect(JSON.parse((await other.get('/api/v1/tax-years/2026/summary').expect(404)).text)).toMatchObject({ code: 'NO_SNAPSHOT' });
    const theirs = (await other.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201)).body;
    expect(theirs.result.fields.revenue).toBe('0.00');
  });

  it('a re-sync re-maps stored history: stale rule-made review items are re-classified, user decisions kept', async () => {
    // Simulate events written by an older mapper/rules: a derivative bill that went to review as UNKNOWN.
    const derivative = await prisma.ledgerEvent.findFirstOrThrow({ where: { accountId, rawKeys: { has: 'ext:trading-bills:tb-3' } }, include: { classifications: { where: { supersededAt: null } } } });
    await prisma.ledgerEvent.update({ where: { id: derivative.id }, data: { channel: null } });
    await prisma.classification.update({ where: { id: derivative.classifications[0]!.id }, data: { supersededAt: new Date() } });
    await prisma.classification.create({ data: { eventId: derivative.id, kind: 'NEEDS_REVIEW', reviewStatus: 'NEEDS_REVIEW', ruleId: 'unknown', reasons: ['Unknown operation type.'], lines: [], decidedBy: 'rule' } });
    // A user decision on another review item must survive.
    const decided = await prisma.ledgerEvent.findFirstOrThrow({ where: { accountId, rawKeys: { has: 'ext:trading-bills:tb-4' } }, include: { classifications: { where: { supersededAt: null } } } });
    await prisma.classification.update({ where: { id: decided.classifications[0]!.id }, data: { supersededAt: new Date() } });
    await prisma.classification.create({ data: { eventId: decided.id, kind: 'NEEDS_REVIEW', reviewStatus: 'NEEDS_REVIEW', ruleId: 'unknown', reasons: ['kept by user'], lines: [], decidedBy: userId } });

    // Incremental window that fetches nothing old: the fix must still reach stored history.
    await prisma.syncRun.updateMany({ where: { accountId, status: { in: ['SUCCEEDED', 'PARTIAL'] } }, data: { periodTo: new Date() } });
    const queued = await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(202);
    const run = await waitForRun(queued.body.id);
    expect(run.stats).toMatchObject({ eventsInserted: 0, eventsReclassified: 1 });

    const after = await prisma.ledgerEvent.findUniqueOrThrow({ where: { id: derivative.id }, include: { classifications: { orderBy: { createdAt: 'asc' } }, legs: true } });
    expect(after.channel).toBe('DERIVATIVE');
    expect(after.legs).toHaveLength(1);
    expect(after.classifications.filter((c) => c.supersededAt === null).map((c) => [c.kind, c.reviewStatus, c.decidedBy])).toEqual([['DERIVATIVE', 'AUTO', 'rule']]);
    expect(after.classifications.length).toBe(3); // full history kept
    const kept = await prisma.classification.findFirstOrThrow({ where: { eventId: decided.id, supersededAt: null } });
    expect(kept.decidedBy).toBe(userId);
  });
});
