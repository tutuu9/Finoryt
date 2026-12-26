import { formatAmount } from './format';

export interface Leg {
  role: string;
  quantity: string;
  asset: string;
}

/** "+0.5 BTC · −100.00 EUR · fee 0.10 EUR": what came in, what went out and the fee. */
export function formatLegs(legs: readonly Leg[], locale: string, fee: string): string {
  return legs
    .map((leg) => {
      const amount = formatAmount(leg.quantity, leg.asset, locale);
      if (leg.role === 'FEE') return `${fee} ${amount}`;
      return (leg.role === 'IN' ? '+' : '−') + amount;
    })
    .join(' · ');
}
