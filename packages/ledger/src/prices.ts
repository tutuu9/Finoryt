import { Dec } from '@finoryt/shared';
import { FIAT_CURRENCIES } from './assets.js';
import { shiftDay } from './balances.js';
import type { Activity } from './finance.js';

/** Closing price of one unit. TRADE and ACTION points are derived from recorded operations and never stored. */
export interface PricePoint {
  asset: string;
  date: string;
  price: string;
  /** Fiat currency or another asset, e.g. USDT. */
  currency: string;
  origin: string;
}
/** Last known PLN mid rate on or before the day. */
export type RateOn = (currency: string, date: string) => { mid: string; date: string } | undefined;
export interface Quote extends PricePoint {
  /** Value of one unit in the report currency. */
  value: Dec;
  /** The price or a rate behind it is more than a week older than the valuation day. */
  stale: boolean;
}
export interface PriceConflict {
  asset: string;
  date: string;
  price: string;
  currency: string;
  origin: string;
  traded: string;
  tradedCurrency: string;
}

const STALE_DAYS = 7;
const MAX_CHAIN = 4;
/** Usual quote assets, most money-like first. In a crypto trade the other asset gets the price. */
const STABLE = ['USDT', 'USDC', 'EURC', 'FDUSD', 'DAI'];
export const QUOTE_ASSETS = [...STABLE, 'BTC', 'ETH', 'BNB'];
const rank = (asset: string) =>
  FIAT_CURRENCIES.has(asset) ? -1 : QUOTE_ASSETS.includes(asset) ? QUOTE_ASSETS.indexOf(asset) : QUOTE_ASSETS.length;

/** Price paid or received in one execution, before fees. */
export function execution(row: Pick<Activity, 'kind' | 'legs'>) {
  if (!['TRADE', 'BUY', 'SELL'].includes(row.kind)) return;
  const [a, b, ...rest] = row.legs.filter((l) => l.role !== 'FEE');
  if (!a || !b || rest.length || a.role === b.role || rank(a.asset) === rank(b.asset)) return;
  const [quote, base] = rank(a.asset) < rank(b.asset) ? [a, b] : [b, a];
  const amount = new Dec(quote.quantity);
  if (!amount.gt(0) || !new Dec(base.quantity).gt(0)) return;
  return { asset: base.asset, currency: quote.asset, price: amount.div(base.quantity), amount };
}

/** Index of the last element dated on or before the day, or −1. The list is sorted by date. */
export function lastBefore(list: readonly { date: string }[], date: string) {
  let low = 0,
    high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle]!.date <= date) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/**
 * Prices of every asset in one currency. Stored prices win over the user's own executions on the same day. Between
 * days the last price is carried forward and marked as stale after a week; an unknown price is never estimated.
 */
