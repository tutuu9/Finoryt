/**
 * MEXC Spot v3 read-only client. Docs: https://mexcdevelop.github.io/apidocs/spot_v3_en/ (checked 2026-11-29).
 */
import { hmacSha256Hex, type Credentials } from '../core/crypto.js';
import { HttpClient, type FetchLike, type Logger, type Sleep } from '../core/http.js';

export const MEXC_BASE_URL = 'https://api.mexc.com';
export const MEXC_ALLOWED_HOSTS = ['api.mexc.com'] as const;
const RECV_WINDOW = '10000';

/** Signature = hex(HMAC-SHA256(secret, totalParams)); appended as the last query parameter. */
export function mexcSignQuery(secret: string, queryString: string): string {
  return `${queryString}&signature=${hmacSha256Hex(secret, queryString)}`;
}

export interface MexcClientOptions {
  credentials: Credentials;
  fetch?: FetchLike;
  sleep?: Sleep;
  now?: () => number;
  logger?: Logger;
}

export class MexcClient {
  private readonly http: HttpClient;
  private clockOffsetMs = 0;
  private readonly now: () => number;

  constructor(options: MexcClientOptions) {
    const { credentials } = options;
    this.now = options.now ?? Date.now;
    this.http = new HttpClient({
      baseUrl: MEXC_BASE_URL,
      allowedHosts: MEXC_ALLOWED_HOSTS,
      ...(options.fetch && { fetch: options.fetch }),
      ...(options.sleep && { sleep: options.sleep }),
      ...(options.logger && { logger: options.logger }),
      now: this.now,
      signer: (request) => {
        const base = [request.queryString, `recvWindow=${RECV_WINDOW}`, `timestamp=${this.now() + this.clockOffsetMs}`]
          .filter(Boolean)
          .join('&');
        return {
          ...request,
          queryString: mexcSignQuery(credentials.apiSecret, base),
          headers: { ...request.headers, 'X-MEXC-APIKEY': credentials.apiKey },
        };
      },
    });
  }

  async syncClock(): Promise<void> {
    const before = this.now();
    const body = await this.http.request<{ serverTime?: number }>({ method: 'GET', path: '/api/v3/time', signed: false });
    if (typeof body?.serverTime === 'number') this.clockOffsetMs = body.serverTime - Math.round((before + this.now()) / 2);
  }

  /** GET only — this client has no way to send state-changing requests. */
  get<T>(path: string, query: Record<string, string | undefined> = {}, signed = true, minIntervalMs = 120): Promise<T> {
    return this.http.request<T>({ method: 'GET', path, query, signed, throttleKey: path, minIntervalMs });
  }
}
