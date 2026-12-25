/**
 * Minimal HTTP client shared by all exchange adapters.
 *
 * Guarantees:
 * - HTTPS only and a fixed host allowlist per adapter (SSRF protection, see docs/security/threat-model.md).
 * - Per-endpoint throttling and retries with exponential backoff (+ Retry-After).
 * - Signing happens on every attempt so timestamps stay fresh.
 * - Errors never contain request headers (which carry API keys and signatures).
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type Sleep = (ms: number) => Promise<void>;

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
}

export const silentLogger: Logger = { info: () => undefined, warn: () => undefined };

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface PreparedRequest {
  method: 'GET' | 'POST';
  path: string;
  /** Already-encoded query string without the leading "?". */
  queryString: string;
  bodyText: string;
  headers: Record<string, string>;
}

export type Signer = (request: PreparedRequest) => PreparedRequest;

export interface RequestSpec {
  method: 'GET' | 'POST';
  path: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
  /** Requests sharing a key are spaced by at least `minIntervalMs`. */
  throttleKey?: string;
  minIntervalMs?: number;
  signed?: boolean;
  /** Return the response body as text instead of parsed JSON (e.g. to keep decimal source text). */
  rawText?: boolean;
}

export interface HttpClientOptions {
  baseUrl: string;
  allowedHosts: readonly string[];
  signer?: Signer;
  /** Decides whether a parsed JSON body with HTTP 200 still means "retry later" (e.g. OKX code 50011). */
  isRetryableBody?: (body: unknown) => boolean;
  fetch?: FetchLike;
  sleep?: Sleep;
  now?: () => number;
  retry?: Partial<RetryPolicy>;
  logger?: Logger;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
    readonly path: string,
    readonly bodySnippet: string | undefined,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function buildQueryString(query: Record<string, string | undefined> | undefined): string {
  if (!query) return '';
  return Object.entries(query)
    .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

export function assertAllowedUrl(url: string, allowedHosts: readonly string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL`);
  }
  if (parsed.protocol !== 'https:') throw new Error(`Only HTTPS is allowed (got ${parsed.protocol})`);
  if (!allowedHosts.includes(parsed.hostname)) {
    throw new Error(`Host ${parsed.hostname} is not in the allowlist`);
  }
  return parsed;
}

function snippet(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

export class HttpClient {
  private readonly fetchImpl: FetchLike;
  private readonly sleep: Sleep;
  private readonly now: () => number;
  private readonly retry: RetryPolicy;
  private readonly logger: Logger;
  private readonly lastCall = new Map<string, number>();

  constructor(private readonly options: HttpClientOptions) {
    assertAllowedUrl(options.baseUrl, options.allowedHosts);
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    this.retry = { maxAttempts: 6, baseDelayMs: 1000, maxDelayMs: 60_000, ...options.retry };
    this.logger = options.logger ?? silentLogger;
  }

  async request<T = unknown>(spec: RequestSpec): Promise<T> {
    const bodyText = spec.body === undefined ? '' : JSON.stringify(spec.body);
    const queryString = buildQueryString(spec.query);

    for (let attempt = 1; ; attempt++) {
      await this.throttle(spec);

      let prepared: PreparedRequest = {
        method: spec.method,
        path: spec.path,
        queryString,
        bodyText,
        headers: spec.method === 'POST' ? { 'Content-Type': 'application/json' } : {},
      };
      if (spec.signed !== false && this.options.signer) prepared = this.options.signer(prepared);

      const url = `${this.options.baseUrl}${prepared.path}${prepared.queryString ? `?${prepared.queryString}` : ''}`;
      assertAllowedUrl(url, this.options.allowedHosts);

      let response: Response;
      try {
        const init: RequestInit = { method: prepared.method, headers: prepared.headers, redirect: 'error' };
        if (prepared.method === 'POST') init.body = prepared.bodyText;
        response = await this.fetchImpl(url, init);
      } catch (error) {
        if (attempt >= this.retry.maxAttempts) {
          throw new HttpError(`Network error after ${attempt} attempts: ${(error as Error).message}`, undefined, spec.path, undefined);
        }
        await this.backoff(attempt, undefined, spec.path, 'network error');
        continue;
      }

      const text = await response.text();
      const retryableStatus = response.status === 429 || response.status >= 500;
      if (!response.ok && !retryableStatus) {
        // Exchange error bodies carry only an error code and message — useful for diagnosis, no secrets.
        const detail = text ? `: ${snippet(text)}` : '';
        throw new HttpError(`HTTP ${response.status} for ${spec.method} ${spec.path}${detail}`, response.status, spec.path, snippet(text));
      }

      if (response.ok && spec.rawText) return text as T;

      let parsed: unknown = undefined;
      if (response.ok) {
        try {
          parsed = text === '' ? undefined : JSON.parse(text);
        } catch {
          throw new HttpError(`Invalid JSON from ${spec.path}`, response.status, spec.path, snippet(text));
        }
      }

      const retryableBody = response.ok && this.options.isRetryableBody?.(parsed) === true;
      if (retryableStatus || retryableBody) {
        if (attempt >= this.retry.maxAttempts) {
          throw new HttpError(`Gave up after ${attempt} attempts on ${spec.path}`, response.status, spec.path, snippet(text));
        }
        await this.backoff(attempt, retryAfterMs(response), spec.path, retryableBody ? 'rate limited (body code)' : `HTTP ${response.status}`);
        continue;
      }

      return parsed as T;
    }
  }

  private async throttle(spec: RequestSpec): Promise<void> {
    if (!spec.throttleKey || !spec.minIntervalMs) return;
    const last = this.lastCall.get(spec.throttleKey);
    const now = this.now();
    const scheduled = last === undefined ? now : Math.max(now, last + spec.minIntervalMs);
    this.lastCall.set(spec.throttleKey, scheduled);
    if (scheduled > now) await this.sleep(scheduled - now);
  }

  private async backoff(attempt: number, hintMs: number | undefined, path: string, reason: string): Promise<void> {
    const exponential = Math.min(this.retry.maxDelayMs, this.retry.baseDelayMs * 2 ** (attempt - 1));
    const delay = hintMs !== undefined ? Math.min(this.retry.maxDelayMs, hintMs) : exponential;
    this.logger.warn(`${path}: ${reason}, retry ${attempt}/${this.retry.maxAttempts - 1} in ${Math.round(delay / 1000)}s`);
    await this.sleep(delay);
  }
}

/** Downloads a file returned by an exchange (pre-signed link). Never sends credentials. */
export async function downloadBinary(
  url: string,
  isAllowedHost: (hostname: string) => boolean,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('Only HTTPS downloads are allowed');
  if (!isAllowedHost(parsed.hostname)) throw new Error(`Download host ${parsed.hostname} is not allowed`);
  const response = await fetchImpl(url, { method: 'GET' });
  if (!response.ok) throw new HttpError(`Download failed with HTTP ${response.status}`, response.status, parsed.pathname, undefined);
  return { bytes: new Uint8Array(await response.arrayBuffer()), contentType: response.headers.get('content-type') };
}
