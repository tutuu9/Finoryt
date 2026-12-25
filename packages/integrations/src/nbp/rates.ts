/**
 * NBP table A mid rates for art. 11a ustawy o PIT: the average rate from the last business day
 * preceding the event day. Docs: https://api.nbp.pl/en.html (checked 2026-11-29).
 *
 * No holiday calendar is needed: NBP does not publish tables on weekends and holidays, so the
 * latest table strictly before the event date is the last business day.
 */
import { HttpClient, HttpError, type FetchLike, type RetryPolicy, type Sleep } from '../core/http.js';
import { DAY_MS } from '../core/time.js';

export const NBP_BASE_URL = 'https://api.nbp.pl';
export const NBP_ALLOWED_HOSTS = ['api.nbp.pl'] as const;
const MAX_RANGE_DAYS = 93; // "a single enquiry cannot cover a period longer than 93 days"
const LOOKBACK_DAYS = 14;

export interface NbpRate {
  currency: string;
  /** Decimal string exactly as published (never parsed through a JS number). */
  mid: string;
  /** Table number, e.g. "002/A/NBP/2026". */
  table: string;
  effectiveDate: string;
}

export interface RateCache {
  get(currency: string, effectiveDate: string): NbpRate | undefined;
  /** Rates for a currency with effectiveDate in [from, to] (inclusive), any order. */
  range(currency: string, from: string, to: string): NbpRate[];
  /** Marks [from, to] as fully fetched (so missing days are known to have no table). */
  put(currency: string, from: string, to: string, rates: NbpRate[]): void;
  covered(currency: string, from: string, to: string): boolean;
}

/** In-memory cache; the app will provide a PostgreSQL-backed implementation (FxRate table). */
export class MemoryRateCache implements RateCache {
  private readonly rates = new Map<string, NbpRate>();
  private readonly fetched = new Map<string, Set<string>>();

  get(currency: string, effectiveDate: string): NbpRate | undefined {
    return this.rates.get(`${currency}:${effectiveDate}`);
  }
  range(currency: string, from: string, to: string): NbpRate[] {
    return [...this.rates.values()].filter((r) => r.currency === currency && r.effectiveDate >= from && r.effectiveDate <= to);
  }
  put(currency: string, from: string, to: string, rates: NbpRate[]): void {
    for (const r of rates) this.rates.set(`${currency}:${r.effectiveDate}`, r);
    const days = this.fetched.get(currency) ?? new Set<string>();
    for (const d of eachDay(from, to)) days.add(d);
    this.fetched.set(currency, days);
  }
  covered(currency: string, from: string, to: string): boolean {
    const days = this.fetched.get(currency);
    return !!days && eachDay(from, to).every((d) => days.has(d));
  }

  /** Loads previously persisted state (e.g. from the FxRate / FxCoverage tables). */
  seed(currency: string, rates: readonly NbpRate[], coveredDays: readonly string[]): void {
    for (const r of rates) this.rates.set(`${currency}:${r.effectiveDate}`, r);
    const days = this.fetched.get(currency) ?? new Set<string>();
    for (const d of coveredDays) days.add(d);
    this.fetched.set(currency, days);
  }

