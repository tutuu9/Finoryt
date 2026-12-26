import { Dec } from '@finoryt/shared';

/** Money added (positive) or taken out (negative) at the end of day number `day`. */
export interface Flow {
  day: number;
  amount: Dec;
}
/** Enough digits for a rate; the default precision would only make the search slower. */
const Rate = Dec.clone({ precision: 30 });
type Rate = InstanceType<typeof Rate>;
const YEAR = 365;

/**
 * Growth factor of the constant daily rate that turns the flows into the final value (internal rate of return over the
 * whole span). Null when no rate or more than one rate fits, which can happen after large withdrawals.
 */
export function moneyWeightedGrowth(flows: Flow[], days: number, final: Dec): Dec | null {
  const amounts = new Map<number, Rate>();
  for (const f of flows) amounts.set(f.day, (amounts.get(f.day) ?? new Rate(0)).plus(f.amount.toString()));
  const steps = [...amounts].filter(([, n]) => !n.isZero()).sort(([a], [b]) => a - b);
  const target = new Rate(final.toString());
  if (days <= 0 || !steps.length || steps.at(-1)![0] > days) return null;

  // Value at the end of the span minus the known final value, and its derivative by the daily factor.
  function evaluate(g: Rate) {
    let value = new Rate(0),
      slope = new Rate(0),
      day = steps[0]![0];
    const powers = new Map<number, Rate>();
    const power = (n: number) => {
      const known = powers.get(n) ?? g.pow(n);
      powers.set(n, known);
      return known;
    };
    const advance = (gap: number) => {
      if (!gap) return;
      slope = slope.times(power(gap)).plus(value.times(gap).times(power(gap - 1)));
      value = value.times(power(gap));
    };
    for (const [next, amount] of steps) {
      advance(next - day);
      value = value.plus(amount);
      day = next;
    }
    advance(days - day);
    return { value: value.minus(target), slope };
  }

  // Total growth from 0.0001 to 10,000 times the money invested, three steps per decade.
  let bracket: [Rate, Rate] | undefined;
  let previous: { g: Rate; sign: number } | undefined;
  for (let i = -12; i <= 12; i++) {
    const g = new Rate(10).pow(new Rate(i).div(3)).pow(new Rate(1).div(days));
    const { value } = evaluate(g);
    if (value.isZero()) {
      // An exact root such as a zero return: step over it, so that it is counted once.
      const near = [g.times('0.9999999'), g.times('1.0000001')] as const;
      const [low, high] = near.map((x) => evaluate(x).value);
      if (low!.s === high!.s || bracket || (previous && previous.sign !== low!.s)) return null;
      bracket = [near[0], near[1]];
      previous = { g: near[1], sign: high!.s };
      continue;
    }
    if (previous && previous.sign !== value.s) {
      if (bracket) return null;
      bracket = [previous.g, g];
    }
    previous = { g, sign: value.s };
  }
  if (!bracket) return null;

  let [low, high] = bracket;
  const rising = evaluate(low).value.lt(0);
  let g = low.plus(high).div(2);
  for (let i = 0; i < 100; i++) {
    const { value, slope } = evaluate(g);
    if (value.isZero()) break;
    if (value.lt(0) === rising) low = g;
    else high = g;
    // Newton inside the bracket, bisection outside of it.
    const step = slope.isZero() ? null : g.minus(value.div(slope));
    const next = step && step.gt(low) && step.lt(high) ? step : low.plus(high).div(2);
    if (next.minus(g).abs().lte(g.times('1e-24'))) break;
    g = next;
  }
  return new Dec(g.pow(days).toString());
}

/** Growth over the span as a percentage; a yearly equivalent only for a year or more, because short spans mislead. */
export function percent(growth: Dec | null, days: number) {
  const round = (n: Dec) => n.minus(1).times(100).toDecimalPlaces(8).toFixed();
  return {
    percent: growth ? round(growth) : null,
    yearly: growth && days >= YEAR ? round(growth.pow(new Dec(YEAR).div(days))) : null,
  };
}
