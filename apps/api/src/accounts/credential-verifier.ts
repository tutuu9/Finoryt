/**
 * Checks a credential before it is stored. OKX EU exposes the key permission, so anything other than
 * exactly "read_only" is rejected. Bybit EU and MEXC have no such endpoint: those keys are stored as
 * "unverifiable" and the user is told to create read-only keys.
 */
import { assertReadOnly, NotReadOnlyKeyError, OkxEuClient } from '@finoryt/integrations';
import type { ApiCredentials } from './credential-cipher.js';

import type { SourceKind } from '@finoryt/ledger';
export type { SourceKind };

export type VerificationResult =
  | { status: 'verified'; permission: string }
  | { status: 'unverifiable'; permission: null; note: string }
  | { status: 'rejected'; code: 'NOT_READ_ONLY' | 'INVALID_CREDENTIALS'; detail: string };

export interface CredentialVerifier {
  verify(source: SourceKind, credentials: ApiCredentials): Promise<VerificationResult>;
}
export const CREDENTIAL_VERIFIER = Symbol('CREDENTIAL_VERIFIER');

export class ExchangeCredentialVerifier implements CredentialVerifier {
  async verify(source: SourceKind, credentials: ApiCredentials): Promise<VerificationResult> {
    if (source === 'OKX_EU') {
      if (!credentials.passphrase) return { status: 'rejected', code: 'INVALID_CREDENTIALS', detail: 'OKX requires an API passphrase.' };
      const client = new OkxEuClient({ credentials: { apiKey: credentials.apiKey, apiSecret: credentials.apiSecret, passphrase: credentials.passphrase } });
      try {
        await client.syncClock();
        await assertReadOnly(client);
        return { status: 'verified', permission: 'read_only' };
      } catch (error) {
        if (error instanceof NotReadOnlyKeyError) return { status: 'rejected', code: 'NOT_READ_ONLY', detail: 'The key can trade or withdraw. Create a key with the "Read" permission only.' };
        return { status: 'rejected', code: 'INVALID_CREDENTIALS', detail: 'OKX did not accept the key.' };
      }
    }
    if (source === 'BYBIT_EU' || source === 'MEXC' || source === 'TRADING_212') {
      return { status: 'unverifiable', permission: null, note: 'This exchange does not expose key permissions. Make sure the key is read-only.' };
    }
    return { status: 'rejected', code: 'INVALID_CREDENTIALS', detail: `${source} does not use API credentials.` };
  }
}
