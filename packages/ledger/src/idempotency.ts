/**
 * Idempotency keys for raw records (docs/architecture/data-model.md#idempotency).
 *
 * 1. With a stable external id:  ext:<dataset>:<externalId>
 * 2. Without one:                hash:<dataset>:<sha256(canonical payload)>:<occurrence>
 *    `occurrence` counts identical payloads within ONE batch (file or sync run), so re-importing the
 *    same batch yields the same keys (no duplicates) while two legitimate identical trades in one
 *    batch are both kept. Identical rows across different batches are left to duplicate suggestions.
 */
import { canonicalJson, sha256Hex } from '@finoryt/shared';

export interface KeyInput {
  dataset: string;
  externalId?: string | undefined;
  payload: Record<string, unknown>;
}

export function assignIdempotencyKeys(records: readonly KeyInput[]): string[] {
  const occurrences = new Map<string, number>();
  return records.map((record) => {
    if (record.externalId) return `ext:${record.dataset}:${record.externalId}`;
    const digest = sha256Hex(canonicalJson(record.payload));
    const base = `${record.dataset}:${digest}`;
    const n = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, n);
    return `hash:${base}:${n}`;
  });
}

/** Keeps the first record per key; returns kept records and the number of duplicates skipped. */
export function dedupeByKey<T extends { idempotencyKey: string }>(existingKeys: ReadonlySet<string>, records: readonly T[]): { fresh: T[]; duplicates: number } {
  const seen = new Set(existingKeys);
  const fresh: T[] = [];
  let duplicates = 0;
  for (const record of records) {
    if (seen.has(record.idempotencyKey)) {
      duplicates++;
      continue;
    }
    seen.add(record.idempotencyKey);
    fresh.push(record);
  }
  return { fresh, duplicates };
}
