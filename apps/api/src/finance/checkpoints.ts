import type { Prisma } from '@finoryt/database';
import { provenDays, type BalanceCheckpoint, type VerifiedStatement } from '@finoryt/ledger';
import { asDate, asDay } from './input.js';
import type { Entry } from './statement.js';

export async function readCheckpoints(tx: Prisma.TransactionClient, userId: string): Promise<BalanceCheckpoint[]> {
  const rows = await tx.balanceCheckpoint.findMany({
    where: { userId, account: { userId } },
    include: { account: { select: { label: true } } },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  return rows.map((c) => ({
    id: c.id,
    accountId: c.accountId,
    account: c.account.label,
    asset: c.asset,
    date: asDay(c.date),
    amount: c.amount.toFixed(),
    origin: c.origin,
  }));
}

/**
 * Stores the balances that a statement with a verified running balance proves: the first and the last day it alone
 * describes. Earlier STATEMENT values inside that range are recalculated, because a newer file can hold payments that
 * the bank booked later. A MANUAL value is never replaced.
 */
export async function storeStatementBalances(
  tx: Prisma.TransactionClient,
  userId: string,
  accountId: string,
  balances: VerifiedStatement[],
  entries: Entry[],
) {
  const ids = entries.flatMap((e) => [
    ...e.events.map((event) => event.id),
    ...(e.legacyKey ? [accountId + ':' + e.legacyKey] : []),
  ]);
  for (const balance of balances) {
    if (balance.status !== 'CONSISTENT') continue;
    const { asset, from, to } = balance;
    const others = await tx.ledgerEvent.findMany({
      where: {
        userId,
        accountId,
        status: 'ACTIVE',
        id: { notIn: ids },
        localDate: { gte: asDate(from), lte: asDate(to) },
        legs: { some: { asset } },
      },
      select: { localDate: true },
      distinct: ['localDate'],
    });
    const proven = provenDays(
      balance,
      others.map((e) => asDay(e.localDate)),
    );
    if (!proven) continue;
    const known = await tx.balanceCheckpoint.findMany({
      where: { userId, accountId, asset, date: { gte: asDate(proven.first), lte: asDate(proven.last) } },
    });
    const manual = new Set(known.filter((c) => c.origin === 'MANUAL').map((c) => asDay(c.date)));
    for (const day of new Set([proven.first, proven.last, ...known.map((c) => asDay(c.date))])) {
      if (manual.has(day)) continue;
      const key = { accountId, asset, date: asDate(day) };
      const amount = balance.on(day);
      await tx.balanceCheckpoint.upsert({
        where: { accountId_asset_date: key },
        create: { ...key, userId, amount, origin: 'STATEMENT' },
        update: { amount },
      });
    }
  }
}
