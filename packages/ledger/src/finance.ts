import { reconcile, conversion, type GroupDecision } from './reconciliation.js';
import { type TransferDecision } from './transfers.js';
import { reconcileBalances, walletKey, type BalanceCheckpoint } from './balances.js';
import { forecast, projectScenario, type SavedScenario } from './scenarios.js';
import { Dec } from '@finoryt/shared';
import { FIAT_CURRENCIES } from './assets.js';
import type { Leg } from './types.js';

export interface Activity {
  id: string;
  accountId: string;
  account: string;
  source: string;
  date: string;
  occurredAt?: string;
  relatedAsset?: string | null;
  channel?: string | null;
  kind: string;
  category: string | null;
  description: string;
  legs: Leg[];
}
export interface Plan {
  kind: string;
  currency: string;
  amount: string;
  saved: string;
}
export interface Scenario {
  currency: string;
  monthlyIncome: string;
  monthlyExpenses: string;
  once: string;
  months: number;
}
export const CATEGORIES = ['food', 'home', 'transport', 'health', 'entertainment', 'salary', 'other'] as const;
type Category = (typeof CATEGORIES)[number];
const examples: Record<Category, string> = {
  food: 'grocery groceries supermarket food restaurant sklep spożywczy piekarnia zakupy restauracja',
  home: 'rent housing electricity czynsz energia prąd mieszkanie',
  transport: 'bus train taxi fuel petrol railway transport paliwo bilet kolej',
  health: 'pharmacy hospital apteka lekarz zdrowie',
  entertainment: 'cinema music streaming movie muzyka kino',
  salary: 'salary payroll wynagrodzenie pensja wypłata',
  other: '',
};
const tokens = (s: string) => new Set(s.toLowerCase().match(/\p{L}{3,}/gu) ?? []);

// Local nearest-neighbour classifier. Only confirmed labels enter the training set.
// Index by token so unrelated merchants do not need to be compared.
function classifier(history: Activity[]) {
  const index = new Map<string, { category: string; words: Set<string> }[]>();
  function train(category: string, description: string) {
    const words = tokens(description);
    for (const word of words) {
      const bucket = index.get(word) ?? [];
      if (bucket.length >= 128) bucket.shift();
      bucket.push({ category, words });
      index.set(word, bucket);
    }
  }
  for (const [category, phrase] of Object.entries(examples)) for (const word of tokens(phrase)) train(category, word);
  for (const row of history) if (row.category) train(row.category, row.description);
  return (description: string) => {
    const words = tokens(description);
    let best = 0;
    let label: string | null = null;
    for (const word of words)
      for (const sample of index.get(word) ?? []) {
        let common = 0;
        for (const token of sample.words) if (words.has(token)) common++;
        const similarity = common / (sample.words.size + words.size - common);
        if (similarity >= best) {
          best = similarity;
          label = sample.category;
        }
      }
    return label;
  };
}

function add(map: Map<string, Dec>, key: string, n: Dec) {
  map.set(key, (map.get(key) ?? new Dec(0)).plus(n));
}
const pairs = (m: Map<string, Dec>) => [...m].map(([asset, value]) => ({ asset, amount: value.toFixed() }));
const holdingKey = (row: Activity, asset: string) => walletKey(row.accountId, asset);
const zero = () => new Dec(0);

