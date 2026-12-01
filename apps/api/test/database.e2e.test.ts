/**
 * Integration tests against a real PostgreSQL (Testcontainers). Skipped when no container runtime
 * is available locally; mandatory in CI.
 */
import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { getContainerRuntimeClient } from 'testcontainers';
import { PgBoss } from 'pg-boss';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrationsForTests, createPrismaClient, type PrismaClient } from '@finoryt/database';
import { AppModule } from '../src/app.module.js';
import { AccountsService } from '../src/accounts/accounts.module.js';
import { CREDENTIAL_VERIFIER, type CredentialVerifier } from '../src/accounts/credential-verifier.js';
import { AuthService } from '../src/auth/auth.service.js';
import { SetupTokenService } from '../src/auth/setup.js';
import { configureApp } from '../src/bootstrap.js';
import { heartbeatJob, registerJobs } from '../src/worker/jobs.js';
import { TEST_ORIGIN, testConfig } from './helpers.js';

const dockerAvailable = await getContainerRuntimeClient().then(
  () => true,
  () => false,
);
if (!dockerAvailable && process.env.CI) throw new Error('Docker is required for integration tests in CI');

/** Synthetic verifier: OKX keys containing "trade" are not read-only. No network. */
const fakeVerifier: CredentialVerifier = {
  async verify(source, credentials) {
    if (source === 'OKX_EU') {
      return credentials.apiKey.includes('trade')
        ? { status: 'rejected', code: 'NOT_READ_ONLY', detail: 'The key can trade or withdraw.' }
        : { status: 'verified', permission: 'read_only' };
    }
    return { status: 'unverifiable', permission: null, note: 'n/a' };
  },
};

const OWNER = { email: 'owner@example.test', name: 'Owner', password: 'synthetic owner password 1' };
const OTHER = { email: 'other@example.test', name: 'Other', password: 'synthetic other password 2' };

