import { Dec } from '@finoryt/shared';
import type { Activity } from './finance.js';

/** Balance stated by the bank, broker or exchange at the end of a calendar day (Europe/Warsaw). */
export interface BalanceCheckpoint {
  id: string;
  accountId: string;
  account: string;
  asset: string;
  date: string;
  /** Signed decimal string: an overdraft or a card debt is negative. */
  amount: string;
  origin: string;
}
interface Suspect {
  id: string;
  date: string;
  description: string;
  amount: string;
}
export interface BalanceCheck extends BalanceCheckpoint {
  status: 'OPENING' | 'MATCHED' | 'DIFFERENCE';
  /** Previous stated balance; null for the first one, which only fixes the opening balance. */
  since: string | null;
  /** Balance before the first recorded operation, implied by the first stated balance. */
  opening: string | null;
  /** Previous stated balance plus recorded operations. */
  expected: string | null;
  /** Stated minus expected. */
  difference: string | null;
  /** Single operations that equal the difference: duplicates or a different booking day. */
  suspects: Suspect[];
}
type Movement = { date: string; net: Dec; row: Activity };

const DAY = 86400000;
/** Banks may book a payment some days after it was made. */
const BOOKING_DAYS = 5;
const MAX_SUSPECTS = 5;
export const walletKey = (accountId: string, asset: string) => accountId + '|' + asset;
export const shiftDay = (date: string, days: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);

/** Signed change per asset. Fees always reduce the wallet. */
export function netByAsset(legs: Activity['legs']) {
  const nets = new Map<string, Dec>();
  for (const l of legs) {
    const n = new Dec(l.quantity);
    nets.set(l.asset, (nets.get(l.asset) ?? new Dec(0)).plus(l.role === 'IN' ? n : n.negated()));
  }
  return nets;
}

/**
 * Compares stated balances with recorded operations. Every comparison starts from the previous stated balance,
 * so one missing operation is reported once, in the interval where it happened. Nothing is corrected here.
 */
