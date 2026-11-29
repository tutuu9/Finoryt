import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CredentialCipher, maskKey } from '../src/accounts/credential-cipher.js';
import { parseCredentialKeys } from '../src/config.js';

const k1 = randomBytes(32);
const k2 = randomBytes(32);
// Random per run: no secret-looking literals in the repository.
const creds = { apiKey: `test-${randomBytes(8).toString('hex')}`, apiSecret: `synthetic-secret-${randomBytes(8).toString('hex')}`, passphrase: 'p' };

describe('CredentialCipher', () => {
  const cipher = new CredentialCipher(new Map([[1, k1]]));

  it('round-trips and never stores plaintext', () => {
    const sealed = cipher.seal('acc-1', creds);
    expect(sealed.ciphertext.toString('utf8')).not.toContain('synthetic-secret');
    expect(sealed.iv).toHaveLength(12);
    expect(cipher.open('acc-1', sealed)).toEqual(creds);
  });

  it('uses a fresh IV every time', () => {
    expect(cipher.seal('acc-1', creds).iv.equals(cipher.seal('acc-1', creds).iv)).toBe(false);
  });

  it('fails when the ciphertext is moved to another account (AAD) or tampered with', () => {
    const sealed = cipher.seal('acc-1', creds);
    expect(() => cipher.open('acc-2', sealed)).toThrow();
    const tampered = { ...sealed, ciphertext: Buffer.from(sealed.ciphertext) };
    tampered.ciphertext[0] = (tampered.ciphertext[0] as number) ^ 0xff;
    expect(() => cipher.open('acc-1', tampered)).toThrow();
  });

  it('rotates: new key encrypts, old key still decrypts, reseal upgrades', () => {
    const old = cipher.seal('acc-1', creds);
    const rotated = new CredentialCipher(new Map([[1, k1], [2, k2]]));
    expect(rotated.currentVersion).toBe(2);
    expect(rotated.open('acc-1', old)).toEqual(creds);
    const upgraded = rotated.reseal('acc-1', old);
    expect(upgraded.keyVersion).toBe(2);
    expect(new CredentialCipher(new Map([[2, k2]])).open('acc-1', upgraded)).toEqual(creds);
    expect(() => new CredentialCipher(new Map([[2, k2]])).open('acc-1', old)).toThrow(/v1 is not configured/);
  });

  it('masks keys for display', () => {
    expect(maskKey('abcd1234efgh5678')).toBe('abcd…78');
    expect(maskKey('short')).toBe('…');
  });
});

describe('parseCredentialKeys', () => {
  it('parses versioned base64 keys and rejects bad ones without echoing them', () => {
    const spec = `v1:${k1.toString('base64')},v2:${k2.toString('base64')}`;
    expect([...parseCredentialKeys(spec).keys()]).toEqual([1, 2]);
    expect(() => parseCredentialKeys('v1:c2hvcnQ=')).toThrow(/32 bytes/);
    expect(() => parseCredentialKeys(`v1:${k1.toString('base64')},v1:${k2.toString('base64')}`)).toThrow(/duplicate/);
    try {
      parseCredentialKeys('not-a-key-secret123');
    } catch (error) {
      expect((error as Error).message).not.toContain('secret123');
    }
  });
});
