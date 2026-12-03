import type { SnapshotEntry, SourceField } from './api.js';

type IncludedEntry = SnapshotEntry & { pln: string };

export function entriesByField(entries: SnapshotEntry[] | undefined): Record<SourceField, IncludedEntry[]> {
  const grouped: Record<SourceField, IncludedEntry[]> = { revenue: [], costsYear: [] };
  for (const entry of entries ?? []) {
    if (entry.included && entry.field !== null && entry.pln !== null) {
      grouped[entry.field].push({ ...entry, pln: entry.pln });
    }
  }
  return grouped;
}

function eventIdForEntry(entryId: string): string | null {
  // Ledger classification and review line IDs append a suffix after the last colon.
  const separator = entryId.lastIndexOf(':');
  return separator > 0 && separator < entryId.length - 1 ? entryId.slice(0, separator) : null;
}

export function operationHref(entryId: string): string | null {
  const eventId = eventIdForEntry(entryId);
  return eventId ? `/operations/detail?id=${encodeURIComponent(eventId)}` : null;
}

export function blockerOperationHrefs(entryIds: readonly string[] = []): string[] {
  return [...new Set(entryIds.map(operationHref).filter((href) => href !== null))];
}

/** Locale-formats a decimal string without converting it to a float. */
export function formatDecimal(value: string, locale: string): string {
  const negative = value.startsWith('-');
  const [int = '0', frac = ''] = value.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'pl' ? ' ' : ',');
  return `${negative ? '-' : ''}${grouped}${frac ? (locale === 'pl' ? ',' : '.') + frac : ''}`;
}

/** Formats a decimal-string ratio such as "0.19" as a percentage ("19%") by shifting the decimal point. */
export function formatPercent(value: string, locale: string): string {
  const negative = value.startsWith('-');
  const [int = '0', frac = ''] = value.replace('-', '').split('.');
  const digits = `${int}${frac.padEnd(2, '0')}`;
  const whole = digits.slice(0, int.length + 2).replace(/^0+(?=\d)/, '');
  const rest = digits.slice(int.length + 2).replace(/0+$/, '');
  return `${formatDecimal(`${negative ? '-' : ''}${whole}${rest ? `.${rest}` : ''}`, locale)}${locale === 'pl' ? ' %' : '%'}`;
}
