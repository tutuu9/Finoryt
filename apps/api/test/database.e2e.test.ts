/**
 * Integration tests against a real PostgreSQL (Testcontainers). Skipped when no container runtime
 * is available locally; always run in CI (GitHub Actions has Docker).
 */
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { getContainerRuntimeClient } from 'testcontainers';
import { PgBoss } from 'pg-boss';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrationsForTests, createPrismaClient, type PrismaClient } from '@finoryt/database';
import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { heartbeatJob, registerJobs } from '../src/worker/jobs.js';

const dockerAvailable = await getContainerRuntimeClient().then(
  () => true,
  () => false,
);
if (!dockerAvailable && process.env.CI) throw new Error('Docker is required for integration tests in CI');

describe.skipIf(!dockerAvailable)('PostgreSQL integration', { timeout: 180_000 }, () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    url = container.getConnectionUri();
    await applyMigrationsForTests(url);
    prisma = createPrismaClient(url);
    app = await createApp(loadConfig({ NODE_ENV: 'test', DATABASE_URL: url }));
    await app.init();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await container?.stop();
  });

  it('health reports the real database as reachable', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body.database).toBe('ok');
  });

  it('raw records are unique per account and idempotency key; decimals round-trip exactly', async () => {
    const user = await prisma.user.create({ data: { email: 'synthetic@example.test' } });
    const account = await prisma.exchangeAccount.create({ data: { userId: user.id, source: 'OKX_EU', label: 'main' } });
    const run = await prisma.syncRun.create({ data: { userId: user.id, accountId: account.id, origin: 'API', adapterVersion: 'test' } });
    const record = { userId: user.id, accountId: account.id, syncRunId: run.id, dataset: 'spot-fills', externalId: 'b-1', idempotencyKey: 'ext:spot-fills:b-1', payload: { fillSz: '0.01' } };
    await prisma.rawRecord.create({ data: record });
    await expect(prisma.rawRecord.create({ data: record })).rejects.toMatchObject({ code: 'P2002' });
    const inserted = await prisma.rawRecord.createMany({ data: [record], skipDuplicates: true });
    expect(inserted.count).toBe(0);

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
    const legs = await prisma.eventLeg.findMany({ orderBy: { position: 'asc' } });
    expect(legs.map((l) => l.quantity.toString())).toEqual(['1e-18', '950.005']);
    expect(legs[0]?.quantity.toFixed()).toBe('0.000000000000000001');
  });

  it('deleting a user cascades to all owned data', async () => {
    const user = await prisma.user.create({ data: { email: 'delete-me@example.test' } });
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
      expect(id).toBeTruthy();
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
});
