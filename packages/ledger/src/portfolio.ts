import { Dec } from '@finoryt/shared';
import { FIAT_CURRENCIES } from './assets.js';
import { netByAsset, reconcileBalances, shiftDay, walletKey, type BalanceCheckpoint } from './balances.js';
import type { Activity } from './finance.js';
import { priceBook, type PricePoint, type Quote, type RateOn } from './prices.js';
import { reconcile, type GroupDecision } from './reconciliation.js';
import { moneyWeightedGrowth, percent, type Flow } from './returns.js';
import type { TransferDecision } from './transfers.js';

export interface PortfolioInput {
  /** Whole history of one owner, oldest first. */
  history: Activity[];
  prices: PricePoint[];
  rate: RateOn;
  /** Report currency. */
  currency: string;
  /** Last valuation day. */
  until: string;
  checkpoints?: BalanceCheckpoint[];
  decisions?: TransferDecision[];
  refs?: ReadonlyMap<string, string>;
  groups?: GroupDecision[];
}
export interface Adjustment {
  date: string;
  accountId: string;
  account: string;
  asset: string;
  /** Signed quantity added to the recorded history. */
  quantity: string;
  /**
   * OPENING: held before the first recorded operation, known from a stated balance.
   * STATED: difference between a stated balance and recorded operations.
   * OVERSOLD: more was sold or sent than recorded.
   */
  reason: 'OPENING' | 'STATED' | 'OVERSOLD';
}
interface Day {
  date: string;
  value: Dec;
  /** Money and assets that entered the portfolio, at the start of the day. */
  added: Dec;
  /** Sale proceeds, distributions and assets that left it, at the end of the day. */
  withdrawn: Dec;
  /** Broker fees and taxes paid from cash. */
  costs: Dec;
  /** Growth since the previous valuation; null when too little was invested to measure it. */
  growth: Dec | null;
  stale: boolean;
}

const BROKERS = ['XTB', 'TRADING_212'];
const CORPORATE = ['SPLIT', 'REVERSE_SPLIT', 'RENAME', 'MERGER', 'SPINOFF', 'STOCK_DIVIDEND'];
/** Interest and cashback on broker cash are not a result of the investments. */
const CASH_INCOME = /free.?funds|cashback|\binterest\b|odsetk/i;
const LENDING = /lending|pożycz/i;
const MAX_LISTED = 50;
/** Up to about half a year the chart has weekly points, then month ends. */
const WEEKLY_DAYS = 190;
const zero = () => new Dec(0);
const plain = (n: Dec) => n.toDecimalPlaces(18).toFixed();
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86400000;
const investment = (asset: string) => !FIAT_CURRENCIES.has(asset);

/** Broker cash that belongs to the investments: dividends, fees and taxes, but no interest on free cash. */
function brokerCash(row: Activity) {
  if (row.kind === 'FEE') return true;
  if (!BROKERS.includes(row.source) || !['INCOME', 'EXPENSE'].includes(row.kind)) return false;
  return !CASH_INCOME.test(row.description) || LENDING.test(row.description);
}
const relevant = (row: Activity) => row.legs.some((l) => investment(l.asset)) || brokerCash(row);

/** Currencies and first day needed to value the portfolio, so that the caller can load the rates beforehand. */
export function portfolioScope(
  history: Activity[],
  prices: PricePoint[],
  currency: string,
  checkpoints: BalanceCheckpoint[] = [],
) {
  const rows = history.filter(relevant);
  const days = [...rows, ...checkpoints.filter((c) => investment(c.asset))].map((r) => r.date).sort();
  if (!days.length) return;
  const codes = [...rows.flatMap((r) => r.legs.map((l) => l.asset)), ...prices.map((p) => p.currency), currency];
  return {
    from: days[0]!,
    currencies: [...new Set(codes)].filter((c) => FIAT_CURRENCIES.has(c) && c !== 'PLN').sort(),
  };
}

/**
 * Value history and returns of the investments: crypto assets and securities, without cash. Buying adds money to the
 * portfolio, selling takes it out, so deposits and salaries never look like a profit. Prices are the last known ones;
 * an asset without any price stays outside until it gets one. An estimate for information, never a tax basis.
 */
