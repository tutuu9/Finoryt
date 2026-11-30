import { z } from 'zod';

/** Runtime configuration from environment variables, validated at startup (fail fast). */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'DATABASE_URL must be a postgresql:// URL'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Public origin of the instance, e.g. https://finoryt.example.org (used for cookies and origin checks). */
  PUBLIC_URL: z.url('PUBLIC_URL must be an absolute URL').default('http://localhost:3000'),
  /** Extra trusted origins (comma separated), e.g. the web app in development. */
  TRUSTED_ORIGINS: z.string().optional(),
  /** Session signing secret, at least 32 characters (generate: openssl rand -base64 48). */
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
  /**
   * Credential encryption keys "v1:<base64 32 bytes>[,v2:<base64>]"; the highest version encrypts,
   * older versions only decrypt (rotation). Never stored in the database.
   */
  CREDENTIALS_KEYS: z.string().min(1, 'CREDENTIALS_KEYS is required'),
  /** Bot username without @ (for deep links); the bot token is only read by the bot process. */
  TELEGRAM_BOT_USERNAME: z.string().regex(/^[A-Za-z0-9_]{5,32}$/, 'TELEGRAM_BOT_USERNAME must be a bot username').optional(),
  /** Enables Mini App sign-in (initData validation). Never logged. */
  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[A-Za-z0-9_-]{30,}$/, 'TELEGRAM_BOT_TOKEN is malformed').optional(),
  /** OpenAPI UI at /api/docs; off by default in production. */
  API_DOCS: z.enum(['on', 'off']).optional(),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  databaseUrl: string;
  host: string;
  port: number;
  publicUrl: string;
  trustedOrigins: string[];
  secureCookies: boolean;
  authSecret: string;
  credentialKeys: Map<number, Buffer>;
  apiDocs: boolean;
  telegramBotUsername: string | null;
  telegramBotToken: string | null;
  version: string;
}

export const APP_VERSION = '0.0.0';

export function parseCredentialKeys(spec: string): Map<number, Buffer> {
  const keys = new Map<number, Buffer>();
  for (const part of spec.split(',').map((p) => p.trim()).filter(Boolean)) {
    const match = /^v(\d+):([A-Za-z0-9+/=_-]+)$/.exec(part);
    if (!match) throw new Error('CREDENTIALS_KEYS: entries must look like v1:<base64>');
    const key = Buffer.from(match[2] as string, 'base64');
    if (key.length !== 32) throw new Error(`CREDENTIALS_KEYS: key v${match[1]} must decode to 32 bytes`);
    const version = Number(match[1]);
    if (keys.has(version)) throw new Error(`CREDENTIALS_KEYS: duplicate version v${version}`);
    keys.set(version, key);
  }
  if (keys.size === 0) throw new Error('CREDENTIALS_KEYS: no keys');
  return keys;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Empty variables (e.g. `FOO=` or `${FOO:-}` in Compose) count as not set.
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== '')));
  if (!parsed.success) {
    // Names of invalid variables only — never their values.
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const c = parsed.data;
  const publicOrigin = new URL(c.PUBLIC_URL).origin;
  const extra = (c.TRUSTED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .map((o) => new URL(o).origin);
  return {
    nodeEnv: c.NODE_ENV,
    databaseUrl: c.DATABASE_URL,
    host: c.HOST,
    port: c.PORT,
    publicUrl: publicOrigin,
    trustedOrigins: [...new Set([publicOrigin, ...extra])],
    secureCookies: publicOrigin.startsWith('https://'),
    authSecret: c.AUTH_SECRET,
    credentialKeys: parseCredentialKeys(c.CREDENTIALS_KEYS),
    apiDocs: c.API_DOCS ? c.API_DOCS === 'on' : c.NODE_ENV !== 'production',
    telegramBotUsername: c.TELEGRAM_BOT_USERNAME ?? null,
    telegramBotToken: c.TELEGRAM_BOT_TOKEN ?? null,
    version: APP_VERSION,
  };
}
