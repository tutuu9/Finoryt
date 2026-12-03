/**
 * Default classification rules (docs/tax/poland-rules.md). Conservative by design:
 * - anything ambiguous becomes NEEDS_REVIEW (blocks a FINAL report) instead of being guessed;
 * - possibly-deductible costs with an unconfirmed rule (network fees, fiat deposit fees) are NOT deducted
 *   by default — this can only overstate tax, never understate it — and the reason is shown.
 */
import { parseQuantity } from '@finoryt/shared';
import { AssetQualifier, type Qualification } from './assets.js';
import type { Classification, ClassificationOverride, LedgerEvent, Leg, TaxLine, TaxLineKind } from './types.js';

export interface ClassifyContext {
  assets: AssetQualifier;
}

function line(event: LedgerEvent, suffix: string, taxKind: TaxLineKind, amount: string, currency: string): TaxLine {
  return { id: `${event.id}:${suffix}`, eventId: event.id, taxKind, amount, currency };
}

function review(event: LedgerEvent, ruleId: string, reasons: string[], lines: TaxLine[] = []): Classification {
  return { eventId: event.id, kind: 'NEEDS_REVIEW', reviewStatus: 'NEEDS_REVIEW', ruleId, reasons, lines };
}

function legsOk(legs: readonly Leg[]): string | undefined {
  for (const leg of legs) {
    try {
      if (!parseQuantity(leg.quantity, `${leg.role} ${leg.asset}`).greaterThan(0)) return `Leg ${leg.role} ${leg.asset} has a non-positive quantity.`;
    } catch (error) {
      return (error as Error).message;
    }
    if (!/^[A-Z0-9]{2,20}$/.test(leg.asset)) return `Unexpected asset code "${leg.asset}".`;
  }
  return undefined;
}

