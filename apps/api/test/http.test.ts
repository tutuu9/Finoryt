import 'reflect-metadata';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { DATABASE_PING } from '../src/database.module.js';

const config: AppConfig = loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://user:secret-password@localhost:1/none' });

@Controller('boom')
class BoomController {
  @Get()
  boom(): never {
    throw new Error('internal detail with secret-password');
  }
}

async function appWith(ping: () => Promise<void>): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config)], controllers: [BoomController] })
    .overrideProvider(DATABASE_PING)
    .useValue({ ping })
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await configureApp(app, config);
  await app.init();
  return app;
}

describe('config', () => {
  it('rejects a missing or non-PostgreSQL DATABASE_URL without echoing values', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    try {
      loadConfig({ DATABASE_URL: 'mysql://u:hunter2@h/db' });
    } catch (error) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });
  it('disables API docs in production by default', () => {
    expect(loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://h/db' }).apiDocs).toBe(false);
    expect(loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://h/db', API_DOCS: 'on' }).apiDocs).toBe(true);
  });
});

describe('HTTP API', () => {
  let healthy: INestApplication;
  let broken: INestApplication;
  beforeAll(async () => {
    healthy = await appWith(async () => undefined);
    broken = await appWith(async () => {
      throw new Error('connect ECONNREFUSED secret-password');
    });
  });
  afterAll(async () => {
    await healthy?.close();
    await broken?.close();
  });

  it('GET /api/v1/health → 200 when the database answers', async () => {
    const res = await request(healthy.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: 'ok', version: config.version });
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('GET /api/v1/health → 503 problem+json without connection details', async () => {
    const res = await request(broken.getHttpServer()).get('/api/v1/health').expect(503);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const body = JSON.parse(res.text) as Record<string, unknown>;
    expect(body).toMatchObject({ status: 503, code: 'DATABASE_UNAVAILABLE', title: 'Service Unavailable', instance: '/api/v1/health' });
    expect(res.text).not.toContain('secret-password');
  });

  it('unknown routes return a 404 problem', async () => {
    const res = await request(healthy.getHttpServer()).get('/api/v1/nope').expect(404);
    expect(JSON.parse(res.text)).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('unexpected errors return a generic 500 without internal details', async () => {
    const res = await request(healthy.getHttpServer()).get('/api/v1/boom').expect(500);
    expect(JSON.parse(res.text)).toEqual({ type: 'about:blank', title: 'Internal Server Error', status: 500, code: 'INTERNAL_ERROR', instance: '/api/v1/boom' });
    expect(res.text).not.toContain('secret-password');
  });

  it('serves the OpenAPI document outside production', async () => {
    const res = await request(healthy.getHttpServer()).get('/api/docs-json').expect(200);
    expect(res.body.paths).toHaveProperty('/api/v1/health');
  });
});
