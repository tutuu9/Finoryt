import 'reflect-metadata';
import { Controller, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AuthService, type SessionUser } from '../src/auth/auth.service.js';
import { Public } from '../src/auth/session.guard.js';
import { configureApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { DATABASE_PING } from '../src/database.module.js';
import { JOB_QUEUE } from '../src/jobs/job-queue.js';
import { TEST_ORIGIN, testConfig } from './helpers.js';

const config = testConfig();

@Controller('boom')
class BoomController {
  @Public()
  @Get()
  boom(): never {
    throw new Error('internal detail with secret-password');
  }
}

interface Fakes {
  ping?: () => Promise<void>;
  user?: SessionUser | null;
  users?: number;
}

async function appWith(fakes: Fakes = {}): Promise<NestExpressApplication> {
  const fakeAuth: Pick<AuthService, 'sessionUser' | 'userCount' | 'createUserWithPassword'> = {
    sessionUser: async () => fakes.user ?? null,
    userCount: async () => fakes.users ?? 1,
    createUserWithPassword: async (input) => ({ id: 'u-1', email: input.email, name: input.name }),
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)], controllers: [BoomController] })
    .overrideProvider(DATABASE_PING)
    .useValue({ ping: fakes.ping ?? (async () => undefined) })
    .overrideProvider(AuthService)
    .useValue(fakeAuth)
    .overrideProvider(JOB_QUEUE)
    .useValue({ send: async () => 'job-1' })
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, bodyParser: false });
  await configureApp(app, config);
  await app.init();
  return app;
}

describe('config', () => {
  it('requires DATABASE_URL, AUTH_SECRET and CREDENTIALS_KEYS without echoing values', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL.*AUTH_SECRET.*CREDENTIALS_KEYS/s);
    try {
      loadConfig({ DATABASE_URL: 'mysql://u:hunter2@h/db', AUTH_SECRET: 'short-hunter2' });
    } catch (error) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });
  it('treats empty optional variables as unset (Compose passes "")', () => {
    const c = loadConfig({ DATABASE_URL: 'postgresql://h/db', AUTH_SECRET: 'x'.repeat(32), CREDENTIALS_KEYS: `v1:${Buffer.alloc(32).toString('base64')}`, TELEGRAM_BOT_TOKEN: '', TELEGRAM_BOT_USERNAME: '', TRUSTED_ORIGINS: '' });
    expect(c.telegramBotToken).toBeNull();
    expect(c.telegramBotUsername).toBeNull();
  });
  it('derives trusted origins and secure cookies from PUBLIC_URL', () => {
    const c = loadConfig({ ...process.env, DATABASE_URL: 'postgresql://h/db', AUTH_SECRET: 'x'.repeat(32), CREDENTIALS_KEYS: `v1:${Buffer.alloc(32).toString('base64')}`, PUBLIC_URL: 'https://tax.example.test/app', TRUSTED_ORIGINS: 'http://localhost:5173' });
    expect(c.trustedOrigins).toEqual(['https://tax.example.test', 'http://localhost:5173']);
    expect(c.secureCookies).toBe(true);
  });
});

describe('HTTP API', () => {
  let app: NestExpressApplication;
  let broken: NestExpressApplication;
  let signedIn: NestExpressApplication;
  beforeAll(async () => {
    app = await appWith();
    broken = await appWith({ ping: async () => Promise.reject(new Error('ECONNREFUSED secret-password')) });
    signedIn = await appWith({ user: { id: 'u-1', email: 'owner@example.test', name: 'Owner' } });
  });
  afterAll(async () => {
    await Promise.all([app?.close(), broken?.close(), signedIn?.close()]);
  });

  it('health is public and reports the database', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: 'ok', version: config.version });
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('health → 503 problem+json without connection details', async () => {
    const res = await request(broken.getHttpServer()).get('/api/v1/health').expect(503);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(JSON.parse(res.text)).toMatchObject({ status: 503, code: 'DATABASE_UNAVAILABLE' });
    expect(res.text).not.toContain('secret-password');
  });

  it('protected routes require a session', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/me').expect(401);
    expect(JSON.parse(res.text)).toMatchObject({ code: 'NOT_AUTHENTICATED' });
    await request(app.getHttpServer()).get('/api/v1/accounts').expect(401);
  });

  it('returns the session user', async () => {
    const res = await request(signedIn.getHttpServer()).get('/api/v1/me').expect(200);
    expect(res.body).toEqual({ id: 'u-1', email: 'owner@example.test', name: 'Owner' });
  });

  it('rejects state-changing requests from untrusted origins (CSRF)', async () => {
    const server = signedIn.getHttpServer();
    expect(JSON.parse((await request(server).post('/api/v1/accounts').send({ source: 'OKX_EU', label: 'x' }).expect(403)).text)).toMatchObject({ code: 'ORIGIN_NOT_TRUSTED' });
    await request(server).post('/api/v1/accounts').set('Origin', 'https://evil.example').send({}).expect(403);
  });

  it('validates input and never echoes submitted secrets', async () => {
    const res = await request(signedIn.getHttpServer())
      .put('/api/v1/accounts/00000000-0000-4000-8000-000000000000/credentials')
      .set('Origin', TEST_ORIGIN)
      .send({ apiKey: 'k', apiSecret: 'super-secret-value' })
      .expect(400);
    expect(JSON.parse(res.text)).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(res.text).not.toContain('super-secret-value');
    await request(signedIn.getHttpServer()).delete('/api/v1/accounts/not-a-uuid').set('Origin', TEST_ORIGIN).expect(400);
  });

  it('setup is closed once users exist and rejects wrong tokens', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/setup').expect(200)).body).toEqual({ required: false });
    const res = await request(app.getHttpServer())
      .post('/api/v1/setup')
      .set('Origin', TEST_ORIGIN)
      .send({ token: 'wrong', email: 'owner@example.test', name: 'Owner', password: 'correct horse battery' })
      .expect(403);
    expect(JSON.parse(res.text)).toMatchObject({ code: 'SETUP_ALREADY_DONE' });
  });

  it('reports that setup is required on a fresh instance with no users', async () => {
    const fresh = await appWith({ users: 0 });
    try {
      expect((await request(fresh.getHttpServer()).get('/api/v1/setup').expect(200)).body).toEqual({ required: true });
    } finally {
      await fresh.close();
    }
  });

  it('unknown routes → 404 problem; unexpected errors → generic 500', async () => {
    expect(JSON.parse((await request(app.getHttpServer()).get('/api/v1/nope').expect(404)).text)).toMatchObject({ code: 'NOT_FOUND' });
    const res = await request(app.getHttpServer()).get('/api/v1/boom').expect(500);
    expect(JSON.parse(res.text)).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(res.text).not.toContain('secret-password');
  });

  it('serves the OpenAPI document outside production', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/api/v1/health', '/api/v1/me', '/api/v1/accounts', '/api/v1/setup']));
  });
});
