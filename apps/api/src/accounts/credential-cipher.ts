/**
 * Envelope encryption of exchange API credentials (docs/security/threat-model.md):
 * AES-256-GCM, random 96-bit IV per record, the account id as additional authenticated data
 * (a ciphertext copied to another account fails to decrypt), keys versioned for rotation.
 * Keys come from CREDENTIALS_KEYS and never touch the database or logs.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface ApiCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

export interface SealedCredential {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyVersion: number;
}

export class CredentialCipher {
  private readonly current: number;

  constructor(private readonly keys: ReadonlyMap<number, Buffer>) {
    if (keys.size === 0) throw new Error('No credential keys configured');
    for (const [version, key] of keys) if (key.length !== 32) throw new Error(`Credential key v${version} must be 32 bytes`);
    this.current = Math.max(...keys.keys());
  }

  get currentVersion(): number {
    return this.current;
  }

  seal(accountId: string, credentials: ApiCredentials): SealedCredential {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys.get(this.current) as Buffer, iv);
    cipher.setAAD(Buffer.from(`finoryt-credential:${accountId}`, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
    return { ciphertext, iv, authTag: cipher.getAuthTag(), keyVersion: this.current };
  }

  open(accountId: string, sealed: SealedCredential): ApiCredentials {
    const key = this.keys.get(sealed.keyVersion);
    if (!key) throw new Error(`Credential key v${sealed.keyVersion} is not configured`);
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.iv);
    decipher.setAAD(Buffer.from(`finoryt-credential:${accountId}`, 'utf8'));
    decipher.setAuthTag(sealed.authTag);
    const plain = Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plain) as ApiCredentials;
  }

  /** Re-encrypts with the current key (rotation). */
  reseal(accountId: string, sealed: SealedCredential): SealedCredential {
    return sealed.keyVersion === this.current ? sealed : this.seal(accountId, this.open(accountId, sealed));
  }
}

/** "abcd…yz" — enough to recognise a key, useless to an attacker. */
export function maskKey(apiKey: string): string {
  if (apiKey.length <= 8) return '…';
  return `${apiKey.slice(0, 4)}…${apiKey.slice(-2)}`;
}
