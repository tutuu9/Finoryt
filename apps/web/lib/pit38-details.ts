import type { Blocker, SnapshotEntry, SourceField } from './api.js';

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

export interface BlockerGroup {
  code: string;
  count: number;
  /** Affected operations, with the engine's explanation when it says more than the group title. */
  items: { href: string | null; detail: string | null }[];
}

/** One group per blocker code, so a hundred operations to review are one line instead of a hundred. */
export function groupBlockers(blockers: readonly Blocker[]): BlockerGroup[] {
  const groups = new Map<string, BlockerGroup>();
  for (const { code, message, entryIds = [] } of blockers) {
    const group = groups.get(code) ?? { code, count: 0, items: [] };
    groups.set(code, group);
    group.count += 1;
    // "Entry <id>: no NBP rate…" → "no NBP rate…": the link already identifies the operation.
    const detail = code === 'NEEDS_REVIEW' ? null : entryIds.reduce((text, id) => text.replace(`Entry ${id}: `, ''), message);
    for (const href of new Set(entryIds.map(operationHref))) {
      if ((href ?? detail) !== null && !group.items.some((item) => item.href === href && item.detail === detail)) group.items.push({ href, detail });
    }
    if (entryIds.length === 0 && code === 'INVALID_AMOUNT') group.items.push({ href: null, detail });
  }
  return [...groups.values()];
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
