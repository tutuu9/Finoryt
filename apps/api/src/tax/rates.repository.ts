/**
 * NBP rates for a tax year, cached in PostgreSQL (FxRate = published rates, FxCoverage = days already
 * queried, including days without a table). Published rates never change, so the cache is permanent.
 */
import type { PrismaClient } from '@finoryt/database';
import { addDays, MemoryRateCache, NbpRateService, selectRateBefore, type FetchLike } from '@finoryt/integrations';
import { lastBefore } from '@finoryt/ledger';
import type { AppliedFx } from '@finoryt/tax-engine';

const LOOKBACK_DAYS = 14;
/** NBP publishes archival rates since this day: https://api.nbp.pl/en.html (checked 2026-12-24). */
const FIRST_DAY = '2002-01-02';
const MAX_RANGE_DAYS = 93;
const TIMEOUT_MS = 10_000;
const day = (d: Date): string => d.toISOString().slice(0, 10);
const asDate = (s: string): Date => new Date(`${s}T00:00:00Z`);

export interface YearRates {
  resolve(currency: string, localDate: string): AppliedFx | undefined;
  warnings: string[];
}

export class RatesRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly fetch?: FetchLike,
    private readonly today: () => string = () => new Date().toISOString().slice(0, 10),
  ) {}

  /** Loads cached rates, fetches only missing ranges from NBP, persists them, returns a sync resolver. */
  async forYear(year: number, currencies: readonly string[]): Promise<YearRates> {
    const cache = new MemoryRateCache();
    const warnings: string[] = [];
    const from = addDays(`${year}-01-01`, -LOOKBACK_DAYS);
    const to = `${year}-12-31`;
    const service = new NbpRateService({ cache, today: this.today, ...(this.fetch && { fetch: this.fetch }) });

    for (const currency of currencies) {
      const [rates, covered] = await Promise.all([
        this.prisma.fxRate.findMany({ where: { currency, effectiveDate: { gte: asDate(from), lte: asDate(to) } } }),
        this.prisma.fxCoverage.findMany({ where: { currency, day: { gte: asDate(from), lte: asDate(to) } } }),
      ]);
      cache.seed(
        currency,
        rates.map((r) => ({ currency, mid: r.publishedMid ?? r.mid.toFixed(), table: r.tableNo, effectiveDate: day(r.effectiveDate) })),
        covered.map((c) => day(c.day)),
      );
      try {
        await service.prefetchYear(currency, year);
      } catch (error) {
        // Missing rates become MISSING_RATE blockers in the calculation — never guessed.
        warnings.push(`NBP rates for ${currency} could not be fetched: ${(error as Error).message.slice(0, 200)}`);
      }
      const known = cache.snapshot(currency);
      await this.prisma.fxRate.createMany({
        data: known.rates.map((r) => ({ currency, effectiveDate: asDate(r.effectiveDate), tableNo: r.table, mid: r.mid, publishedMid: r.mid })),
        skipDuplicates: true,
      });
      // Today's table may not be published yet: only past days are recorded as definitively checked.
      const today = this.today();
      await this.prisma.fxCoverage.createMany({ data: known.coveredDays.filter((d) => d < today).map((d) => ({ currency, day: asDate(d) })), skipDuplicates: true });
    }

    return {
      warnings,
      resolve: (currency, localDate) => {
        const candidates = cache.range(currency, addDays(localDate, -LOOKBACK_DAYS), addDays(localDate, -1));
        const rate = selectRateBefore(candidates, localDate);
        return rate && cache.covered(currency, rate.effectiveDate, addDays(localDate, -1)) ? { currency, mid: rate.mid, table: rate.table, effectiveDate: rate.effectiveDate } : undefined;
      },
    };
  }

  /**
   * Last published rates on or before any day of the range, for valuations. Never a tax input: art. 11a needs the rate
   * of the day before the event, see forYear. Today's table is left out, so every fetched day can be kept for good.
   * A person waits for the answer: after the first failure NBP is not asked again and cached rates are used.
   */
  async lastKnown(currencies: readonly string[], from: string, to: string) {
    const start = addDays(from, -LOOKBACK_DAYS);
    const first = start < FIRST_DAY ? FIRST_DAY : start;
    const yesterday = addDays(this.today(), -1);
    const last = to < yesterday ? to : yesterday;
    const request = this.fetch ?? fetch;
    const service = new NbpRateService({
      today: this.today,
      fetch: (input, init) => request(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
      retry: { maxAttempts: 2, baseDelayMs: 500 },
    });
    const series = new Map<string, { date: string; mid: string }[]>();
    let available = true;
    for (const currency of currencies) {
      const within = { gte: asDate(first), lte: asDate(last) };
      const covered = new Set((await this.prisma.fxCoverage.findMany({ where: { currency, day: within } })).map((c) => day(c.day)));
      for (let next = first; next <= last && available; next = addDays(next, 1)) {
        if (covered.has(next)) continue;
        const until = [addDays(next, MAX_RANGE_DAYS - 1), last].sort()[0]!;
        const rates = await service.fetchRange(currency, next, until).catch(() => undefined);
        if (!rates) {
          available = false;
          break;
        }
        const days: string[] = [];
        for (let d = next; d <= until; d = addDays(d, 1)) days.push(d);
        await this.prisma.fxRate.createMany({
          data: rates.map((r) => ({ currency, effectiveDate: asDate(r.effectiveDate), tableNo: r.table, mid: r.mid, publishedMid: r.mid })),
          skipDuplicates: true,
        });
        await this.prisma.fxCoverage.createMany({ data: days.map((d) => ({ currency, day: asDate(d) })), skipDuplicates: true });
        next = until;
      }
      const rows = await this.prisma.fxRate.findMany({ where: { currency, effectiveDate: within }, orderBy: { effectiveDate: 'asc' } });
      series.set(currency, rows.map((r) => ({ date: day(r.effectiveDate), mid: r.publishedMid ?? r.mid.toFixed() })));
    }
    return {
      /** False when NBP did not answer: recent rates may be missing. */
      available,
      on: (currency: string, date: string) => {
        const list = series.get(currency) ?? [];
        return list[lastBefore(list, date)];
      },
    };
  }
}
