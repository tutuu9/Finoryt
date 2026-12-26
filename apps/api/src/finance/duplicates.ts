import type { PrismaClient } from '@finoryt/database';
import { groupKey } from '@finoryt/ledger';

// A reviewed overlap affects the next calculation only while both original
// exchange events are still active, owned and unchanged. Keep snapshots intact.
export async function duplicateIds(db: PrismaClient, userId: string) {
  const confirmed = await db.reconciliation.findMany({ where: { userId, kind: 'DUPLICATE', accepted: true } });
  if (!confirmed.length) return [];
  const ids = [...new Set(confirmed.flatMap((d) => d.ids))];
  const events = await db.ledgerEvent.findMany({
    where: { id: { in: ids }, userId, account: { userId }, financeKind: null, status: 'ACTIVE' },
    include: { legs: true },
  });
  const byId = new Map(
    events.map((e) => [
      e.id,
      {
        id: e.id,
        accountId: e.accountId,
        kind: e.type,
        occurredAt: e.occurredAt.toISOString(),
        legs: e.legs.map((l) => ({ asset: l.asset, role: l.role, quantity: l.quantity.toFixed() })),
      },
    ]),
  );
  return confirmed.flatMap((d) => {
    const a = byId.get(d.ids[0]!),
      b = byId.get(d.ids[1]!);
    if (!a || !b || a.accountId !== b.accountId || groupKey('DUPLICATE', [a, b]) !== d.key) return [];
    return d.ids.filter((id) => id !== d.keepId);
  });
}
