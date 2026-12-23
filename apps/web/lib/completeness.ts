import type { Completeness, DayRange, SourceProblem } from './api.js';

/** "1 stycznia – 24 września 2026" for calendar days that are already in Warsaw time. */
export function formatDayRange({ from, to }: DayRange, locale: string): string {
  const day = (value: string) => new Date(`${value}T00:00:00Z`);
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).formatRange(day(from), day(to));
}

export function countProblems(completeness: Completeness): number {
  return completeness.sources.reduce((sum, s) => sum + s.problems.length, 0) + completeness.unknownAssets.length;
}

/** Where the user can fix a problem: sync again, or add what the exchange API no longer returns. */
export function problemHref(problem: SourceProblem, year: number): { action: 'sync' | 'addOperation'; href: string } {
  return problem.code === 'TRADES_NOT_COVERED' || problem.code === 'RECORDS_NOT_MAPPED'
    ? { action: 'addOperation', href: `/operations/new?year=${year}` }
    : { action: 'sync', href: `/accounts?year=${year}` };
}

export function unknownAssetHref(asset: string, year: number): string {
  return `/operations?${new URLSearchParams({ year: String(year), review: 'NEEDS_REVIEW', q: asset })}`;
}
