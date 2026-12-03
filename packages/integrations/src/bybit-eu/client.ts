/**
 * Bybit EU Tax API v3 client (the only data API documented for Bybit EU).
 * Docs: https://bybit-exchange.github.io/eu-docs/v3/intro and /eu-docs/tax/* (checked 2026-11-29).
 */
import { hmacSha256Hex, type Credentials } from '../core/crypto.js';
import { HttpClient, type FetchLike, type Logger, type PreparedRequest, type Sleep } from '../core/http.js';

export const BYBIT_EU_BASE_URL = 'https://api.bybit.eu';
export const BYBIT_EU_ALLOWED_HOSTS = ['api.bybit.eu', 'api.bytick.eu'] as const;

/** Only these read endpoints may be called (all are POST by Bybit's design but do not change account state). */
export const BYBIT_EU_TAX_PATHS = {
  registerTime: '/fht/compliance/tax/v3/private/registertime',
  create: '/fht/compliance/tax/v3/private/create',
  status: '/fht/compliance/tax/v3/private/status',
  url: '/fht/compliance/tax/v3/private/url',
} as const;
const ALLOWED_PATHS = new Set<string>(Object.values(BYBIT_EU_TAX_PATHS));

/**
 * 10006 = too many visits (rate limit). Assumption based on Bybit's general error table; not stated in EU docs.
 * 10016 = "Internal System Error", seen on report creation on a real account (2026-12-03); transient.
 */
const RETRYABLE_CODES = new Set([10006, 10016]);

const RECV_WINDOW = '10000';

export interface BybitEnvelope<T> {
  retCode: number;
  retMsg: string;
  result: T;
}

export class BybitApiError extends Error {
  constructor(readonly retCode: number, message: string, readonly path: string) {
    super(`Bybit EU ${path}: retCode ${retCode} ${message}`);
    this.name = 'BybitApiError';
  }
}

/** Prehash = timestamp + apiKey + recvWindow + (queryString | jsonBody); HMAC-SHA256 hex. */
export function bybitPrehash(timestamp: string, apiKey: string, recvWindow: string, request: Pick<PreparedRequest, 'method' | 'queryString' | 'bodyText'>): string {
  return `${timestamp}${apiKey}${recvWindow}${request.method === 'GET' ? request.queryString : request.bodyText}`;
}

export interface BybitClientOptions {
  credentials: Credentials;
  fetch?: FetchLike;
  sleep?: Sleep;
  now?: () => number;
  logger?: Logger;
}

/** Bybit EU has no documented server-time endpoint; retCode 10002 messages include `server_timestamp[ms]`. */
export function serverTimestampFromMessage(message: string): number | undefined {
  const match = /server_timestamp\[(\d{13})\]/.exec(message);
  return match ? Number(match[1]) : undefined;
}

export class BybitEuClient {
  private readonly http: HttpClient;
  private clockOffsetMs = 0;

  constructor(options: BybitClientOptions) {
    const { credentials } = options;
    const baseNow = options.now ?? Date.now;
    const now = (): number => baseNow() + this.clockOffsetMs;
    this.baseNow = baseNow;
    this.http = new HttpClient({
      baseUrl: BYBIT_EU_BASE_URL,
      allowedHosts: BYBIT_EU_ALLOWED_HOSTS,
      ...(options.fetch && { fetch: options.fetch }),
      ...(options.sleep && { sleep: options.sleep }),
      ...(options.logger && { logger: options.logger }),
      now: baseNow,
      isRetryableBody: (body) => RETRYABLE_CODES.has((body as BybitEnvelope<unknown> | undefined)?.retCode ?? -1),
      signer: (request) => {
        const timestamp = String(now());
        const sign = hmacSha256Hex(credentials.apiSecret, bybitPrehash(timestamp, credentials.apiKey, RECV_WINDOW, request));
        return {
          ...request,
          headers: {
            ...request.headers,
            'X-BAPI-API-KEY': credentials.apiKey,
            'X-BAPI-TIMESTAMP': timestamp,
            'X-BAPI-SIGN': sign,
            'X-BAPI-SIGN-TYPE': '2',
            'X-BAPI-RECV-WINDOW': RECV_WINDOW,
          },
        };
      },
    });
  }

  private readonly baseNow: () => number;

  async call<T>(path: string, body: Record<string, string>): Promise<T> {
    if (!ALLOWED_PATHS.has(path)) throw new Error(`Bybit EU path ${path} is not on the read-only allowlist`);
    for (let attempt = 1; ; attempt++) {
      const response = await this.http.request<BybitEnvelope<T>>({ method: 'POST', path, body, throttleKey: 'bybit-tax', minIntervalMs: 500 });
      if (response && response.retCode === 0) return response.result;
      const serverTs = response?.retCode === 10002 ? serverTimestampFromMessage(response.retMsg) : undefined;
      if (serverTs !== undefined && attempt === 1) {
        // Local clock drift: align with the server once and retry.
        this.clockOffsetMs = serverTs - this.baseNow();
        continue;
      }
      throw new BybitApiError(response?.retCode ?? -1, response?.retMsg ?? 'empty response', path);
    }
  }
}
