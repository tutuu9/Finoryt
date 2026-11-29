import { createHmac } from 'node:crypto';

export function hmacSha256Hex(secret: string, message: string): string {
  return createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

export function hmacSha256Base64(secret: string, message: string): string {
  return createHmac('sha256', secret).update(message, 'utf8').digest('base64');
}

export interface Credentials {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

/** Reads credentials from environment variables; never logs their values. */
export function credentialsFromEnv(prefix: string, env: NodeJS.ProcessEnv, needsPassphrase = false): Credentials {
  const apiKey = env[`${prefix}_API_KEY`];
  const apiSecret = env[`${prefix}_API_SECRET`];
  const passphrase = env[`${prefix}_API_PASSPHRASE`];
  const missing = [
    !apiKey && `${prefix}_API_KEY`,
    !apiSecret && `${prefix}_API_SECRET`,
    needsPassphrase && !passphrase && `${prefix}_API_PASSPHRASE`,
  ].filter(Boolean);
  if (missing.length > 0) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  const credentials: Credentials = { apiKey: apiKey as string, apiSecret: apiSecret as string };
  if (passphrase) credentials.passphrase = passphrase;
  return credentials;
}
