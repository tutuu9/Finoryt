import { pathToFileURL } from 'node:url';
import { createPrismaClient } from '@finoryt/database';
import { AccountsService } from '../accounts/accounts.module.js';
import { CredentialCipher } from '../accounts/credential-cipher.js';
import { ExchangeCredentialVerifier } from '../accounts/credential-verifier.js';
import { loadConfig } from '../config.js';

export async function runCredentialRotation(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const config = loadConfig(env);
  const prisma = createPrismaClient(config.databaseUrl);
  try {
    const accounts = new AccountsService(
      prisma,
      new CredentialCipher(config.credentialKeys),
      new ExchangeCredentialVerifier(),
    );
    return await accounts.rotateAll();
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length > 2) {
    console.error('Usage: pnpm credentials:rotate');
    process.exitCode = 1;
  } else {
    try {
      const rotated = await runCredentialRotation();
      console.log(`Rotated ${rotated} credential(s).`);
    } catch {
      console.error('Credential rotation failed. Check database access and the configured key versions.');
      process.exitCode = 1;
    }
  }
}