export function priceBook(stored: PricePoint[], history: Activity[], currency: string, rate: RateOn) {
  const series = new Map<string, PricePoint[]>();
  const pointsOf = (asset: string) => {
    const list = series.get(asset) ?? [];
    series.set(asset, list);
    return list;
  };
  const insert = (point: PricePoint) =>
    pointsOf(point.asset).splice(lastBefore(pointsOf(point.asset), point.date) + 1, 0, point);
  const pointOn = (asset: string, date: string) => {
    const point = series.get(asset)?.[lastBefore(series.get(asset)!, date)];
    return point?.date === date ? point : undefined;
  };
  for (const p of [...stored].sort((a, b) => a.date.localeCompare(b.date))) pointsOf(p.asset).push(p);

  // The largest execution of a day has the smallest rounding error.
  const trades = new Map<string, NonNullable<ReturnType<typeof execution>> & { date: string }>();
  for (const row of history) {
    const trade = execution(row);
    const key = trade && trade.asset + '|' + row.date;
    if (key && !trades.get(key)?.amount.gte(trade.amount)) trades.set(key, { ...trade, date: row.date });
  }
  for (const t of [...trades.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    if (pointOn(t.asset, t.date)) continue;
    // 0.01 EUR for a dust amount says little about the price, so it only counts when nothing better is known.
    const dust = t.amount.lt(1) && rank(t.currency) < STABLE.length;
    if (dust && lastBefore(pointsOf(t.asset), t.date) >= 0) continue;
    insert({ asset: t.asset, date: t.date, price: t.price.toFixed(), currency: t.currency, origin: 'TRADE' });
  }
  // A split or a new ticker keeps the value of the position until a new price is known.
  for (const row of history) {
    if (!['SPLIT', 'REVERSE_SPLIT', 'RENAME', 'MERGER'].includes(row.kind)) continue;
    const old = row.legs.find((l) => l.role === 'OUT'),
      next = row.legs.find((l) => l.role === 'IN');
    if (!old || !next || pointOn(next.asset, row.date)) continue;
    const before = series.get(old.asset)?.[lastBefore(series.get(old.asset)!, shiftDay(row.date, -1))];
    if (!before) continue;
    const price = new Dec(before.price).times(old.quantity).div(next.quantity).toFixed();
    insert({ asset: next.asset, date: row.date, price, currency: before.currency, origin: 'ACTION' });
  }

  const cache = new Map<string, Quote | undefined>();
  const missingRates = new Set<string>();
  const mid = (code: string, date: string) => {
    const known = code === 'PLN' ? { mid: '1', date } : rate(code, date);
    if (!known) missingRates.add(code);
    return known;
  };
  function resolve(asset: string, date: string, depth: number): Quote | undefined {
    const limit = shiftDay(date, -STALE_DAYS);
    if (asset === currency)
      return { asset, date, price: '1', currency, origin: 'MONEY', value: new Dec(1), stale: false };
    if (FIAT_CURRENCIES.has(asset)) {
      const from = mid(asset, date),
        to = mid(currency, date);
      if (!from || !to) return;
      const value = new Dec(from.mid).div(to.mid);
      const stale = from.date < limit || to.date < limit;
      return { asset, date: from.date, price: value.toFixed(), currency, origin: 'NBP', value, stale };
    }
    const list = series.get(asset);
    if (!list || depth > MAX_CHAIN) return;
    const failed = new Set<string>();
    for (let i = lastBefore(list, date); i >= 0; i--) {
      const point = list[i]!;
      if (failed.has(point.currency)) continue;
      const unit = quote(point.currency, date, depth + 1);
      if (unit) return { ...point, value: unit.value.times(point.price), stale: unit.stale || point.date < limit };
      failed.add(point.currency);
    }
    return;
  }
  function quote(asset: string, date: string, depth = 0): Quote | undefined {
    const key = asset + '|' + date;
    if (!cache.has(key)) cache.set(key, resolve(asset, date, depth));
    return cache.get(key);
  }
  return {
    quote: (asset: string, date: string) => quote(asset, date),
    missingRates,
    /** First day with a price of its own, for the day an asset starts to count. */
    firstDay: (asset: string) => series.get(asset)?.[0]?.date,
    /** Stored prices far from the user's own execution on the same day: a wrong currency, unit or split. */
    conflicts(): PriceConflict[] {
      return [...trades.values()].flatMap((t) => {
        const point = pointOn(t.asset, t.date);
        if (!point || point.origin === 'TRADE') return [];
        const known = quote(t.asset, t.date),
          paid = quote(t.currency, t.date);
        if (!known || !paid || known.date !== t.date) return [];
        const ratio = known.value.div(paid.value.times(t.price));
        if (ratio.lte('1.5') && ratio.times('1.5').gte(1)) return [];
        const { asset, date, price, origin } = point;
        return [
          {
            asset,
            date,
            price,
            currency: point.currency,
            origin,
            traded: t.price.toDecimalPlaces(18).toFixed(),
            tradedCurrency: t.currency,
          },
        ];
      });
    },
  };
}
