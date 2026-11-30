import { randomBytes } from 'node:crypto';
import { applyMigrationsForTests, createPrismaClient } from '@finoryt/database';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { getContainerRuntimeClient } from 'testcontainers';
import { expect, it } from 'vitest';
import { CredentialCipher, maskKey } from '../src/accounts/credential-cipher.js';
import { openStoredCredential } from '../src/accounts/credential-store.js';
import { runCredentialRotation } from '../src/cli/rotate-credentials.js';

const dockerAvailable = await getContainerRuntimeClient().then(
  () => true,
  () => false,
);
if (!dockerAvailable && process.env.CI) throw new Error('Docker is required for integration tests in CI');

it.skipIf(!dockerAvailable)('rotates stored credentials to the current key and skips them on retry', { timeout: 180_000 }, async () => {
  const container = await new PostgreSqlContainer('postgres:17-alpine').start();
  const databaseUrl = container.getConnectionUri();
  const prisma = createPrismaClient(databaseUrl);
  try {
    await applyMigrationsForTests(databaseUrl);
    const oldKey = randomBytes(32);
    const newKey = randomBytes(32);
    const originalCipher = new CredentialCipher(new Map([[1, oldKey]]));
    const credentials = {
      apiKey: `synthetic-${randomBytes(8).toString('hex')}`,
      apiSecret: `synthetic-${randomBytes(12).toString('hex')}`,
    };
    const user = await prisma.user.create({ data: { email: 'rotation@example.test', name: 'Rotation test' } });
    const account = await prisma.exchangeAccount.create({ data: { userId: user.id, source: 'MEXC', label: 'Rotation test' } });
    const sealed = originalCipher.seal(account.id, credentials);
    await prisma.credential.create({
      data: {
        accountId: account.id,
        ciphertext: new Uint8Array(sealed.ciphertext),
        iv: new Uint8Array(sealed.iv),
        authTag: new Uint8Array(sealed.authTag),
        keyVersion: sealed.keyVersion,
        maskedKey: maskKey(credentials.apiKey),
      },
    });

    const env = {
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: randomBytes(48).toString('base64'),
      CREDENTIALS_KEYS: `v1:${oldKey.toString('base64')},v2:${newKey.toString('base64')}`,
    };

    expect(await runCredentialRotation(env)).toBe(1);
    const upgraded = await prisma.credential.findUniqueOrThrow({ where: { accountId: account.id } });
    expect(upgraded.keyVersion).toBe(2);
    expect(openStoredCredential(new CredentialCipher(new Map([[2, newKey]])), upgraded)).toEqual(credentials);
    expect(await runCredentialRotation(env)).toBe(0);
  } finally {
    await prisma.$disconnect();
    await container.stop();
  }
});
