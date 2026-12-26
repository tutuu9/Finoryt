import type { Prisma } from '@finoryt/database';
import type { Activity } from '@finoryt/ledger';

/** Active events of one owner, oldest first, with raw blockchain references for transfer matching. */
export async function readHistory(tx: Prisma.TransactionClient, userId: string, ids?: string[]) {
  const events = await tx.ledgerEvent.findMany({
    where: { userId, account: { userId }, status: 'ACTIVE', ...(ids && { id: { in: ids } }) },
    include: { legs: { orderBy: { position: 'asc' } }, account: { select: { label: true, source: true } } },
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
  });
  const network = events.filter((e) => e.type === 'TRANSFER_IN' || e.type === 'TRANSFER_OUT');
  const keys = [...new Set(network.flatMap((e) => e.rawKeys))];
  const hashes = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 2000) {
    const records = await tx.rawRecord.findMany({
      where: { userId, account: { userId }, syncRun: { userId }, idempotencyKey: { in: keys.slice(i, i + 2000) } },
      select: { accountId: true, idempotencyKey: true, payload: true },
    });
    for (const r of records) {
      const raw = r.payload as Record<string, unknown>;
      const hash = raw?.txId ?? raw?.Txid ?? raw?.txid;
      if (typeof hash === 'string' && hash.trim()) hashes.set(r.accountId + '|' + r.idempotencyKey, hash.trim());
    }
  }
  const refs = new Map<string, string>();
  for (const e of network) {
    const values = e.rawKeys.map((k) => hashes.get(e.accountId + '|' + k)).filter(Boolean);
    if (values.length === 1) refs.set(e.id, values[0]!);
  }
  const history: Activity[] = events.map((e) => ({
    id: e.id,
    accountId: e.accountId,
    account: e.account.label,
    source: e.account.source,
    date: e.localDate.toISOString().slice(0, 10),
    occurredAt: e.occurredAt.toISOString(),
    relatedAsset: e.relatedAsset,
    channel: e.channel,
    kind: e.financeKind ?? e.type,
    description: e.note ?? '',
    category: e.category,
    legs: e.legs.map((l) => ({ role: l.role, asset: l.asset, quantity: l.quantity.toFixed() })),
  }));
  return { history, refs };
}
