import type { CredentialCipher, ApiCredentials } from './credential-cipher.js';

export interface StoredCredentialRow {
  accountId: string;
  ciphertext: Uint8Array;
  iv: Uint8Array;
  authTag: Uint8Array;
  keyVersion: number;
}

/** Decrypts a stored credential row (account id is the AAD, see credential-cipher.ts). */
export function openStoredCredential(cipher: CredentialCipher, row: StoredCredentialRow): ApiCredentials {
  return cipher.open(row.accountId, {
    ciphertext: Buffer.from(row.ciphertext),
    iv: Buffer.from(row.iv),
    authTag: Buffer.from(row.authTag),
    keyVersion: row.keyVersion,
  });
}
