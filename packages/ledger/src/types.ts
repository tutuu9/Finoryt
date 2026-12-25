/**
 * Ledger domain model (docs/architecture/data-model.md):
 *   RawRecord (immutable source row/API item) → LedgerEvent (+ legs) → Classification → tax-engine entries.
 *
 * Invariants for adapters:
 * - Quantities are positive decimal strings; direction is given by the leg role.
 * - TRADE: exactly one OUT leg and one IN leg (what was given / what was received), plus 0..n FEE legs.
 *   The IN leg of a sale is the GROSS proceeds before fees; fees are separate FEE legs. If a source only
 *   reports net proceeds, the IN leg is the net amount and no FEE leg is added (never both).
 * - Timestamps are ISO-8601 instants (UTC); the tax date is derived in Europe/Warsaw.
 */

export type SourceKind = 'OKX_EU' | 'BYBIT_EU' | 'MEXC' | 'REVOLUT' | 'ZEN' | 'MBANK' | 'XTB' | 'TRADING_212' | 'MANUAL';

export type RawOrigin = 'API' | 'FILE' | 'MANUAL';

export interface RawRecord {
  source: SourceKind;
  accountId: string;
  origin: RawOrigin;
  /** Dataset / report name, e.g. "spot-fills", "funding-bills". */
  dataset: string;
  /** Stable id from the source when available (tradeId, billId, txId…). */
  externalId?: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
}

export type EventType =
  | 'TRADE' // asset exchanged for another asset (fiat or crypto)
  | 'TRANSFER_IN' // crypto received from an own or external wallet/account
  | 'TRANSFER_OUT' // crypto sent to an own or external wallet/account
  | 'FIAT_DEPOSIT'
  | 'FIAT_WITHDRAWAL'
  | 'CRYPTO_PAYMENT' // crypto spent on goods/services/obligations; needs counterValue
  | 'REWARD' // earn, staking, airdrop, bonus, cashback, referral
  | 'FEE' // standalone fee not attached to another event
  | 'ADJUSTMENT' // manual correction with explicit tax lines
  | 'UNKNOWN';

export type Channel = 'SPOT' | 'CONVERT' | 'P2P' | 'CARD' | 'OTC' | 'EARN' | 'AIRDROP' | 'BONUS' | 'NETWORK' | 'MANUAL' | 'DERIVATIVE';

export type LegRole = 'IN' | 'OUT' | 'FEE';

export interface Leg {
  role: LegRole;
  asset: string;
  /** Positive decimal string. */
  quantity: string;
}

export interface Money {
  amount: string;
  currency: string;
}

export interface LedgerEvent {
  relatedAsset?: string;
  id: string;
  source: SourceKind;
  accountId: string;
  type: EventType;
  channel?: Channel;
  /** ISO-8601 instant, e.g. "2026-01-07T10:15:00.000Z". */
  occurredAt: string;
  legs: Leg[];
  /** idempotencyKeys of the raw records this event was built from. */
  rawKeys: string[];
  /** Value received for a CRYPTO_PAYMENT (goods/services), with evidence. */
  counterValue?: Money;
  /** Explicit tax lines for ADJUSTMENT events (manual, with reason). */
  adjustment?: { reason: string; lines: ManualTaxLine[] };
  note?: string;
}

export type TaxLineKind = 'VC_DISPOSAL_REVENUE' | 'VC_ACQUISITION_COST' | 'VC_DISPOSAL_COST' | 'NEEDS_REVIEW';

export interface ManualTaxLine {
  taxKind: Exclude<TaxLineKind, 'NEEDS_REVIEW'>;
  amount: string;
  currency: string;
}

/** A taxable amount derived from an event (before FX conversion). */
export interface TaxLine {
  id: string;
  eventId: string;
  taxKind: TaxLineKind;
  amount: string;
  currency: string;
}

export type ClassificationKind =
  | 'VC_BUY' // fiat → virtual currency
  | 'VC_SELL' // virtual currency → fiat
  | 'VC_TO_VC' // non-taxable exchange between virtual currencies
  | 'VC_PAYMENT' // virtual currency → goods/services
  | 'OWN_TRANSFER'
  | 'FIAT_MOVEMENT'
  | 'FIAT_EXCHANGE' // fiat → fiat (outside the crypto part of PIT-38)
  | 'MANUAL_ADJUSTMENT'
  | 'DERIVATIVE' // futures/perpetual result: not a virtual-currency disposal, outside poz. 36–45
  | 'NEEDS_REVIEW';

export type ReviewStatus = 'AUTO' | 'NEEDS_REVIEW' | 'MANUAL';

export interface Classification {
  eventId: string;
  kind: ClassificationKind;
  reviewStatus: ReviewStatus;
  /** Rule id that produced the classification, or "manual". */
  ruleId: string;
  /** Human-readable reasons (shown in the review queue / explanations). */
  reasons: string[];
  lines: TaxLine[];
}

/** User decision recorded in the review queue (audited by the app). */
export interface ClassificationOverride {
  eventId: string;
  kind: Exclude<ClassificationKind, 'NEEDS_REVIEW'>;
  /** Explicit tax lines; required for kinds whose amounts cannot be derived from legs. */
  lines?: ManualTaxLine[];
  reason: string;
}
