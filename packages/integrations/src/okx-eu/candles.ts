/**
 * Public daily closing prices of OKX EU. No account, API key or signature is involved.
 * "GET / Candlesticks history": https://my.okx.com/docs-v5/en/ (checked 2026-12-24), 20 requests per 2 s by IP.
 */
import { HttpClient, type FetchLike, type Sleep } from '../core/http.js';
import { DAY_MS } from '../core/time.js';
import { OKX_EU_ALLOWED_HOSTS, OKX_EU_BASE_URL, OkxApiError, type OkxEnvelope } from './client.js';

const PATH = '/api/v5/market/history-candles';
const PAGE = 300;
const TIMEOUT_MS = 10_000;
/** "Instrument ID doesn't exist", returned with HTTP 200. */
const UNKNOWN_PAIR = '51001';

export interface DailyClose {
  /** UTC day. */
  date: string;
  /** Decimal text exactly as published. */
  close: string;
}

export class OkxPublicPrices {
  private readonly http: HttpClient;

  constructor(options: { fetch?: FetchLike; sleep?: Sleep } = {}) {
    const request = options.fetch ?? ((input, init) => fetch(input, init));
    this.http = new HttpClient({
      baseUrl: OKX_EU_BASE_URL,
      allowedHosts: OKX_EU_ALLOWED_HOSTS,
      fetch: (input, init) => request(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
      ...(options.sleep && { sleep: options.sleep }),
      // A person waits for the answer. 50011 = rate limit, 50013 = system busy.
      retry: { maxAttempts: 3, baseDelayMs: 500, maxDelayMs: 2000 },
      isRetryableBody: (body) => ['50011', '50013'].includes((body as OkxEnvelope<unknown> | undefined)?.code ?? ''),
    });
  }

  /** Completed days from `from` to `to`, oldest first. Undefined when OKX has no such pair. */
  async dailyCloses(base: string, quote: string, from: string, to: string): Promise<DailyClose[] | undefined> {
    const start = Date.parse(from);
    const found: DailyClose[] = [];
    // `after` returns records earlier than the timestamp, newest first.
    for (let after = Date.parse(to) + DAY_MS; after > start;) {
      const body = await this.http.request<OkxEnvelope<string[]>>({
        method: 'GET',
        path: PATH,
        query: { instId: `${base}-${quote}`, bar: '1Dutc', limit: String(PAGE), after: String(after) },
        throttleKey: PATH,
        minIntervalMs: 110,
      });
      if (body?.code === UNKNOWN_PAIR) return undefined;
      if (body?.code !== '0') throw new OkxApiError(body?.code ?? '?', body?.msg ?? 'empty response', PATH);
      let oldest = after;
      for (const row of body.data) {
        const [opened = '', close = '', confirmed] = [row[0], row[4], row.at(-1)];
        if (!/^\d{13}$/.test(opened) || !/^\d+(\.\d+)?$/.test(close)) {
          throw new OkxApiError('0', 'unexpected candle format', PATH);
        }
        const time = Number.parseInt(opened, 10);
        oldest = Math.min(oldest, time);
        if (confirmed === '1' && time >= start) found.push({ date: new Date(time).toISOString().slice(0, 10), close });
      }
      if (body.data.length < PAGE || oldest === after) break;
      after = oldest;
    }
    return found.reverse();
  }
}
