/**
 * Validation of Telegram Mini App `initData` (https://core.telegram.org/bots/webapps,
 * "Validating data received via the Mini App", checked 2026-11-29):
 *   data_check_string = all received fields except `hash`, sorted by key, "key=value" joined by "\n"
 *   secret_key        = HMAC_SHA256(key = "WebAppData", message = bot_token)
 *   hash              = hex(HMAC_SHA256(key = secret_key, message = data_check_string))
 * `initDataUnsafe` from the client is never trusted.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export type InitDataResult =
  | { ok: true; telegramUserId: bigint; authDate: number }
  | { ok: false; reason: 'MALFORMED' | 'BAD_SIGNATURE' | 'EXPIRED' | 'NO_USER' };

export const INIT_DATA_MAX_AGE_SECONDS = 3600;

export function dataCheckString(params: URLSearchParams): string {
  return [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
}

export function signInitData(params: URLSearchParams, botToken: string): string {
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  return createHmac('sha256', secret).update(dataCheckString(params)).digest('hex');
}

export function validateInitData(raw: string, botToken: string, nowSeconds = Math.floor(Date.now() / 1000), maxAge = INIT_DATA_MAX_AGE_SECONDS): InitDataResult {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 4096) return { ok: false, reason: 'MALFORMED' };
  const params = new URLSearchParams(raw);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, reason: 'MALFORMED' };

  const expected = Buffer.from(signInitData(params, botToken), 'hex');
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return { ok: false, reason: 'BAD_SIGNATURE' };

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || nowSeconds - authDate > maxAge || authDate - nowSeconds > 60) return { ok: false, reason: 'EXPIRED' };

  try {
    const user = JSON.parse(params.get('user') ?? '') as { id?: unknown };
    if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0) return { ok: false, reason: 'NO_USER' };
    return { ok: true, telegramUserId: BigInt(user.id), authDate };
  } catch {
    return { ok: false, reason: 'NO_USER' };
  }
}
