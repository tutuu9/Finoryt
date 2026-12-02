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