export function portfolio(input: PortfolioInput) {
  const { history, currency, until, checkpoints = [] } = input;
  const matched = reconcile(history, input.decisions, input.refs, input.groups);
  const rows = history.filter((r) => !matched.excluded.has(r.id) && relevant(r));
  const book = priceBook(input.prices, rows, currency, input.rate);
  const valueOf = (asset: string, date: string) => book.quote(asset, date)?.value;

  // Both sides of a transfer between own accounts count on the earlier day: nothing left the portfolio in between.
  const dates = new Map(rows.map((r) => [r.id, r.date]));
  const internal = new Map<string, string>();
  const join = (ids: string[]) => {
    const first = ids.map((id) => dates.get(id)!).sort()[0]!;
    for (const id of ids) internal.set(id, first);
  };
  for (const [id, m] of matched.transfers)
    if (dates.has(id) && (m.status === 'AUTO' || m.status === 'CONFIRMED')) join([id, m.candidates[0]!.id]);
  for (const g of matched.groups)
    if (g.kind === 'SPLIT' && (g.status === 'AUTO' || g.status === 'CONFIRMED') && dates.has(g.ids[0]!)) join(g.ids);

  const events = new Map<string, Activity[]>();
  const firstMove = new Map<string, string>();
  const accounts = new Map<string, string>();
  for (const row of rows) {
    const date = internal.get(row.id) ?? row.date;
    accounts.set(row.accountId, row.account);
    for (const { asset } of row.legs) {
      const key = walletKey(row.accountId, asset);
      if (date < (firstMove.get(key) ?? '9999')) firstMove.set(key, date);
    }
    if (date <= until) events.set(date, [...(events.get(date) ?? []), row]);
  }

  // Stated balances supply what the recorded history does not: the opening quantity and later differences.
  const corrections = new Map<string, Omit<Adjustment, 'date'>[]>();
  const stated = checkpoints.filter((c) => investment(c.asset));
  for (const c of reconcileBalances(history, stated, matched.excluded).checks) {
    accounts.set(c.accountId, c.account);
    const start = firstMove.get(walletKey(c.accountId, c.asset)) ?? c.date;
    const known = c.status === 'OPENING' && new Dec(c.opening!).gte(0);
    const date = known && start < c.date ? start : c.date;
    const quantity = c.opening ?? c.difference!;
    if (date > until || new Dec(quantity).isZero()) continue;
    const { accountId, account, asset } = c;
    corrections.set(date, [
      ...(corrections.get(date) ?? []),
      { accountId, account, asset, quantity, reason: known ? 'OPENING' : 'STATED' },
    ]);
  }

  const active = [...events.keys(), ...corrections.keys()].sort();
  const first = active[0];
  if (!first) return;
  const start = shiftDay(first, -1);
  const chart = chartDays(first, until);
  const periods = [
    { period: 'MONTH' as const, from: shiftDay(until.slice(0, 7) + '-01', -1) },
    { period: 'YEAR_TO_DATE' as const, from: shiftDay(until.slice(0, 4) + '-01-01', -1) },
    { period: 'TWELVE_MONTHS' as const, from: yearBefore(until) },
    { period: 'ALL' as const, from: start },
  ].map((p) => ({ ...p, from: p.from < start ? start : p.from }));

  const wallets = new Map<string, { accountId: string; asset: string; quantity: Dec }>();
  const held = new Map<string, Dec>();
  /** Moving-average cost in the report currency; assets received for nothing cost nothing. */
  const costs = new Map<string, { quantity: Dec; cost: Dec }>();
  /** Quantity added from outside while the asset had no price. The rest of it was earned. */
  const pending = new Map<string, Dec>();
  const inside = new Set<string>();
  const adjustments: Adjustment[] = [];
  const days: Day[] = [];
  let unmatched = 0;
  let peak = zero();

  const assets = [...rows.flatMap((r) => r.legs), ...stated].map((l) => l.asset);
  const enters = [...new Set(assets)].flatMap((a) => book.firstDay(a) ?? []);
  const calendar = [...active, ...enters, ...chart, ...periods.map((p) => p.from), until];
  for (const date of [...new Set(calendar)].filter((d) => d >= first && d <= until).sort()) {
    const day: Day = {
      date,
      value: zero(),
      added: zero(),
      withdrawn: zero(),
      costs: zero(),
      growth: null,
      stale: false,
    };
    const flow = (value: Dec) => {
      if (value.gt(0)) day.added = day.added.plus(value);
      else day.withdrawn = day.withdrawn.minus(value);
    };
    const acquire = (asset: string, quantity: Dec, cost: Dec) => {
      const c = costs.get(asset) ?? { quantity: zero(), cost: zero() };
      const after = c.quantity.plus(quantity);
      // A sale recorded before the purchase on the same day: only the part still held keeps its cost.
      const kept = after.lte(0) ? zero() : Dec.min(1, after.div(quantity));
      const earlier = c.quantity.gt(0) ? c.cost : zero();
      costs.set(asset, { quantity: after, cost: earlier.plus(cost.times(kept)) });
    };
    const dispose = (asset: string, quantity: Dec) => {
      const c = costs.get(asset);
      if (!c) return void costs.set(asset, { quantity: quantity.negated(), cost: zero() });
      const left = c.quantity.gt(quantity) ? c.quantity.minus(quantity).div(c.quantity) : zero();
      costs.set(asset, { quantity: c.quantity.minus(quantity), cost: c.cost.times(left) });
    };
    /** Fees and losses: fewer units for the same cost. */
    const spend = (asset: string, quantity: string) => {
      const c = costs.get(asset);
      if (c) costs.set(asset, { ...c, quantity: c.quantity.minus(quantity) });
    };
    const move = (accountId: string, asset: string, change: Dec) => {
      const key = walletKey(accountId, asset);
      const w = wallets.get(key) ?? { accountId, asset, quantity: zero() };
      wallets.set(key, { ...w, quantity: w.quantity.plus(change) });
      held.set(asset, (held.get(asset) ?? zero()).plus(change));
    };
    /** Assets that came from outside or left the portfolio, at the market value of the day. */
    const external = (asset: string, change: Dec) => {
      const price = valueOf(asset, date);
      if (!price) return void pending.set(asset, (pending.get(asset) ?? zero()).plus(change));
      flow(change.times(price));
      if (change.gt(0)) acquire(asset, change, change.times(price));
      else dispose(asset, change.negated());
    };

    // A split, a new ticker or a spin-off changes the units before the market opens and moves no money.
    const today = events.get(date) ?? [];
    for (const row of today) if (CORPORATE.includes(row.kind)) restructure(row);
    function restructure(row: Activity) {
      const old = row.legs.find((l) => l.role === 'OUT'),
        next = row.legs.find((l) => l.role === 'IN');
      if (!next) return;
      const fresh = !held.get(next.asset)?.gt(0);
      for (const [asset, net] of netByAsset(row.legs)) move(row.accountId, asset, net);
      if (!old) {
        acquire(next.asset, new Dec(next.quantity), zero());
        if (fresh) inside.add(next.asset);
        return;
      }
      const c = costs.get(old.asset) ?? { quantity: zero(), cost: zero() };
      const moved = c.quantity.gt(0) ? c.cost.times(Dec.min(1, new Dec(old.quantity).div(c.quantity))) : zero();
      costs.set(old.asset, { quantity: c.quantity.minus(old.quantity), cost: c.cost.minus(moved) });
      acquire(next.asset, new Dec(next.quantity), moved);
      if (inside.has(old.asset)) inside.add(next.asset);
      const waiting = pending.get(old.asset);
      if (waiting && next.asset !== old.asset) pending.delete(old.asset);
      if (waiting) pending.set(next.asset, waiting.times(next.quantity).div(old.quantity));
    }

    // What was held yesterday, at today's prices.
    let before = zero();
    for (const [asset, quantity] of held) {
      if (quantity.isZero()) continue;
      const price = valueOf(asset, date);
      if (!price) continue;
      if (inside.has(asset)) before = before.plus(quantity.times(price));
      else {
        // First price of an asset that was already held.
        const outside = Dec.max(0, Dec.min(quantity, pending.get(asset) ?? 0));
        flow(outside.times(price));
        costs.set(asset, { quantity, cost: outside.times(price) });
      }
    }

    for (const row of today) {
      if (CORPORATE.includes(row.kind)) continue;
      record(row);
      for (const l of row.legs) if (l.role === 'FEE' && investment(l.asset)) spend(l.asset, l.quantity);
    }
    function record(row: Activity) {
      const principal = row.legs.filter((l) => l.role !== 'FEE');
      const assets = principal.filter((l) => investment(l.asset));
      const nets = netByAsset(row.legs);
      for (const [asset, net] of nets) if (investment(asset)) move(row.accountId, asset, net);
      if (internal.has(row.id)) return;
      // Undefined when a rate is missing.
      const cash = [...nets].reduce<Dec | undefined>((sum, [asset, net]) => {
        if (investment(asset) || net.isZero()) return sum;
        const rate = valueOf(asset, date);
        return sum && rate && sum.plus(net.times(rate));
      }, zero());

      // Rewards and results of derivatives are earned inside the portfolio. Their losses and fees are a cost.
      if (row.kind === 'REWARD' || row.channel === 'DERIVATIVE' || brokerCash(row)) {
        for (const l of assets) {
          if (l.role === 'IN') acquire(l.asset, new Dec(l.quantity), zero());
          else spend(l.asset, l.quantity);
        }
        if (cash && brokerCash(row)) {
          if (cash.gt(0)) day.withdrawn = day.withdrawn.plus(cash);
          else day.costs = day.costs.minus(cash);
        }
        return;
      }
      const trade = principal.length === 2 && principal[0]!.role !== principal[1]!.role;
      if (!trade || assets.some((l) => !valueOf(l.asset, date))) {
        if (row.kind === 'TRANSFER_IN' || row.kind === 'TRANSFER_OUT') unmatched++;
        for (const l of assets)
          external(l.asset, l.role === 'IN' ? new Dec(l.quantity) : new Dec(l.quantity).negated());
        return;
      }
      const given = assets.find((l) => l.role === 'OUT'),
        received = assets.find((l) => l.role === 'IN');
      const market = (l?: (typeof assets)[number]) => (l ? valueOf(l.asset, date)!.times(l.quantity) : zero());
      // Without a rate for the cash side, the traded asset is taken at its market value.
      const paid = cash ? cash.negated() : given && received ? zero() : market(received).minus(market(given));
      flow(paid);
      if (given) dispose(given.asset, new Dec(given.quantity));
      if (received) acquire(received.asset, new Dec(received.quantity), market(given).plus(paid));
    }

    const correct = (a: Omit<Adjustment, 'date'>) => {
      const change = new Dec(a.quantity);
      move(a.accountId, a.asset, change);
      external(a.asset, change);
      adjustments.push({ ...a, date });
    };
    for (const c of corrections.get(date) ?? []) correct(c);
    for (const { accountId, asset, quantity } of [...wallets.values()]) {
      if (!quantity.lt(0)) continue;
      const account = accounts.get(accountId)!;
      correct({ accountId, account, asset, quantity: quantity.negated().toFixed(), reason: 'OVERSOLD' });
    }

    inside.clear();
    for (const [asset, quantity] of held) {
      const quote = quantity.isZero() ? undefined : book.quote(asset, date);
      if (!quote) continue;
      inside.add(asset);
      pending.delete(asset);
      day.value = day.value.plus(quantity.times(quote.value));
      day.stale ||= quote.stale;
    }
    day.growth = growth(days.at(-1)?.value ?? zero(), before, day, peak);
    peak = Dec.max(peak, day.value);
    days.push(day);
  }

  const last = days.at(-1)!;
  const conflicts = book.conflicts().slice(0, MAX_LISTED);
  const holdings = [...held]
    .filter(([asset, quantity]) => !quantity.isZero() && inside.has(asset))
    .map(([asset, quantity]) => {
      const quote = book.quote(asset, until) as Quote;
      const value = quantity.times(quote.value);
      const { cost } = costs.get(asset) ?? { cost: zero() };
      return {
        asset,
        quantity: quantity.toFixed(),
        price: plain(new Dec(quote.price)),
        currency: quote.currency,
        date: quote.date,
        origin: quote.origin,
        stale: quote.stale,
        value: plain(value),
        share: last.value.gt(0) ? value.times(100).div(last.value).toDecimalPlaces(4).toFixed() : null,
        cost: plain(cost),
        result: plain(value.minus(cost)),
        resultPercent: cost.gt(0) ? percent(value.div(cost), 0).percent : null,
      };
    })
    .sort((a, b) => new Dec(b.value).cmp(a.value));

  let invested = zero();
  const net = new Map(
    days.map((d) => {
      invested = invested.plus(d.added).plus(d.costs).minus(d.withdrawn);
      return [d.date, invested];
    }),
  );
  let previous = start;
  const points = chart.map((date) => {
    const span = summarize(days, previous, date);
    previous = date;
    const { value, stale } = days.find((d) => d.date === date)!;
    return {
      date,
      value: plain(value),
      invested: plain(net.get(date)!),
      flow: plain(span.flow),
      returnPercent: percent(span.growth, 0).percent,
      stale,
    };
  });
  return {
    currency,
    from: first,
    until,
    value: plain(last.value),
    invested: plain(invested),
    holdings,
    unpriced: [...held].flatMap(([asset, quantity]) =>
      quantity.isZero() || inside.has(asset) ? [] : [{ asset, quantity: quantity.toFixed() }],
    ),
    points,
    returns: periods.map(({ period, from }) => {
      const span = summarize(days, from, until);
      return {
        period,
        from,
        until,
        startValue: plain(span.start),
        endValue: plain(last.value),
        added: plain(span.added),
        withdrawn: plain(span.withdrawn),
        gain: plain(last.value.minus(span.start).minus(span.flow)),
        timeWeighted: percent(span.growth, span.days),
        moneyWeighted: percent(moneyWeightedGrowth(span.flows, span.days, last.value), span.days),
        stale: last.stale || span.stale,
        adjusted: adjustments.some((a) => a.date > from && a.reason !== 'OPENING'),
      };
    }),
    adjustments: adjustments.slice(-MAX_LISTED).reverse(),
    unmatched,
    missingRates: [...book.missingRates].sort(),
    conflicts,
  };
}

