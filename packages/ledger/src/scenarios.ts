import { Dec } from '@finoryt/shared';
import type { Plan, Scenario } from './finance.js';

export interface SavedScenario extends Scenario {
  id: string;
  name: string;
}
export interface ForecastMonth {
  month: string;
  currency: string;
  closing: string;
  subscriptions: string;
}

/** Closing balance per month: opening + income − expenses − subscriptions, plus the one-off amount in the first month. */
export function forecast(opening: Dec, month: string, plans: Plan[], scenario: Scenario): ForecastMonth[] {
  const { currency, monthlyIncome, monthlyExpenses, once, months } = scenario;
  const subscriptions = plans.reduce(
    (sum, p) => (p.currency === currency && p.kind === 'SUBSCRIPTION' ? sum.plus(p.amount) : sum),
    new Dec(0),
  );
  const change = new Dec(monthlyIncome).minus(monthlyExpenses).minus(subscriptions);
  const rows: ForecastMonth[] = [];
  let closing = opening;
  for (let i = 1; i <= months; i++) {
    closing = closing.plus(change).plus(i === 1 ? once : '0');
    const date = new Date(month + '-01T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + i);
    rows.push({
      month: date.toISOString().slice(0, 7),
      currency,
      closing: closing.toFixed(),
      subscriptions: subscriptions.toFixed(),
    });
  }
  return rows;
}

/** Forecast of a saved scenario with the first month that ends below zero. */
export function projectScenario(scenario: SavedScenario, opening: Dec, month: string, plans: Plan[]) {
  const rows = forecast(opening, month, plans, scenario);
  return {
    ...scenario,
    opening: opening.toFixed(),
    forecast: rows,
    shortfall: rows.find((r) => new Dec(r.closing).lt(0))?.month ?? null,
  };
}