// All figures are denominated in the original assets. Historical rows must be sorted oldest first.
export function monthly(
  history: Activity[],
  month: string,
  plans: Plan[],
  scenario?: Scenario,
  decisions: TransferDecision[] = [],
  refs?: ReadonlyMap<string, string>,
  groups: GroupDecision[] = [],
  { checkpoints = [], scenarios = [] }: { checkpoints?: BalanceCheckpoint[]; scenarios?: SavedScenario[] } = {},
) {
  const { transfers, excluded, groups: matches, limited } = reconcile(history, decisions, refs, groups);
  const stated = reconcileBalances(history, checkpoints, excluded);
  const links = new Map<string, (typeof matches)[number]>();
  for (const g of matches)
    if (g.status === 'AUTO' || g.status === 'CONFIRMED') for (const id of g.ids) links.set(id, g);
  const byId = new Map(history.map((r) => [r.id, r]));
  const reconciliations = matches
    .filter((g) => g.ids.some((id) => byId.get(id)?.date.startsWith(month)))
    .map((g) => ({
      ...g,
      members: g.ids.map((id) => byId.get(id)!),
    }));
  const projected = history
    .filter((row) => row.date.slice(0, 7) <= month)
    .map((row) => {
      const transfer = transfers.get(row.id);
      const link = links.get(row.id);
      const paired = transfer?.status === 'AUTO' || transfer?.status === 'CONFIRMED' || link?.kind === 'SPLIT';
      // A bank wire can also be rent or salary. Only a matched wire is internal.
      const standalone =
        row.kind === 'BANK_TRANSFER' ? (row.legs.some((l) => l.role === 'OUT') ? 'EXPENSE' : 'INCOME') : row.kind;
      return {
        ...row,
        transfer,
        link,
        excluded: excluded.has(row.id),
        conversion: conversion(row),
        originalKind: row.kind,
        kind: paired ? 'TRANSFER' : link?.kind === 'FX' ? 'FX' : standalone,
      };
    });
  const suggest = classifier(projected.filter((row) => !row.excluded && row.kind !== 'TRANSFER'));
  const balances = new Map<string, Dec>();
  const accounts = new Map<string, string>();
  const income = new Map<string, Dec>(),
    expenses = new Map<string, Dec>(),
    fees = new Map<string, Dec>();
  const prior = new Map<string, Dec[]>();
  const positions = new Map<
    string,
    { asset: string; account: string; currency: string; cost: Dec; quantity: Dec; realized: Dec; soldCost: Dec }
  >();
  const incomplete = new Set<string>();
  const activity = [];
  const byCategory = new Map<string, Dec>();
  for (const row of projected) {
    const current = row.date.startsWith(month);
    if (row.excluded) {
      if (current) activity.push({ ...row, unusual: false, canLabel: false, suggestion: null });
      continue;
    }
    accounts.set(row.accountId, row.account);
    let unusual = false;
    for (const leg of row.legs) {
      const n = new Dec(leg.quantity);
      const key = holdingKey(row, leg.asset);
      add(balances, key, leg.role === 'IN' ? n : n.negated());
      if (current && leg.role === 'FEE') add(fees, leg.asset, n);
      if (current && row.kind === 'INCOME' && leg.role === 'IN') add(income, leg.asset, n);
      if (row.kind === 'EXPENSE' && leg.role === 'OUT') {
        const sample = prior.get(key) ?? [];
        if (current) {
          add(expenses, leg.asset, n);
          add(byCategory, (row.category ?? '—') + '|' + leg.asset, n);
          if (sample.length >= 5) {
            const sorted = [...sample].sort((a, b) => a.cmp(b));
            const middle = Math.floor(sorted.length / 2);
            const median = sorted.length % 2 ? sorted[middle]! : sorted[middle - 1]!.plus(sorted[middle]!).div(2);
            unusual = n.gt(median.times(3));
          }
        }
        sample.push(n);
        if (sample.length > 50) sample.shift();
        prior.set(key, sample);
      }
    }
    if (current) {
      const canLabel = ['INCOME', 'EXPENSE'].includes(row.kind);
      activity.push({
        ...row,
        unusual,
        canLabel,
        suggestion: canLabel && !row.category ? suggest(row.description) : null,
      });
    }

    // Estimated moving-average result since the start of imported history, never a tax basis.
    const assets = row.legs.filter((l) => !FIAT_CURRENCIES.has(l.asset));
    if (['SPLIT', 'REVERSE_SPLIT', 'RENAME'].includes(row.kind)) {
      const old = assets.find((l) => l.role === 'OUT')!,
        next = assets.find((l) => l.role === 'IN')!;
      const prevKey = holdingKey(row, old.asset),
        newKey = holdingKey(row, next.asset);
      const position = positions.get(prevKey);
      if (
        !position ||
        incomplete.has(prevKey) ||
        !position.quantity.eq(old.quantity) ||
        (newKey !== prevKey && positions.has(newKey))
      ) {
        incomplete.add(prevKey);
        incomplete.add(newKey);
      } else {
        positions.delete(prevKey);
        positions.set(newKey, { ...position, asset: next.asset, quantity: new Dec(next.quantity) });
      }
      continue;
    }
    if (row.kind === 'STOCK_DIVIDEND') {
      const asset = assets[0]!,
        key = holdingKey(row, asset.asset),
        p = positions.get(key);
      if (p && p.quantity.gt(0)) p.quantity = p.quantity.plus(asset.quantity);
      else incomplete.add(key);
      continue;
    }
    if (row.relatedAsset) incomplete.add(holdingKey(row, row.relatedAsset));
    const cash = row.legs.find((l) => l.role !== 'FEE' && FIAT_CURRENCIES.has(l.asset));
    if (
      !cash ||
      assets.length !== 1 ||
      !['TRADE', 'BUY', 'SELL'].includes(row.kind) ||
      row.legs.some((l) => l.role === 'FEE' && l.asset !== cash.asset)
    ) {
      for (const l of assets) incomplete.add(holdingKey(row, l.asset));
      continue;
    }
    const asset = assets[0]!;
    const key = holdingKey(row, asset.asset);
    const p = positions.get(key) ?? {
      account: row.account,
      asset: asset.asset,
      currency: cash.asset,
      cost: zero(),
      quantity: zero(),
      realized: zero(),
      soldCost: zero(),
    };
    positions.set(key, p);
    const qty = new Dec(asset.quantity);
    const fee = row.legs.reduce((sum, l) => (l.role === 'FEE' ? sum.plus(l.quantity) : sum), zero());
    if (p.currency !== cash.asset || asset.role === 'FEE' || asset.role === cash.role) incomplete.add(key);
    else if (asset.role === 'IN') {
      p.cost = p.cost.plus(cash.quantity).plus(fee);
      p.quantity = p.quantity.plus(qty);
    } else if (p.quantity.gte(qty) && qty.gt(0)) {
      const basis = p.quantity.eq(qty) ? p.cost : p.cost.times(qty).div(p.quantity);
      p.soldCost = p.soldCost.plus(basis);
      p.realized = p.realized.plus(cash.quantity).minus(fee).minus(basis);
      p.quantity = p.quantity.minus(qty);
      p.cost = p.cost.minus(basis);
    } else incomplete.add(key);
  }
  const split = (key: string) => {
    const [accountId, asset] = key.split('|');
    return { accountId, account: accounts.get(accountId!), asset };
  };
  const estimates = [...positions].flatMap(([key, p]) =>
    incomplete.has(key)
      ? []
      : [
          {
            ...split(key),
            currency: p.currency,
            cost: p.cost.toFixed(),
            realized: p.realized.toFixed(),
            returnPercent: p.soldCost.gt(0) ? p.realized.times(100).div(p.soldCost).toFixed() : null,
          },
        ],
  );
  // A stated balance includes money from before the import; recorded operations alone do not.
  const monthEnd = month + '-31';
  for (const c of checkpoints) {
    const key = walletKey(c.accountId, c.asset);
    if (balances.has(key) || !stated.balanceOn(c.accountId, c.asset, monthEnd)) continue;
    balances.set(key, zero());
    accounts.set(c.accountId, c.account);
  }
  const wallets = [...balances].map(([key, n]) => {
    const wallet = split(key);
    const known = stated.balanceOn(wallet.accountId!, wallet.asset!, monthEnd);
    return {
      ...wallet,
      amount: n.toFixed(),
      balance: known?.amount.toFixed() ?? null,
      checkedOn: known?.checkedOn ?? null,
    };
  });
  const opening = (currency: string) =>
    wallets.reduce((sum, w) => (w.asset === currency ? sum.plus(w.balance ?? w.amount) : sum), zero());
  return {
    month,
    income: pairs(income),
    expenses: pairs(expenses),
    fees: pairs(fees),
    categories: pairs(byCategory).map(({ asset, amount }) => ({
      category: asset.split('|')[0],
      asset: asset.split('|')[1],
      amount,
    })),
    wallets,
    // Newest first; the checks are grouped by wallet.
    balances: stated.checks.filter((c) => c.date <= monthEnd).sort((a, b) => b.date.localeCompare(a.date)),
    estimates,
    unavailable: [...incomplete].map(split),
    forecast: scenario ? forecast(opening(scenario.currency), month, plans, scenario) : [],
    scenarios: scenarios.map((s) => projectScenario(s, opening(s.currency), month, plans)),
    activity: activity.reverse(),
    reconciliations,
    truncated: history.some((r) => r.date.startsWith(month) && limited.has(r.id)),
    plans: plans.map((p) => ({ ...p, remaining: Dec.max(0, new Dec(p.amount).minus(p.saved)).toFixed() })),
  };
}

// Closed intents operate only on the already authorized monthly projection.
export function answer(report: ReturnType<typeof monthly>, question: string) {
  const q = question.trim().toLowerCase();
  if (/unusual|anomal|nietyp|podejrz/.test(q))
    return { intent: 'unusual', rows: report.activity.filter((a) => a.unusual) };
  if (/subscription|subskryp/.test(q))
    return { intent: 'subscriptions', rows: report.plans.filter((p) => p.kind === 'SUBSCRIPTION') };
  if (/income|earned|przych|doch[oó]d|zarob/.test(q)) return { intent: 'income', rows: report.income };
  if (/expense|spend|spent|wydat|wydał/.test(q)) return { intent: 'expenses', rows: report.expenses };
  if (/balance|wallet|saldo|portfel/.test(q)) return { intent: 'wallets', rows: report.wallets };
  if (/fee|prowiz|opłat/.test(q)) return { intent: 'fees', rows: report.fees };
  return {
    intent: 'search',
    rows: report.activity.filter((a) => a.description.toLowerCase().includes(q) || a.category === q),
  };
}
