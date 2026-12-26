import { describe, expect, it } from 'vitest';
import { Dec } from '@finoryt/shared';
import { forecast, monthly, projectScenario, type Plan } from '../src/index.js';

const plans: Plan[] = [
  { kind: 'SUBSCRIPTION', currency: 'PLN', amount: '49.99', saved: '0' },
  { kind: 'SUBSCRIPTION', currency: 'EUR', amount: '7', saved: '0' },
  { kind: 'GOAL', currency: 'PLN', amount: '900', saved: '10' },
];
const scenario = {
  id: 's',
  name: 'Without a bonus',
  currency: 'PLN',
  monthlyIncome: '100',
  monthlyExpenses: '250.01',
  once: '-50',
  months: 3,
};

describe('saved cash flow scenarios', () => {
  it('applies the one-off amount once and only subscriptions in the same currency', () => {
    expect(forecast(new Dec('400'), '2026-11', plans, scenario)).toEqual([
      { month: '2026-12', currency: 'PLN', closing: '150', subscriptions: '49.99' },
      { month: '2027-01', currency: 'PLN', closing: '-50', subscriptions: '49.99' },
      { month: '2027-02', currency: 'PLN', closing: '-250', subscriptions: '49.99' },
    ]);
  });

  it('names the first month below zero', () => {
    expect(projectScenario(scenario, new Dec('400'), '2026-11', plans)).toMatchObject({
      id: 's',
      opening: '400',
      shortfall: '2027-01',
    });
    expect(projectScenario(scenario, new Dec('1000'), '2026-11', plans).shortfall).toBeNull();
    // Exactly zero is not a shortfall.
    expect(projectScenario({ ...scenario, months: 1 }, new Dec('250'), '2026-11', plans).shortfall).toBeNull();
  });

  it('is recalculated from the current plans and never mixes currencies', () => {
    const history = [
      {
        id: 'a',
        accountId: 'x',
        account: 'Demo',
        source: 'ZEN',
        date: '2026-11-05',
        kind: 'INCOME',
        category: null,
        description: '',
        legs: [
          { role: 'IN' as const, asset: 'PLN', quantity: '400' },
          { role: 'FEE' as const, asset: 'EUR', quantity: '1' },
        ],
      },
    ];
    const run = (p: Plan[]) =>
      monthly(history, '2026-11', p, undefined, [], undefined, [], {
        scenarios: [scenario, { ...scenario, id: 'e', currency: 'EUR' }],
      }).scenarios;
    expect(run(plans).map((s) => [s.id, s.opening, s.forecast[0]?.closing])).toEqual([
      ['s', '400', '150'],
      ['e', '-1', '-208.01'],
    ]);
    expect(run([])[0]?.forecast[0]?.closing).toBe('199.99');
  });
});
