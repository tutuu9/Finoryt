/**
 * Shared integration harness: PostgreSQL (Testcontainers) + API + pg-boss worker with fake OKX and NBP,
 * a signed-in user with an OKX account whose synthetic data has been synced once.
 */
import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { getContainerRuntimeClient } from 'testcontainers';
import { OkxEuClient } from '@finoryt/integrations';
import { PgBoss } from 'pg-boss';
import request from 'supertest';
import { applyMigrationsForTests, createPrismaClient, type PrismaClient } from '@finoryt/database';
import { AppModule } from '../src/app.module.js';
import { CredentialCipher } from '../src/accounts/credential-cipher.js';
import { CREDENTIAL_VERIFIER } from '../src/accounts/credential-verifier.js';
import { AuthService } from '../src/auth/auth.service.js';
import { configureApp } from '../src/bootstrap.js';
import { PGBOSS_SCHEMA } from '../src/jobs/job-queue.js';
import { AutoSyncService } from '../src/sync/auto-sync.js';
import { SyncRunsService } from '../src/sync/sync.module.js';
import { NBP_FETCH } from '../src/tax/tax.module.js';
import { MARKET_FETCH } from '../src/finance/portfolio.controller.js';
import { createJobs, registerJobs } from '../src/worker/jobs.js';
import { fakeMarket } from './fake-market.js';
import { fakeNbpFetch } from './fake-nbp.js';
import { fakeOkxFetch } from './fake-okx.js';
import { FAST_POLLING, TEST_ORIGIN, testConfig } from './helpers.js';

export const dockerAvailable = await getContainerRuntimeClient().then(
  () => true,
  () => false,
);
if (!dockerAvailable && process.env.CI) throw new Error('Docker is required for integration tests in CI');

export interface Harness {
  prisma: PrismaClient;
  app: NestExpressApplication;
  agent: ReturnType<typeof request.agent>;
  userId: string;
  accountId: string;
  market: ReturnType<typeof fakeMarket>;
  signIn(email: string, password: string): Promise<ReturnType<typeof request.agent>>;
  createUser(email: string, password: string): Promise<string>;
  stop(): Promise<void>;
}

const noSleep = async (): Promise<void> => undefined;

export async function startHarness(options: { env?: Record<string, string> } = {}): Promise<Harness> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:17-alpine').start();
  const url = container.getConnectionUri();
  await applyMigrationsForTests(url);
  const prisma = createPrismaClient(url);
  const config = testConfig(url, options.env);
  const okx = fakeOkxFetch();
  const nbp = fakeNbpFetch();
  const market = fakeMarket();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)] })
    .overrideProvider(CREDENTIAL_VERIFIER)
    .useValue({ verify: async () => ({ status: 'verified', permission: 'read_only' }) })
    .overrideProvider(NBP_FETCH)
    .useValue(nbp.fetch)
    .overrideProvider(MARKET_FETCH)
    .useValue(market.fetch)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, bodyParser: false });
  await configureApp(app, config);
  await app.init();

  const worker = new PgBoss({ connectionString: url, schema: PGBOSS_SCHEMA });
  await worker.start();
  const cipher = new CredentialCipher(config.credentialKeys);
  // Registered without its cron schedule: a test sends the job when it needs it.
  const autoSync = new AutoSyncService(prisma, new SyncRunsService(prisma, { send: (name, data, options) => worker.send(name, data, options ?? {}) }), null);
  await registerJobs(worker, createJobs({ prisma, cipher, okxClient: (c) => new OkxEuClient({ credentials: { apiKey: c.apiKey, apiSecret: c.apiSecret, passphrase: c.passphrase ?? '' }, fetch: okx.fetch, sleep: noSleep }) }, undefined, autoSync), FAST_POLLING);

  const createUser = async (email: string, password: string) => (await app.get(AuthService).createUserWithPassword({ email, password, name: email.split('@')[0] as string })).id;
  const signIn = async (email: string, password: string) => {
    const agent = request.agent(app.getHttpServer());
    const res = await agent.post('/api/auth/sign-in/email').set('Origin', TEST_ORIGIN).send({ email, password });
    if (res.status !== 200) throw new Error(`sign-in failed: ${res.status}`);
    return agent;
  };

  const userId = await createUser('harness-owner@example.test', 'synthetic harness password 1');
  const agent = await signIn('harness-owner@example.test', 'synthetic harness password 1');
  const accountId = (await agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source: 'OKX_EU', label: 'OKX' })).body.id as string;
  await agent.put(`/api/v1/accounts/${accountId}/credentials`).set('Origin', TEST_ORIGIN).send({ apiKey: 'readonly-key-synthetic', apiSecret: 'synthetic-secret-value', passphrase: 'synthetic' });
  const runId = (await agent.post(`/api/v1/accounts/${accountId}/sync`).set('Origin', TEST_ORIGIN)).body.id as string;
  for (let i = 0; i < 120; i++) {
    const run = await prisma.syncRun.findUniqueOrThrow({ where: { id: runId } });
    if (!['QUEUED', 'RUNNING'].includes(run.status)) break;
    await new Promise((r) => setTimeout(r, 250));
  }

  return {
    prisma,
    app,
    agent,
    userId,
    accountId,
    market,
    signIn,
    createUser,
    async stop() {
      await worker.stop({ graceful: false });
      await app.close();
      await prisma.$disconnect();
      await container.stop();
    },
  };
}
