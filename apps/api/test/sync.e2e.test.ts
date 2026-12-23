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
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BybitEuClient, MexcClient, OkxEuClient } from '@finoryt/integrations';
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
import { fakeMexcFetch } from './fake-mexc.js';
import { fakeOkxFetch } from './fake-okx.js';
import { fakeNbpFetch } from './fake-nbp.js';
import { NBP_FETCH } from '../src/tax/tax.module.js';
import { FAST_POLLING, TEST_ORIGIN, testConfig } from './helpers.js';

const dockerAvailable = await getContainerRuntimeClient().then(
  () => true,
  () => false,
);
if (!dockerAvailable && process.env.CI) throw new Error('Docker is required for integration tests in CI');

const USER = { email: 'sync-owner@example.test', name: 'Owner', password: 'synthetic sync password 1' };
const noSleep = async (): Promise<void> => undefined;

// ---- fake Bybit EU Tax API (synthetic): every report is ready at once and has one ORC part file ----
const bybitEnvelope = (result: unknown): Response => new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result }), { status: 200 });
const bybitFetch = async (input: string): Promise<Response> => {
  const url = new URL(input);
  if (url.hostname.endsWith('.amazonaws.com')) return new Response(new Uint8Array([79, 82, 67]), { status: 200 }); // "ORC"
  if (url.pathname.endsWith('/registertime')) return bybitEnvelope({ registerTime: String(Date.parse('2026-04-01T00:00:00Z') / 1000) });
  if (url.pathname.endsWith('/create')) return bybitEnvelope({ queryId: 'q-1' });
  if (url.pathname.endsWith('/status')) return bybitEnvelope({ status: '2' });
  if (url.pathname.endsWith('/url')) return bybitEnvelope({ url: JSON.stringify({ Files: ['r/part-00000.orc', 'r/_SUCCESS'], Basepath: 'https://bucket.s3.eu-central-1.amazonaws.com/' }) });
  return new Response('not found', { status: 404 });
};
const BYBIT_ROWS: Record<string, Record<string, string>[]> = {
  'trade-1': [
    { OrderID: 'o-1', TradeID: 'bybit-t-1', Symbol: 'BTCEUR', Side: 'Buy', QuoteCoin: 'EUR', BaseCoin: 'BTC', ExecPrice: '95000', ExecValue: '950', TradingFee: '0.00001', FeeToken: 'BTC', TradeTime: String(Date.parse('2026-04-10T10:00:00Z')) },
  ],
  'depositandwithdrawal-3': [
    { OrderID: 'bybit-f-1', Type: 'DEPOSIT', Fiat: 'EUR', DepositAmount: '1000', FinalAmount: '1000', Fee: '0', PaymentMethods: 'SEPA', OrderTime: String(Date.parse('2026-04-03T08:00:00Z')), CompletedTime: String(Date.parse('2026-04-03T09:00:00Z')) },
  ],
};
/** Stands in for pyarrow: writes the synthetic rows for each downloaded report folder (one window → one folder). */
const fakeOrcConverter = async (dir: string): Promise<void> => {
  for (const dataset of readdirSync(dir)) {
    for (const window of readdirSync(join(dir, dataset))) {
      mkdirSync(join(dir, dataset), { recursive: true });
      writeFileSync(join(dir, dataset, `${window}.jsonl`), (BYBIT_ROWS[dataset] ?? []).map((r) => JSON.stringify(r)).join('\n'));
    }
  }
};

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
  const mexc = fakeMexcFetch();
  const nbp = fakeNbpFetch();

  const waitForRun = async (runId: string): Promise<{ status: string; stats: Record<string, unknown>; errorCode: string | null }> => {
    for (let i = 0; i < 120; i++) {
      const run = await prisma.syncRun.findUniqueOrThrow({ where: { id: runId } });
      if (!['QUEUED', 'RUNNING'].includes(run.status)) return { status: run.status, stats: run.stats as Record<string, unknown>, errorCode: run.errorCode };
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('sync did not finish');
  };

  const jobDeps = () => ({
    prisma,
    cipher,
    okxClient: (c: { apiKey: string; apiSecret: string; passphrase?: string }) =>
      new OkxEuClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret, passphrase: c.passphrase ?? '' }, fetch: okx.fetch, sleep: noSleep }),
    bybitClient: (c: { apiKey: string; apiSecret: string }) => new BybitEuClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret }, fetch: bybitFetch, sleep: noSleep }),
    mexcClient: (c: { apiKey: string; apiSecret: string }) => new MexcClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret }, fetch: mexc.fetch, sleep: noSleep }),
    bybitFetch,
    bybitSleep: noSleep,
    orcConverter: fakeOrcConverter,
  });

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
    await registerJobs(worker, createJobs(jobDeps()), FAST_POLLING);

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

  it('refuses to sync without credentials', async () => {
    expect(JSON.parse((await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(422)).text)).toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' });
    for (const source of ['BYBIT_EU', 'MEXC']) {
      const id = (await agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source, label: source }).expect(201)).body.id;
      expect(JSON.parse((await agent.post(`/api/v1/accounts/${id}/sync`).set('Origin', TEST_ORIGIN).expect(422)).text)).toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' });
    }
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
      await registerJobs(worker, createJobs(jobDeps()).filter((j) => j.name === 'sync.account'), FAST_POLLING);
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
    // revenue (480 + 30) × 4.25; costs 950.005×4.25 + 0.48×4.25 + 300×4.25 + 150×4.25 + USDC buy 10.5×3.7 PLN (#7)
    expect(result.fields).toMatchObject({ revenue: '2167.50', costsYear: '5990.91', costsPrior: '0.00', income: '0.00', excessCosts: '3823.41', taxDue: '0' });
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

  it('a deposit stored while still pending becomes an operation once the exchange reports it as credited', async () => {
    // State after an earlier sync that saw the deposit before it was credited: raw record only, no event.
    const event = await prisma.ledgerEvent.findFirstOrThrow({ where: { accountId, type: 'TRANSFER_IN' } });
    const key = event.rawKeys[0]!;
    const raw = await prisma.rawRecord.findFirstOrThrow({ where: { accountId, idempotencyKey: key } });
    const credited = raw.payload as Record<string, unknown>;
    await prisma.ledgerEvent.delete({ where: { id: event.id } });
    await prisma.rawRecord.update({ where: { id: raw.id }, data: { payload: { ...credited, state: '0' } as never } });

    await prisma.syncRun.updateMany({ where: { accountId, status: { in: ['SUCCEEDED', 'PARTIAL'] } }, data: { periodTo: new Date('2026-03-01T00:00:00Z') } });
    const run = await waitForRun((await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN).expect(202)).body.id);
    expect(run.stats).toMatchObject({ rawInserted: 0, eventsInserted: 1 });
    expect(await prisma.ledgerEvent.count({ where: { id: event.id } })).toBe(1);
    expect((await prisma.rawRecord.findUniqueOrThrow({ where: { id: raw.id } })).payload).toEqual(credited);
  });

  it('Bybit EU: reports are downloaded, converted from ORC and mapped into the ledger', async () => {
    const bybit = await prisma.exchangeAccount.findFirstOrThrow({ where: { userId, source: 'BYBIT_EU' } });
    await agent.put(`/api/v1/accounts/${bybit.id}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'readonly-bybit-synthetic', apiSecret: 'synthetic-bybit-secret' }).expect(200);
    const queued = await agent.post(`/api/v1/accounts/${bybit.id}/sync`).set('Origin', TEST_ORIGIN).expect(202);
    const run = await waitForRun(queued.body.id);
    expect({ status: run.status, errorCode: run.errorCode, message: (await prisma.syncRun.findUniqueOrThrow({ where: { id: queued.body.id } })).errorMessage }).toEqual({ status: 'SUCCEEDED', errorCode: null, message: null });
    expect(run.stats).toMatchObject({ rawInserted: 2, eventsInserted: 2, issues: {} });
    const events = await prisma.ledgerEvent.findMany({ where: { accountId: bybit.id }, include: { classifications: true } });
    expect(events.map((e) => [e.type, e.classifications[0]?.kind]).sort()).toEqual([
      ['FIAT_DEPOSIT', 'FIAT_MOVEMENT'],
      ['TRADE', 'VC_BUY'],
    ]);

    // Idempotent: a second run adds nothing.
    const again = await waitForRun((await agent.post(`/api/v1/accounts/${bybit.id}/sync`).set('Origin', TEST_ORIGIN).expect(202)).body.id);
    expect(again.stats).toMatchObject({ rawInserted: 0, eventsInserted: 0 });
  });

  it('MEXC: recent trades, transfers and dust conversions are mapped into the ledger', async () => {
    const account = await prisma.exchangeAccount.findFirstOrThrow({ where: { userId, source: 'MEXC' } });
    const start = async () => waitForRun((await agent.post(`/api/v1/accounts/${account.id}/sync`).set('Origin', TEST_ORIGIN).expect(202)).body.id);
    await agent.put(`/api/v1/accounts/${account.id}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'readonly-mexc-synthetic', apiSecret: 'synthetic-mexc-secret' }).expect(200);

    const run = await start();
    // The fixture has malformed records on purpose: they are reported and the rest is kept.
    expect(run).toMatchObject({ status: 'PARTIAL', errorCode: null });
    expect(run.stats).toMatchObject({ unmapped: 3, issues: { 'spot-trades: qty is a JSON number; expected a string': 1, 'spot-trades: missing isBuyer': 1, 'deposits: unexpected status': 1 } });
    const events = await prisma.ledgerEvent.findMany({ where: { accountId: account.id }, include: { classifications: true } });
    const kind = (key: string) => events.find((e) => e.id === `${account.id}:${key}`)?.classifications[0]?.kind;
    expect([kind('ext:spot-trades:t-buy'), kind('ext:spot-trades:t-sell'), kind('ext:spot-trades:t-vc'), kind('ext:withdrawals:w-1')]).toEqual(['VC_BUY', 'VC_SELL', 'VC_TO_VC', 'OWN_TRANSFER']);
    expect(await prisma.rawRecord.count({ where: { accountId: account.id, dataset: 'balances' } })).toBe(0);

    const coverage = (await agent.get(`/api/v1/accounts/${account.id}/coverage`).expect(200)).body;
    expect(coverage.datasets.find((d: { name: string }) => d.name === 'spot-trades')).toMatchObject({ from: '2026-12-01T10:00:00.000Z', historyLimit: expect.stringContaining('1 month') });
    expect(coverage.limitations.join(' ')).toContain('P2P');

    // Second sync: nothing is duplicated, and assets that left the balances are still queried.
    mexc.balances.length = 0;
    const again = await start();
    expect(again.stats).toMatchObject({ rawInserted: 0, eventsInserted: 0, unmapped: 3 });
    expect(await prisma.ledgerEvent.count({ where: { accountId: account.id } })).toBe(events.length);
    expect(again.stats.rawFetched).toBe(run.stats.rawFetched);
  });
});