  /** Everything known for a currency, for persisting back to the database. */
  snapshot(currency: string): { rates: NbpRate[]; coveredDays: string[] } {
    return {
      rates: [...this.rates.values()].filter((r) => r.currency === currency),
      coveredDays: [...(this.fetched.get(currency) ?? [])].sort(),
    };
  }
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Latest rate with effectiveDate strictly before eventDate (pure). */
export function selectRateBefore(rates: readonly NbpRate[], eventDate: string): NbpRate | undefined {
  let best: NbpRate | undefined;
  for (const r of rates) if (r.effectiveDate < eventDate && (!best || r.effectiveDate > best.effectiveDate)) best = r;
  return best;
}

/** Parses an NBP JSON response keeping `mid` as the exact source text. */
export function parseNbpRates(text: string, currency: string): NbpRate[] {
  type Raw = { code?: string; rates?: { no: string; effectiveDate: string; mid: string }[] };
  const parsed = JSON.parse(text, (key, value, context?: { source?: string }) =>
    key === 'mid' ? (context?.source ?? String(value)) : value,
  ) as Raw;
  if (parsed.code && parsed.code.toUpperCase() !== currency) throw new Error(`NBP returned ${parsed.code}, expected ${currency}`);
  return (parsed.rates ?? []).map((r) => {
    if (!/^\d+(\.\d+)?$/.test(r.mid)) throw new Error(`Unexpected NBP mid value for ${currency} ${r.effectiveDate}`);
    return { currency, mid: r.mid, table: r.no, effectiveDate: r.effectiveDate };
  });
}

export interface NbpRateServiceOptions {
  cache?: RateCache;
  fetch?: FetchLike;
  sleep?: Sleep;
  /** Today's date (YYYY-MM-DD) — ranges never go beyond it. */
  today?: () => string;
  /** Fewer attempts for requests a user waits for. */
  retry?: Partial<RetryPolicy>;
}

export type RateLookup = { status: 'found'; rate: NbpRate } | { status: 'missing'; reason: string };

export class NbpRateService {
  private readonly http: HttpClient;
  private readonly cache: RateCache;
  private readonly today: () => string;

  constructor(options: NbpRateServiceOptions = {}) {
    this.cache = options.cache ?? new MemoryRateCache();
    this.today = options.today ?? (() => new Date().toISOString().slice(0, 10));
    this.http = new HttpClient({
      baseUrl: NBP_BASE_URL,
      allowedHosts: NBP_ALLOWED_HOSTS,
      ...(options.fetch && { fetch: options.fetch }),
      ...(options.sleep && { sleep: options.sleep }),
      ...(options.retry && { retry: options.retry }),
    });
  }

  /** Fetches table A rates for [from, to] (≤ 93 days). 404 means "no table in this range". */
  async fetchRange(currency: string, from: string, to: string): Promise<NbpRate[]> {
    const code = currency.toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) throw new Error(`Invalid currency code ${currency}`);
    const span = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
    if (span > MAX_RANGE_DAYS || span < 1) throw new Error(`NBP range must be 1–${MAX_RANGE_DAYS} days`);
    let text: string;
    try {
      const body = await this.http.request<unknown>({
        method: 'GET',
        path: `/api/exchangerates/rates/a/${code.toLowerCase()}/${from}/${to}/`,
        query: { format: 'json' },
        throttleKey: 'nbp',
        minIntervalMs: 100,
        rawText: true,
      });
      text = body as string;
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        this.cache.put(code, from, to, []);
        return [];
      }
      throw error;
    }
    const rates = parseNbpRates(text, code);
    this.cache.put(code, from, to, rates);
    return rates;
  }

  /** Rate for an event on `eventDate` (Europe/Warsaw local date): last table strictly before it. */
  async rateForEvent(currency: string, eventDate: string): Promise<RateLookup> {
    const code = currency.toUpperCase();
    if (code === 'PLN') return { status: 'missing', reason: 'PLN needs no conversion' };
    const to = addDays(eventDate, -1);
    const from = addDays(eventDate, -LOOKBACK_DAYS);
    const today = this.today();
    if (from > today) return { status: 'missing', reason: `event ${eventDate} is in the future` };
    const end = to < today ? to : today;
    if (!this.cache.covered(code, from, end)) await this.fetchRange(code, from, end);
    const rate = selectRateBefore(this.cache.range(code, from, end), eventDate);
    return rate
      ? { status: 'found', rate }
      : { status: 'missing', reason: `no NBP table A rate for ${code} in ${from}…${end}` };
  }

  /** Prefetches a whole tax year (plus the lookback before 1 January) in ≤ 93-day chunks. */
  async prefetchYear(currency: string, year: number): Promise<number> {
    const code = currency.toUpperCase();
    let count = 0;
    const last = `${year}-12-31` < this.today() ? `${year}-12-31` : this.today();
    for (let from = addDays(`${year}-01-01`, -LOOKBACK_DAYS); from <= last; from = addDays(from, MAX_RANGE_DAYS)) {
      const candidate = addDays(from, MAX_RANGE_DAYS - 1);
      const to = candidate < last ? candidate : last;
      if (!this.cache.covered(code, from, to)) count += (await this.fetchRange(code, from, to)).length;
    }
    return count;
  }
}
