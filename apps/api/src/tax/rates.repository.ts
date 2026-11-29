/**
 * NBP rates for a tax year, cached in PostgreSQL (FxRate = published rates, FxCoverage = days already
 * queried, including days without a table). Published rates never change, so the cache is permanent.
 */
import type { PrismaClient } from '@finoryt/database';
import { addDays, MemoryRateCache, NbpRateService, selectRateBefore, type FetchLike } from '@finoryt/integrations';
import type { AppliedFx } from '@finoryt/tax-engine';

const LOOKBACK_DAYS = 14;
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
        rates.map((r) => ({ currency, mid: r.mid.toFixed(), table: r.tableNo, effectiveDate: day(r.effectiveDate) })),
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
        data: known.rates.map((r) => ({ currency, effectiveDate: asDate(r.effectiveDate), tableNo: r.table, mid: r.mid })),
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
        return rate ? { currency, mid: rate.mid, table: rate.table, effectiveDate: rate.effectiveDate } : undefined;
      },
    };
  }
}