export function reconcileBalances(
  history: Activity[],
  checkpoints: BalanceCheckpoint[],
  excluded: ReadonlySet<string> = new Set(),
) {
  const stated = new Map<string, BalanceCheckpoint[]>();
  for (const c of [...checkpoints].sort((a, b) => a.date.localeCompare(b.date))) {
    const key = walletKey(c.accountId, c.asset);
    stated.set(key, [...(stated.get(key) ?? []), c]);
  }
  const movements = new Map<string, Movement[]>([...stated.keys()].map((key) => [key, []]));
  for (const row of history) {
    if (excluded.has(row.id)) continue;
    for (const [asset, net] of netByAsset(row.legs))
      if (!net.isZero()) movements.get(walletKey(row.accountId, asset))?.push({ date: row.date, net, row });
  }
  for (const list of movements.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  const checks: BalanceCheck[] = [];
  for (const [key, list] of stated) {
    const moves = movements.get(key)!;
    let next = 0;
    let previous: BalanceCheckpoint | undefined;
    for (const c of list) {
      let net = new Dec(0);
      while (next < moves.length && moves[next]!.date <= c.date) net = net.plus(moves[next++]!.net);
      const base = { ...c, amount: new Dec(c.amount).toFixed() };
      if (!previous) {
        const opening = new Dec(c.amount).minus(net).toFixed();
        checks.push({
          ...base,
          status: 'OPENING',
          since: null,
          opening,
          expected: null,
          difference: null,
          suspects: [],
        });
      } else {
        const expected = new Dec(previous.amount).plus(net);
        const difference = new Dec(c.amount).minus(expected);
        checks.push({
          ...base,
          status: difference.isZero() ? 'MATCHED' : 'DIFFERENCE',
          since: previous.date,
          opening: null,
          expected: expected.toFixed(),
          difference: difference.toFixed(),
          suspects: difference.isZero() ? [] : suspects(moves, previous.date, c.date, difference),
        });
      }
      previous = c;
    }
  }

  return {
    checks,
    /**
     * Balance at the end of the day, counted from the last stated balance before it or else back from the first one
     * after it. Undefined before the first recorded operation: nothing is known about earlier days.
     */
    balanceOn(accountId: string, asset: string, date: string): { amount: Dec; checkedOn: string } | undefined {
      const key = walletKey(accountId, asset);
      const list = stated.get(key);
      if (!list) return;
      const moves = movements.get(key)!;
      if (date < list[0]!.date && date < (moves[0]?.date ?? list[0]!.date)) return;
      const base = list.findLast((c) => c.date <= date) ?? list[0]!;
      let amount = new Dec(base.amount);
      for (const m of moves) {
        if (m.date > base.date && m.date <= date) amount = amount.plus(m.net);
        if (m.date > date && m.date <= base.date) amount = amount.minus(m.net);
      }
      return { amount, checkedOn: base.date };
    },
  };
}

function suspects(moves: Movement[], since: string, until: string, difference: Dec): Suspect[] {
  const from = shiftDay(since, -BOOKING_DAYS),
    to = shiftDay(until, BOOKING_DAYS);
  return moves
    .filter(
      (m) =>
        m.date > since && m.date <= until
          ? m.net.eq(difference.negated()) // recorded here, but not in the stated balance
          : m.date > from && m.date <= to && m.net.eq(difference), // stated here, but recorded on a nearby day
    )
    .slice(0, MAX_SUSPECTS)
    .map(({ row, net }) => ({
      id: row.id,
      date: row.date,
      description: row.description.slice(0, 100),
      amount: net.toFixed(),
    }));
}

/** One statement row as seen by one asset. */
export interface StatementRow {
  /** Source row number, for messages. */
  row: number;
  /** ISO instant, used only to order rows. */
  at: string;
  date: string;
  net: string;
  /** Running balance printed in this row; null when the row has none for this asset. */
  balance: string | null;
  /** Sub-account with its own running balance, e.g. a Revolut product. */
  series?: string;
}
export interface StatementBalance {
  asset: string;
  /**
   * BROKEN: a printed balance does not follow from the previous one.
   * UNCLEAR: the row order is ambiguous or the file mixes several running balances.
   */
  status: 'CONSISTENT' | 'BROKEN' | 'UNCLEAR';
  /** First source row that breaks the running balance. */
  row: number | null;
  from: string;
  to: string;
  opening: string | null;
  closing: string | null;
}
export interface VerifiedStatement extends StatementBalance {
  /** Balance by operation date: the opening balance plus every operation of the file dated on or before the day. */
  on(date: string): string;
}

function follow(rows: StatementRow[]): { opening: Dec; closing: Dec } | { broken: number } {
  let opening: Dec | undefined;
  let net = new Dec(0);
  for (const r of rows) {
    net = net.plus(r.net);
    if (r.balance === null) continue;
    if (!opening) opening = new Dec(r.balance).minus(net);
    else if (!opening.plus(net).eq(r.balance)) return { broken: r.row };
  }
  return { opening: opening!, closing: opening!.plus(net) };
}

/**
 * Verifies the running balance of one asset. Banks list operations from the oldest or from the newest, so the dates
 * choose the direction; rows sorted by time are the fallback when a day is listed the other way round.
 * The amounts decide whether an order fits. A balance is never repaired.
 */
export function statementBalance(asset: string, rows: StatementRow[]): VerifiedStatement | undefined {
  if (!rows.some((r) => r.balance !== null)) return;
  const dates = rows.map((r) => r.date).sort();
  const base = { asset, from: dates[0]!, to: dates.at(-1)!, opening: null, closing: null, on: () => '' };
  const unclear = { ...base, status: 'UNCLEAR', row: null } as const;
  if (new Set(rows.map((r) => r.series ?? '')).size > 1) return unclear;
  const reversed = [...rows].reverse();
  const byTime = (list: StatementRow[]) => [...list].sort((a, b) => a.at.localeCompare(b.at));
  const direction = rows[0]!.at.localeCompare(rows.at(-1)!.at);
  const listed = direction < 0 ? [rows] : direction > 0 ? [reversed] : [rows, reversed];
  for (const orders of [listed, [byTime(rows), byTime(reversed)]]) {
    const fits = orders.map(follow).filter((r) => 'opening' in r);
    const best = fits[0];
    if (!best) continue;
    // For example +100 and −100 on one day: both orders fit, but they end with different balances.
    if (fits.some((r) => !r.closing.eq(best.closing))) return unclear;
    return {
      ...base,
      status: 'CONSISTENT',
      row: null,
      opening: best.opening.toFixed(),
      closing: best.closing.toFixed(),
      on: (date) => rows.reduce((sum, r) => (r.date <= date ? sum.plus(r.net) : sum), best.opening).toFixed(),
    };
  }
  const result = follow(listed[0]!);
  return { ...base, status: 'BROKEN', row: 'broken' in result ? result.broken : null };
}

/**
 * Days for which the file alone fixes the balance by operation date. A payment is dated when it was made, but a bank
 * can book it later, in the next statement. Recorded operations missing from this file near its first or last day
 * therefore belong to a neighbouring statement, and the days they affect are left out.
 */
export function provenDays({ from, to }: Pick<StatementBalance, 'from' | 'to'>, others: Iterable<string>) {
  let first = from,
    last = to;
  const head = shiftDay(from, BOOKING_DAYS),
    tail = shiftDay(to, -BOOKING_DAYS);
  for (const date of others) {
    if (date >= from && date <= head && date > first) first = date;
    if (date >= tail && date <= to && date <= last) last = shiftDay(date, -1);
  }
  return first <= last ? { first, last } : undefined;
}
