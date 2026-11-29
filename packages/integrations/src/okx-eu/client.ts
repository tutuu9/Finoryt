/**
 * OKX EU (myOKX) read-only REST client.
 * Docs: https://my.okx.com/docs-v5/en/ (checked 2026-11-29). EU accounts must use eea.okx.com.
 */
import { hmacSha256Base64, type Credentials } from '../core/crypto.js';
import { HttpClient, type FetchLike, type Logger, type PreparedRequest, type Sleep } from '../core/http.js';

export const OKX_EU_BASE_URL = 'https://eea.okx.com';
export const OKX_EU_ALLOWED_HOSTS = ['eea.okx.com'] as const;

/** OKX error codes that mean "slow down / try again". 50011 = rate limit, 50013 = system busy. */
const RETRYABLE_CODES = new Set(['50011', '50013']);

export interface OkxEnvelope<T> {
  code: string;
  msg: string;
  data: T[];
}

export class OkxApiError extends Error {
  constructor(readonly code: string, message: string, readonly path: string) {
    super(`OKX ${path}: code ${code} ${message}`);
    this.name = 'OkxApiError';
  }
}

/** Prehash = timestamp + METHOD + requestPath(with query) + body; HMAC-SHA256, Base64. */
export function okxPrehash(timestamp: string, request: Pick<PreparedRequest, 'method' | 'path' | 'queryString' | 'bodyText'>): string {
  const requestPath = request.queryString ? `${request.path}?${request.queryString}` : request.path;
  return `${timestamp}${request.method}${requestPath}${request.bodyText}`;
}

export interface OkxClientOptions {
  credentials: Credentials;
  fetch?: FetchLike;
  sleep?: Sleep;
  now?: () => number;
  logger?: Logger;
}

export class OkxEuClient {
  private readonly http: HttpClient;
  private clockOffsetMs = 0;
  private readonly now: () => number;

  constructor(options: OkxClientOptions) {
    const { credentials } = options;
    if (!credentials.passphrase) throw new Error('OKX requires an API passphrase');
    this.now = options.now ?? Date.now;
    this.http = new HttpClient({
      baseUrl: OKX_EU_BASE_URL,
      allowedHosts: OKX_EU_ALLOWED_HOSTS,
      ...(options.fetch && { fetch: options.fetch }),
      ...(options.sleep && { sleep: options.sleep }),
      ...(options.logger && { logger: options.logger }),
      now: this.now,
      isRetryableBody: (body) => RETRYABLE_CODES.has((body as OkxEnvelope<unknown> | undefined)?.code ?? ''),
      signer: (request) => {
        const timestamp = new Date(this.now() + this.clockOffsetMs).toISOString();
        const sign = hmacSha256Base64(credentials.apiSecret, okxPrehash(timestamp, request));
        return {
          ...request,
          headers: {
            ...request.headers,
            'OK-ACCESS-KEY': credentials.apiKey,
            'OK-ACCESS-SIGN': sign,
            'OK-ACCESS-TIMESTAMP': timestamp,
            'OK-ACCESS-PASSPHRASE': credentials.passphrase as string,
          },
        };
      },
    });
  }

  /** Aligns the signing clock with the server (OKX rejects drift above 30 s). */
  async syncClock(): Promise<void> {
    const before = this.now();
    const body = await this.http.request<OkxEnvelope<{ ts: string }>>({ method: 'GET', path: '/api/v5/public/time', signed: false });
    const serverTs = Number(body.data[0]?.ts);
    if (Number.isFinite(serverTs)) this.clockOffsetMs = serverTs - Math.round((before + this.now()) / 2);
  }

  async get<T>(path: string, query: Record<string, string | undefined>, minIntervalMs: number): Promise<T[]> {
    const body = await this.http.request<OkxEnvelope<T>>({ method: 'GET', path, query, throttleKey: path, minIntervalMs });
    if (!body || body.code !== '0') throw new OkxApiError(body?.code ?? '?', body?.msg ?? 'empty response', path);
    return body.data;
  }

  async post<T>(path: string, payload: Record<string, string>, minIntervalMs: number): Promise<T[]> {
    const body = await this.http.request<OkxEnvelope<T>>({ method: 'POST', path, body: payload, throttleKey: path, minIntervalMs });
    if (!body || body.code !== '0') throw new OkxApiError(body?.code ?? '?', body?.msg ?? 'empty response', path);
    return body.data;
  }
}