export function classifyEvent(event: LedgerEvent, ctx: ClassifyContext): Classification {
  const invalid = legsOk(event.legs);
  if (invalid) return review(event, 'invalid-legs', [invalid]);

  const q = (asset: string): Qualification => ctx.assets.qualify(asset);
  const ins = event.legs.filter((l) => l.role === 'IN');
  const outs = event.legs.filter((l) => l.role === 'OUT');
  const fees = event.legs.filter((l) => l.role === 'FEE');

  switch (event.type) {
    case 'TRADE':
      return classifyTrade(event, ins, outs, fees, q);

    case 'TRANSFER_IN':
    case 'TRANSFER_OUT': {
      const moved = event.type === 'TRANSFER_IN' ? ins : outs;
      if (moved.length !== 1 || (event.type === 'TRANSFER_IN' ? outs : ins).length > 0) {
        return review(event, 'transfer-shape', ['A transfer must move exactly one asset in one direction.']);
      }
      const reasons = ['Moving own assets is neither acquisition nor disposal (R1).'];
      if (fees.length > 0) reasons.push('Network/withdrawal fee not deducted by default — rule unconfirmed (advisor question 2).');
      if (event.type === 'TRANSFER_IN') reasons.push('Assumed to come from an own account; an external receipt (gift, payment) must be reclassified.');
      return { eventId: event.id, kind: 'OWN_TRANSFER', reviewStatus: 'AUTO', ruleId: 'transfer', reasons, lines: [] };
    }

    case 'FIAT_DEPOSIT':
    case 'FIAT_WITHDRAWAL': {
      const moved = [...ins, ...outs];
      if (moved.length !== 1 || q(moved[0]!.asset) !== 'FIAT') {
        return review(event, 'fiat-movement-shape', ['A fiat deposit/withdrawal must move exactly one fiat currency.']);
      }
      const reasons = ['Depositing or withdrawing fiat is not a taxable event (R1).'];
      if (fees.length > 0) reasons.push('Deposit/withdrawal fee not deducted by default — needs a link to a specific acquisition (advisor question 3).');
      return { eventId: event.id, kind: 'FIAT_MOVEMENT', reviewStatus: 'AUTO', ruleId: 'fiat-movement', reasons, lines: [] };
    }

    case 'CRYPTO_PAYMENT': {
      if (outs.length !== 1 || q(outs[0]!.asset) !== 'VIRTUAL_CURRENCY') {
        return review(event, 'payment-asset', ['The spent asset must be a confirmed virtual currency.']);
      }
      if (!event.counterValue) {
        return review(event, 'payment-value', ['The value of the goods/services received is missing; a bank row alone does not show which asset was spent.']);
      }
      return {
        eventId: event.id,
        kind: 'VC_PAYMENT',
        reviewStatus: 'AUTO',
        ruleId: 'crypto-payment',
        reasons: ['Paying for goods/services with virtual currency is a paid disposal (art. 17 ust. 1f); revenue = value received.'],
        lines: [line(event, 'revenue', 'VC_DISPOSAL_REVENUE', event.counterValue.amount, event.counterValue.currency)],
      };
    }

    case 'REWARD':
      return review(event, 'reward', [`${event.channel ?? 'Reward'} products (earn, staking, airdrops, bonuses) require manual review by default (R6).`]);

    case 'FEE':
      return review(event, 'standalone-fee', ['A standalone fee must be linked to an acquisition or disposal to be deductible.']);

    case 'ADJUSTMENT': {
      if (!event.adjustment || event.adjustment.reason.trim() === '' || event.adjustment.lines.length === 0) {
        return review(event, 'adjustment', ['An adjustment needs a reason and at least one explicit tax line.']);
      }
      return {
        eventId: event.id,
        kind: 'MANUAL_ADJUSTMENT',
        reviewStatus: 'MANUAL',
        ruleId: 'manual',
        reasons: [event.adjustment.reason],
        lines: event.adjustment.lines.map((l, i) => line(event, `adj-${i}`, l.taxKind, l.amount, l.currency)),
      };
    }

    case 'UNKNOWN':
      if (event.channel === 'DERIVATIVE') {
        return {
          eventId: event.id,
          kind: 'DERIVATIVE',
          reviewStatus: 'AUTO',
          ruleId: 'derivative',
          reasons: [
            'Futures/perpetual contract result (P&L, fee or funding) — a derivative, not a disposal of virtual currency; excluded from poz. 36–45 (R6).',
            'Declare derivative income yourself in the other part of PIT-38 if it applies; reclassify if this is not a derivative.',
          ],
          lines: [],
        };
      }
      return review(event, 'unknown', ['Unknown operation type.']);
    default:
      return review(event, 'unknown', ['Unknown operation type.']);
  }
}

