/** Conversions between database rows and ledger domain objects (shared by calculation and review). */
import type { Classification, LedgerEvent } from '@finoryt/ledger';

export interface EventRow {
  id: string;
  accountId: string;
  type: LedgerEvent['type'];
  channel: string | null;
  occurredAt: Date;
  rawKeys: string[];
  note: string | null;
  counterValueAmount?: { toFixed(): string } | null;
  counterValueCurrency?: string | null;
  account: { source: LedgerEvent['source'] };
  legs: { role: 'IN' | 'OUT' | 'FEE'; asset: string; quantity: { toFixed(): string } }[];
}

export interface ClassificationRow {
  eventId: string;
  kind: string;
  reviewStatus: Classification['reviewStatus'];
  ruleId: string;
  reasons: string[];
  lines: unknown;
}

export function toLedgerEvent(row: EventRow, adjustment?: LedgerEvent['adjustment']): LedgerEvent {
  return {
    id: row.id,
    source: row.account.source,
    accountId: row.accountId,
    type: row.type,
    ...(row.channel && { channel: row.channel as LedgerEvent['channel'] }),
    occurredAt: row.occurredAt.toISOString(),
    legs: row.legs.map((l) => ({ role: l.role, asset: l.asset, quantity: l.quantity.toFixed() })),
    rawKeys: row.rawKeys,
    ...(row.note && { note: row.note }),
    ...(row.counterValueAmount && row.counterValueCurrency && { counterValue: { amount: row.counterValueAmount.toFixed(), currency: row.counterValueCurrency } }),
    ...(adjustment && { adjustment }),
  };
}

export function toClassification(row: ClassificationRow): Classification {
  return {
    eventId: row.eventId,
    kind: row.kind as Classification['kind'],
    reviewStatus: row.reviewStatus,
    ruleId: row.ruleId,
    reasons: row.reasons,
    lines: (row.lines as Classification['lines']) ?? [],
  };
}
