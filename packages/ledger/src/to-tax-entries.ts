/**
 * Bridges classified ledger events to tax-engine entries for one tax year.
 * FX is resolved synchronously from prefetched NBP rates (see packages/integrations/src/nbp).
 */
import { warsawLocalDate } from '@finoryt/shared';
import type { AppliedFx, TaxEntry } from '@finoryt/tax-engine';
import type { Classification, LedgerEvent } from './types.js';

/** Returns the NBP rate published strictly before `localDate`, or undefined when unknown. */
export type FxResolver = (currency: string, localDate: string) => AppliedFx | undefined;

export interface TaxYearEntries {
  entries: TaxEntry[];
  /** Events of the year that still need review (their lines are passed as NEEDS_REVIEW entries too). */
  reviewEventIds: string[];
}

export function toTaxEntries(
  taxYear: number,
  events: readonly LedgerEvent[],
  classifications: ReadonlyMap<string, Classification>,
  fx: FxResolver,
): TaxYearEntries {
  const entries: TaxEntry[] = [];
  const reviewEventIds: string[] = [];

  for (const event of events) {
    const localDate = warsawLocalDate(event.occurredAt);
    if (Number.parseInt(localDate.slice(0, 4), 10) !== taxYear) continue;
    const classification = classifications.get(event.id);

    if (!classification || classification.kind === 'NEEDS_REVIEW' || classification.reviewStatus === 'NEEDS_REVIEW') {
      reviewEventIds.push(event.id);
      // One NEEDS_REVIEW entry per event keeps the report preliminary and points to the event.
      entries.push({ id: `${event.id}:review`, taxKind: 'NEEDS_REVIEW', localDate, amount: '0', currency: 'PLN' });
      if (!classification) continue;
    }

    for (const l of classification.lines) {
      if (l.taxKind === 'NEEDS_REVIEW') continue; // already represented by the event-level review entry
      const currency = l.currency.toUpperCase();
      const entry: TaxEntry = { id: l.id, taxKind: l.taxKind, localDate, amount: l.amount, currency };
      if (currency !== 'PLN') {
        const rate = fx(currency, localDate);
        if (rate) entry.fx = rate;
      }
      entries.push(entry);
    }
  }
  return { entries, reviewEventIds };
}