function classifyTrade(event: LedgerEvent, ins: Leg[], outs: Leg[], fees: Leg[], q: (asset: string) => Qualification): Classification {
  if (ins.length !== 1 || outs.length !== 1) {
    return review(event, 'trade-shape', ['A trade must have exactly one asset given and one asset received.']);
  }
  const given = outs[0]!;
  const received = ins[0]!;
  const qGiven = q(given.asset);
  const qReceived = q(received.asset);

  for (const [leg, qual] of [[given, qGiven], [received, qReceived]] as const) {
    if (qual === 'UNKNOWN') return review(event, 'unknown-asset', [`${leg.asset} has no confirmed qualification as a virtual currency (R2).`]);
    if (qual === 'NOT_VIRTUAL_CURRENCY') return review(event, 'not-vc', [`${leg.asset} is not a virtual currency; this operation is outside the crypto part of PIT-38.`]);
  }

  // BUY: fiat → virtual currency
  if (qGiven === 'FIAT' && qReceived === 'VIRTUAL_CURRENCY') {
    const lines = [line(event, 'cost', 'VC_ACQUISITION_COST', given.quantity, given.asset)];
    const reasons = ['Documented acquisition expense (art. 22 ust. 14).'];
    fees.forEach((fee, i) => {
      if (q(fee.asset) === 'FIAT') {
        lines.push(line(event, `fee-${i}`, 'VC_ACQUISITION_COST', fee.quantity, fee.asset));
        reasons.push(`Fee in ${fee.asset} added to acquisition costs.`);
      } else {
        lines.push(line(event, `fee-${i}`, 'NEEDS_REVIEW', fee.quantity, fee.asset));
        reasons.push(`Fee paid in ${fee.asset}: deductibility and valuation unconfirmed (advisor question 1).`);
      }
    });
    const needsReview = lines.some((l) => l.taxKind === 'NEEDS_REVIEW');
    return { eventId: event.id, kind: 'VC_BUY', reviewStatus: needsReview ? 'NEEDS_REVIEW' : 'AUTO', ruleId: 'trade-buy', reasons, lines };
  }

  // SELL: virtual currency → fiat (taxable at trade time even if fiat stays on the exchange)
  if (qGiven === 'VIRTUAL_CURRENCY' && qReceived === 'FIAT') {
    const lines = [line(event, 'revenue', 'VC_DISPOSAL_REVENUE', received.quantity, received.asset)];
    const reasons = ['Exchange of virtual currency for legal tender is a paid disposal (art. 17 ust. 1f); revenue at trade time.'];
    fees.forEach((fee, i) => {
      if (q(fee.asset) === 'FIAT') {
        lines.push(line(event, `fee-${i}`, 'VC_DISPOSAL_COST', fee.quantity, fee.asset));
        reasons.push(`Fee in ${fee.asset} is a disposal cost (intermediary fee).`);
      } else {
        lines.push(line(event, `fee-${i}`, 'NEEDS_REVIEW', fee.quantity, fee.asset));
        reasons.push(`Fee paid in ${fee.asset}: deductibility and valuation unconfirmed (advisor question 1).`);
      }
    });
    const needsReview = lines.some((l) => l.taxKind === 'NEEDS_REVIEW');
    return { eventId: event.id, kind: 'VC_SELL', reviewStatus: needsReview ? 'NEEDS_REVIEW' : 'AUTO', ruleId: 'trade-sell', reasons, lines };
  }

  // Virtual currency ↔ virtual currency: not taxable, costs not deductible (S1)
  if (qGiven === 'VIRTUAL_CURRENCY' && qReceived === 'VIRTUAL_CURRENCY') {
    const reasons = ['Exchange between virtual currencies is not taxable (R1).'];
    if (fees.length > 0) reasons.push('Costs of a virtual-currency exchange are not deductible (S1).');
    return { eventId: event.id, kind: 'VC_TO_VC', reviewStatus: 'AUTO', ruleId: 'trade-vc-vc', reasons, lines: [] };
  }

  // fiat ↔ fiat
  return {
    eventId: event.id,
    kind: 'FIAT_EXCHANGE',
    reviewStatus: 'AUTO',
    ruleId: 'trade-fiat-fiat',
    reasons: ['Currency exchange between legal tenders is outside the crypto part of PIT-38.'],
    lines: [],
  };
}

/** Applies a reviewed user decision. Amount-bearing kinds must carry explicit lines. */
export function applyOverride(event: LedgerEvent, override: ClassificationOverride, ctx: ClassifyContext): Classification {
  if (override.eventId !== event.id) throw new Error('Override does not belong to this event');
  if (override.reason.trim() === '') throw new Error('A manual classification requires a reason');
  const lines = (override.lines ?? []).map((l, i) => line(event, `manual-${i}`, l.taxKind, l.amount, l.currency));
  const nonTaxable = ['VC_TO_VC', 'OWN_TRANSFER', 'FIAT_MOVEMENT', 'FIAT_EXCHANGE', 'DERIVATIVE'] as const;
  if ((nonTaxable as readonly string[]).includes(override.kind)) {
    if (lines.length > 0) throw new Error(`${override.kind} cannot carry tax lines`);
  } else if (lines.length === 0) {
    // e.g. VC_BUY confirmed as-is: reuse automatic lines but drop unresolved review lines
    const auto = classifyEvent(event, ctx).lines.filter((l) => l.taxKind !== 'NEEDS_REVIEW');
    if (auto.length === 0) throw new Error(`${override.kind} needs explicit tax lines`);
    return { eventId: event.id, kind: override.kind, reviewStatus: 'MANUAL', ruleId: 'manual', reasons: [override.reason], lines: auto };
  }
  return { eventId: event.id, kind: override.kind, reviewStatus: 'MANUAL', ruleId: 'manual', reasons: [override.reason], lines };
}