describe.skipIf(!dockerAvailable)('PostgreSQL integration', { timeout: 180_000 }, () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let url: string;
  let server: ReturnType<NestExpressApplication['getHttpServer']>;

  const signIn = async (who: { email: string; password: string }) => {
    const agent = request.agent(server);
    const res = await agent.post('/api/auth/sign-in/email').set('Origin', TEST_ORIGIN).send({ email: who.email, password: who.password });
    expect(res.status).toBe(200);
    const cookie = (res.headers['set-cookie'] as string[] | undefined)?.find((header) => header.startsWith('finoryt.session_token='));
    const token: unknown = res.body.token;
    if (!cookie || typeof token !== 'string' || !token) throw new Error('Sign-in did not return a session cookie and token');
    return { agent, cookie, token };
  };

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    url = container.getConnectionUri();
    await applyMigrationsForTests(url);
    prisma = createPrismaClient(url);
    const config = testConfig(url);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
      .overrideProvider(CREDENTIAL_VERIFIER)
      .useValue(fakeVerifier)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, bodyParser: false });
    await configureApp(app, config);
    await app.init();
    server = app.getHttpServer();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await container?.stop();
  });

  it('health reports the real database as reachable', async () => {
    expect((await request(server).get('/api/v1/health').expect(200)).body.database).toBe('ok');
  });

  it('first-run setup: wrong token rejected, valid token creates the owner once', async () => {
    const setup = app.get(SetupTokenService);
    const token = setup.currentTokenForTests();
    expect(token).toBeTruthy();
    expect((await request(server).get('/api/v1/setup').expect(200)).body).toEqual({ required: true });
    await request(server).post('/api/v1/setup').set('Origin', TEST_ORIGIN).send({ ...OWNER, token: 'AAAA' }).expect(403);
    const res = await request(server).post('/api/v1/setup').set('Origin', TEST_ORIGIN).send({ ...OWNER, token }).expect(201);
    expect(res.body).toMatchObject({ email: OWNER.email, name: OWNER.name });
    await request(server).post('/api/v1/setup').set('Origin', TEST_ORIGIN).send({ ...OWNER, token }).expect(403);
    expect((await request(server).get('/api/v1/setup').expect(200)).body).toEqual({ required: false });
    const account = await prisma.account.findFirstOrThrow({ where: { providerId: 'credential' } });
    expect(account.password).not.toContain(OWNER.password);
  });

  it('public sign-up is disabled', async () => {
    const before = await prisma.user.count();
    const res = await request(server).post('/api/auth/sign-up/email').set('Origin', TEST_ORIGIN).send({ email: 'intruder@example.test', password: 'intruder password 123', name: 'X' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.user.count()).toBe(before);
  });

  it('sign-in sets an HttpOnly session cookie and /me returns the user', async () => {
    const { agent, cookie } = await signIn(OWNER);
    expect(cookie.toLowerCase()).toContain('httponly');
    expect(cookie.toLowerCase()).toContain('samesite=lax');
    expect((await agent.get('/api/v1/me').expect(200)).body).toMatchObject({ email: OWNER.email });
  });

  it('rejects a valid session cookie after the database session expires', async () => {
    const { agent, cookie, token } = await signIn(OWNER);
    await agent.get('/api/v1/me').expect(200);
    await prisma.session.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 60_000) } });

    const res = await request(server).get('/api/v1/me').set('Cookie', cookie.replace(/;.*/, '')).expect(401);
    expect(res.body).toMatchObject({ code: 'NOT_AUTHENTICATED' });
  });

  it('sign-out clears the session cookie and rejects replay of the previous cookie', async () => {
    const { agent, cookie, token } = await signIn(OWNER);
    await agent.get('/api/v1/me').expect(200);

    const signedOut = await agent.post('/api/auth/sign-out').set('Origin', TEST_ORIGIN).expect(200);
    expect(signedOut.body).toMatchObject({ success: true });
    expect(signedOut.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringMatching(/^finoryt\.session_token=;.*Max-Age=0\b/i)]),
    );
    expect(await prisma.session.findUnique({ where: { token } })).toBeNull();

    const res = await request(server).get('/api/v1/me').set('Cookie', cookie.replace(/;.*/, '')).expect(401);
    expect(res.body).toMatchObject({ code: 'NOT_AUTHENTICATED' });
  });

  it('accounts and credentials: encrypted at rest, verified, masked, isolated per user', async () => {
    const { agent: owner } = await signIn(OWNER);
    const created = await owner.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source: 'OKX_EU', label: 'OKX main' }).expect(201);
    const id = created.body.id as string;

    const secret = `synthetic-${randomBytes(12).toString('hex')}`; // random per run, never a literal
    await owner.put(`/api/v1/accounts/${id}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'trade-enabled-key-123', apiSecret: secret, passphrase: 'p' }).expect(422);
    const stored = await owner.put(`/api/v1/accounts/${id}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'readonly-key-abcdef', apiSecret: secret, passphrase: 'synthetic-pass' }).expect(200);
    expect(stored.body.credential).toMatchObject({ maskedKey: 'read…ef', verification: 'read_only' });
    expect(JSON.stringify(stored.body)).not.toContain(secret);

    const row = await prisma.credential.findUniqueOrThrow({ where: { accountId: id } });
    const raw = Buffer.from(row.ciphertext).toString('latin1');
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain('readonly-key-abcdef');
    const ownerId = (await prisma.user.findUniqueOrThrow({ where: { email: OWNER.email } })).id;
    expect(await app.get(AccountsService).decryptedCredentials(ownerId, id)).toEqual({ apiKey: 'readonly-key-abcdef', apiSecret: secret, passphrase: 'synthetic-pass' });

    // another user cannot see or touch the account
    await app.get(AuthService).createUserWithPassword(OTHER);
    const { agent: other } = await signIn(OTHER);
    expect((await other.get('/api/v1/accounts').expect(200)).body).toEqual([]);
    await other.put(`/api/v1/accounts/${id}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'readonly-key-zzzzzz', apiSecret: secret }).expect(404);
    await other.delete(`/api/v1/accounts/${id}/credentials`).set('Origin', TEST_ORIGIN).expect(404);
    await other.delete(`/api/v1/accounts/${id}`).set('Origin', TEST_ORIGIN).expect(404);
    await expect(app.get(AccountsService).decryptedCredentials((await prisma.user.findUniqueOrThrow({ where: { email: OTHER.email } })).id, id)).rejects.toThrow();

    // deleting credentials removes the ciphertext; actions are audited without secrets
    await owner.delete(`/api/v1/accounts/${id}/credentials`).set('Origin', TEST_ORIGIN).expect(204);
    expect(await prisma.credential.count({ where: { accountId: id } })).toBe(0);
    const audit = await prisma.auditLog.findMany({ where: { userId: ownerId } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['account.created', 'credential.stored', 'credential.deleted']));
    expect(JSON.stringify(audit)).not.toContain(secret);
  });

  it('raw records are unique per account and idempotency key; decimals round-trip exactly', async () => {
    const user = await prisma.user.create({ data: { email: 'synthetic@example.test', name: 'S' } });
    const account = await prisma.exchangeAccount.create({ data: { userId: user.id, source: 'OKX_EU', label: 'main' } });
    const run = await prisma.syncRun.create({ data: { userId: user.id, accountId: account.id, origin: 'API', adapterVersion: 'test' } });
    const record = { userId: user.id, accountId: account.id, syncRunId: run.id, dataset: 'spot-fills', externalId: 'b-1', idempotencyKey: 'ext:spot-fills:b-1', payload: { fillSz: '0.01' } };
    await prisma.rawRecord.create({ data: record });
    await expect(prisma.rawRecord.create({ data: record })).rejects.toMatchObject({ code: 'P2002' });
    expect((await prisma.rawRecord.createMany({ data: [record], skipDuplicates: true })).count).toBe(0);
    await prisma.ledgerEvent.create({
      data: {
        id: `${account.id}:ext:spot-fills:b-1`,
        userId: user.id,
        accountId: account.id,
        type: 'TRADE',
        occurredAt: new Date('2026-03-10T10:00:00Z'),
        localDate: new Date('2026-03-10'),
        rawKeys: ['ext:spot-fills:b-1'],
        legs: { create: [{ position: 0, role: 'IN', asset: 'BTC', quantity: '0.000000000000000001' }, { position: 1, role: 'OUT', asset: 'EUR', quantity: '950.005' }] },
      },
    });
    const legs = await prisma.eventLeg.findMany({ where: { event: { accountId: account.id } }, orderBy: { position: 'asc' } });
    expect(legs.map((l) => l.quantity.toFixed())).toEqual(['0.000000000000000001', '950.005']);
  });

  it('deleting a user cascades to all owned data', async () => {
    const user = await prisma.user.create({ data: { email: 'delete-me@example.test', name: 'D' } });
    const account = await prisma.exchangeAccount.create({ data: { userId: user.id, source: 'MEXC', label: 'x' } });
    await prisma.auditLog.create({ data: { userId: user.id, actor: 'test', action: 'create', entity: 'account', entityId: account.id } });
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.exchangeAccount.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { userId: user.id } })).toBe(0);
  });

  it('pg-boss processes a job end to end on the same database', async () => {
    const boss = new PgBoss({ connectionString: url, schema: 'pgboss' });
    await boss.start();
    try {
      await registerJobs(boss);
      const id = await boss.send(heartbeatJob.name, { sentAt: new Date().toISOString() });
      let state: string | undefined;
      for (let i = 0; i < 60 && state !== 'completed'; i++) {
        await new Promise((r) => setTimeout(r, 500));
        state = (await boss.getJobById(heartbeatJob.name, id as string))?.state;
      }
      expect(state).toBe('completed');
    } finally {
      await boss.stop({ graceful: false });
    }
  });

  // Runs last: exhausts the sign-in rate limit for this client.
  it('sign-in attempts are rate limited', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      statuses.push((await request(server).post('/api/auth/sign-in/email').set('Origin', TEST_ORIGIN).send({ email: OWNER.email, password: 'wrong password 000' })).status);
    }
    expect(statuses).toContain(429);
    expect(statuses.filter((s) => s === 200)).toHaveLength(0);
  });
});
