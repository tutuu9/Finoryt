/**
 * Tells an API key that no longer works from any other failure (#50): retrying cannot fix the key, the user must.
 *
 * Official error tables, checked 2026-12-22:
 * - OKX: https://my.okx.com/docs-v5/en/ (error code → General class)
 * - Bybit: https://bybit-exchange.github.io/docs/v5/error (the EU docs have no error table of their own)
 * - MEXC: https://mexcdevelop.github.io/apidocs/spot_v3_en/ (error code). The docs say that a key without a linked
 *   IP address expires after 90 days, but not which code an expired key returns.
 */
import { BybitApiError } from './bybit-eu/client.js';
import { HttpError } from './core/http.js';
import { OkxApiError } from './okx-eu/client.js';
import type { TRADE_HISTORY } from './trade-history.js';

const KEY_CODES: Readonly<Record<keyof typeof TRADE_HISTORY, ReadonlySet<string>>> = {
  OKX_EU: new Set([
    '50101', // APIKey does not match current environment
    '50105', // passphrase incorrect
    '50110', // IP not in the key's whitelist
    '50111', // invalid OK-ACCESS-KEY
    '50113', // invalid signature
    '50119', // API key doesn't exist
    '50120', // no permission to use this function
  ]),
  BYBIT_EU: new Set([
    '10003', // API key is invalid
    '10004', // error sign
    '10005', // permission denied
    '10007', // user authentication failed
    '10010', // unmatched IP
    '33004', // api key has expired
  ]),
  MEXC: new Set([
    '401', // no authority
    '602', // signature verification failed
    '10072', // invalid access key
    '700001', // API-key format invalid
    '700002', // signature not valid
    '700006', // IP not in the white list
    '700007', // no permission to access the endpoint
  ]),
};

function errorCode(error: unknown): string | undefined {
  if (error instanceof OkxApiError) return error.code;
  if (error instanceof BybitApiError) return String(error.retCode);
  // The snippet may be cut off, so it cannot be parsed as JSON.
  if (error instanceof HttpError) return /"(?:code|retCode)"\s*:\s*"?(-?\d+)/.exec(error.bodySnippet ?? '')?.[1];
  return undefined;
}

export function isKeyRejected(source: keyof typeof TRADE_HISTORY, error: unknown): boolean {
  const code = errorCode(error);
  if (code !== undefined) return KEY_CODES[source].has(code);
  return error instanceof HttpError && error.status === 401;
}
