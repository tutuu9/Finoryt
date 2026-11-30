import { randomBytes } from 'node:crypto';
import { loadConfig, type AppConfig } from '../src/config.js';

export const TEST_ORIGIN = 'http://localhost:3000';

/** Synthetic configuration; secrets are random per test run. */
export function testConfig(databaseUrl = 'postgresql://user:secret-password@localhost:1/none', extra: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    PUBLIC_URL: TEST_ORIGIN,
    AUTH_SECRET: randomBytes(48).toString('base64'),
    CREDENTIALS_KEYS: `v1:${randomBytes(32).toString('base64')}`,
    ...extra,
  });
}
