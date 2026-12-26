import type { PrismaClient } from '@finoryt/database';
import type { OkxPublicPrices } from '@finoryt/integrations';
import { FIAT_CURRENCIES, shiftDay, type Activity, type BalanceCheckpoint } from '@finoryt/ledger';
import { Dec } from '@finoryt/shared';
import { asDate, asDay } from './input.js';

/** Quote currencies in order of preference. Stablecoins get a price in EUR of their own; no peg is assumed. */
const QUOTES = ['EUR', 'USDC', 'USDT'];
const PARALLEL = 4;
/** Below the 30 seconds after which the web proxy gives up. The next update continues where this one stopped. */
const BUDGET_MS = 20_000;
const coin = (asset: string) => /^[A-Z0-9]{2,20}$/.test(asset) && !FIAT_CURRENCIES.has(asset);

type Span = { asset: string; from: string; to: string };

/** Every coin with the days it needs a price for: from the first operation until now or until it was all gone. */
export function neededPrices(history: Activity[], checkpoints: BalanceCheckpoint[], until: string): Span[] {
  const spans = new Map<string, Span & { quantity: Dec }>();
  // A stablecoin also prices other coins. A stated balance can mean a coin without a complete history.
  const open = new Set([...QUOTES, ...checkpoints.filter((c) => !new Dec(c.amount).isZero()).map((c) => c.asset)]);
  const add = (asset: string, date: string, change: Dec) => {
    if (!coin(asset)) return;
    const s = spans.get(asset) ?? { asset, from: date, to: date, quantity: new Dec(0) };
    const [from, to] = [date < s.from ? date : s.from, date > s.to ? date : s.to];
    spans.set(asset, { asset, from, to, quantity: s.quantity.plus(change) });
  };
  for (const { date, legs } of history)
    for (const l of legs) add(l.asset, date, l.role === 'IN' ? new Dec(l.quantity) : new Dec(l.quantity).negated());
  for (const c of checkpoints) add(c.asset, c.date, new Dec(0));
  return [...spans.values()]
    .map(({ asset, from, to, quantity }) => {
      const gone = quantity.isZero() && !open.has(asset) && to < until;
      return { asset, from, to: gone ? to : until };
    })
    .filter((s) => s.from <= s.to)
    .sort((a, b) => a.asset.localeCompare(b.asset));
}

/**
 * Downloads missing daily closes of the user's coins. Only coin symbols leave the server, and only after the user asked
 * for it. Existing prices of any origin stay. `pending` lists coins left out after an error or when the time was up.
 */
export async function updateMarketPrices(
  db: PrismaClient,
  source: OkxPublicPrices,
  userId: string,
  spans: Span[],
  now: () => number = Date.now,
) {
  const deadline = now() + BUDGET_MS;
  const pending = new Set<string>();
  const missing: string[] = [];
  let stored = 0;
  let failed = false;

  async function fill({ asset, from, to }: Span) {
    const known = await db.assetPrice.aggregate({
      where: { userId, asset, origin: 'MARKET' },
      _min: { date: true },
      _max: { date: true },
    });
    const [first, last] = [known._min.date, known._max.date];
    const gaps =
      first && last
        ? [
            [from, shiftDay(asDay(first), -1)],
            [shiftDay(asDay(last), 1), to],
          ]
        : [[from, to]];
    let listed = Boolean(first);
    for (const [start, end] of gaps as [string, string][]) {
      let until = end;
      for (const quote of QUOTES.includes(asset) ? ['EUR'] : QUOTES) {
        if (until < start) break;
        const closes = await source.dailyCloses(asset, quote, start, until);
        if (!closes) continue;
        listed = true;
        const data = closes
          .filter((c) => new Dec(c.close).gt(0))
          .map((c) => ({ userId, asset, date: asDate(c.date), price: c.close, currency: quote, origin: 'MARKET' }));
        // Read the total only after the wait: other coins are stored at the same time.
        const { count } = await db.assetPrice.createMany({ data, skipDuplicates: true });
        stored += count;
        // Another pair may have started earlier.
        if (closes[0]) until = shiftDay(closes[0].date, -1);
      }
    }
    if (!listed) missing.push(asset);
  }
  async function run(queue: Span[]) {
    const work = async () => {
      for (let span = queue.shift(); span; span = queue.shift()) {
        if (failed || now() > deadline) {
          pending.add(span.asset);
          continue;
        }
        try {
          await fill(span);
        } catch {
          failed = true;
          pending.add(span.asset);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
  }

  await run([...spans]);
  // Coins priced in a stablecoin need the price of that stablecoin for the same days.
  const used = await db.assetPrice.groupBy({
    by: ['currency'],
    where: { userId, origin: 'MARKET', currency: { in: QUOTES.slice(1) } },
    _min: { date: true },
    _max: { date: true },
  });
  await run(used.map((q) => ({ asset: q.currency, from: asDay(q._min.date!), to: asDay(q._max.date!) })));
  return { stored, missing: [...new Set(missing)].sort(), pending: [...pending].sort() };
}