/**
 * Growth between two valuations. Yesterday's holdings grow to today's prices first. Then money added during the day
 * counts from its start and money taken out until its end, so a purchase and a sale at other prices than the closing
 * one are measured too. Remainders below 0.1% of the highest value so far are left out: a fee paid from the last few
 * cents would otherwise turn the whole history into a total loss.
 */
function growth(previous: Dec, before: Dec, day: Day, peak: Dec) {
  const least = Dec.max(1, peak.times('0.001'));
  const invested = before.plus(day.added);
  let factor: Dec | null = null;
  if (previous.gte(least)) factor = before.div(previous);
  if (invested.gte(least))
    factor = Dec.max(0, day.value.plus(day.withdrawn).minus(day.costs).div(invested)).times(factor ?? 1);
  return factor;
}

/** Totals over the days after `from` up to `until`; both must be valuation days or lie before the first one. */
function summarize(days: Day[], from: string, until: string) {
  const opening = days.findLast((d) => d.date <= from);
  const start = opening?.value ?? zero();
  const span = days.filter((d) => d.date > from && d.date <= until);
  let added = zero(),
    withdrawn = zero(),
    total: Dec | null = null;
  const flows: Flow[] = [];
  const push = (date: string, amount: Dec) => {
    if (!amount.isZero()) flows.push({ day: daysBetween(from, date), amount });
  };
  push(from, start);
  for (const d of span) {
    push(shiftDay(d.date, -1), d.added);
    push(d.date, d.costs.minus(d.withdrawn));
    added = added.plus(d.added).plus(d.costs);
    withdrawn = withdrawn.plus(d.withdrawn);
    if (d.growth) total = d.growth.times(total ?? 1);
  }
  // Time without any investment does not count.
  const begin = flows[0]?.day ?? 0;
  const end = span.at(-1)?.value.gt(0) ? daysBetween(from, until) : (flows.at(-1)?.day ?? 0);
  return {
    start,
    added,
    withdrawn,
    flow: added.minus(withdrawn),
    growth: total,
    flows: flows.map((f) => ({ ...f, day: f.day - begin })),
    days: end - begin,
    stale: opening?.stale ?? false,
  };
}

function yearBefore(date: string) {
  const year = String(Number.parseInt(date.slice(0, 4), 10) - 1).padStart(4, '0');
  return year + (date.slice(4) === '-02-29' ? '-02-28' : date.slice(4));
}

/** First day, then month ends or every seventh day before the last one, then the last day. */
function chartDays(first: string, until: string) {
  const list = [until];
  const weekly = daysBetween(first, until) <= WEEKLY_DAYS;
  let day = weekly ? shiftDay(until, -7) : shiftDay(until.slice(0, 7) + '-01', -1);
  while (day > first) {
    list.push(day);
    day = weekly ? shiftDay(day, -7) : shiftDay(day.slice(0, 7) + '-01', -1);
  }
  if (first < until) list.push(first);
  return list.reverse();
}
