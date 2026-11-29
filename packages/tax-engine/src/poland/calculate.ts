/**
 * Annual calculation of the virtual-currency part of PIT-38 (art. 30b ust. 1a ustawy o PIT).
 *
 * Rules implemented (docs/tax/poland-rules.md):
 * - R3/R4: annual cost pool, no FIFO; costs of the year are reported even without revenue;
 *   excess costs are carried to the next year's "costs prior" (art. 22 ust. 16).
 * - R4: income = max(0, revenue − costs); tax base and tax due rounded to full złoty (brochure 2025, poz. 41/45).
 * - R5: foreign-currency amounts are converted with the NBP table A mid rate from the last business day
 *   before the event (art. 11a). The engine does not fetch rates; it validates the applied rate.
 *
 * Pure and deterministic: same input → same output (including inputHash).
 */
import { createHash } from 'node:crypto';
import { Dec, formatPln, parseDecimal, toFullZloty, toGrosze } from '../decimal.js';
import { FIELD_LABELS_PL, ruleSetById, ruleSetForYear, SEMANTIC_FIELDS, type RuleSet, type SemanticField } from './rulesets.js';

export const ENGINE_VERSION = '0.1.0';

export type TaxKind =
  | 'VC_DISPOSAL_REVENUE' // sale for fiat, payment for goods/services, settling obligations (art. 17 ust. 1f)
  | 'VC_ACQUISITION_COST' // documented direct acquisition expense (art. 22 ust. 14)
  | 'VC_DISPOSAL_COST' // costs related to disposal, incl. intermediary fees (art. 22 ust. 14)
  | 'NEEDS_REVIEW'; // classification not confirmed — never counted, always a blocker

export interface AppliedFx {
  /** ISO 4217 code of the converted amount. */
  currency: string;
  /** NBP table A mid rate as a decimal string. */
  mid: string;
  /** NBP table number, e.g. "002/A/NBP/2026". */
  table: string;
  /** NBP effectiveDate (YYYY-MM-DD). Must be strictly before the event date. */
  effectiveDate: string;
}

export interface TaxEntry {
  /** Stable reference to the classified event (for drill-down). */
  id: string;
  taxKind: TaxKind;
  /** Event date in Europe/Warsaw (YYYY-MM-DD). */
  localDate: string;
  /** Non-negative decimal string in `currency`. */
  amount: string;
  currency: string;
  fx?: AppliedFx;
  note?: string;
}

export interface CarryForwardCandidate {
  id: string;
  /** The year whose "excess costs" are carried (must be taxYear − 1). */
  fromYear: number;
  amount: string;
  origin: 'FINORYT_SNAPSHOT' | 'MANUAL_FILED_RETURN';
  selected: boolean;
  evidence?: string;
}

export interface CalculationInput {
  taxYear: number;
  /** Defaults to the latest rule set for the year. */
  ruleSetId?: string;
  entries: readonly TaxEntry[];
  carryForward?: readonly CarryForwardCandidate[];
  /** Foreign tax credit (poz. 44), PLN decimal string; default "0". */
  foreignTaxCredit?: string;
}

export type BlockerCode =
  | 'UNSUPPORTED_YEAR'
  | 'RULE_SET_PROVISIONAL'
  | 'NEEDS_REVIEW'
  | 'MISSING_RATE'
  | 'INVALID_RATE'
  | 'ENTRY_OUTSIDE_TAX_YEAR'
  | 'INVALID_AMOUNT'
  | 'DUPLICATE_ENTRY_ID'
  | 'CARRY_FORWARD_NOT_SELECTED'
  | 'CARRY_FORWARD_MULTIPLE_SELECTED'
  | 'CARRY_FORWARD_WRONG_YEAR';

export type WarningCode = 'CARRY_FORWARD_DISCREPANCY' | 'FOREIGN_TAX_CAPPED';

export interface Issue<C extends string> {
  code: C;
  message: string;
  entryIds?: string[];
}

export interface EntryResult {
  id: string;
  taxKind: TaxKind;
  field: 'revenue' | 'costsYear' | null;
  included: boolean;
  /** PLN amount (2 decimals) when included. */
  pln: string | null;
  conversion: { amount: string; currency: string; mid: string; table: string; effectiveDate: string } | null;
}

export interface FieldExplanation {
  formula: string;
  entryIds: string[];
}

export interface CalculationResult {
  taxYear: number;
  ruleSetId: string | null;
  engineVersion: string;
  /** FINAL only when the rule set is supported and there are no blockers. */
  status: 'FINAL' | 'PRELIMINARY' | 'UNSUPPORTED';
  fields: Record<SemanticField, string> | null;
  fieldNumbers: Record<SemanticField, string | null> | null;
  labelsPl: Record<SemanticField, string>;
  explanations: Record<SemanticField, FieldExplanation> | null;
  carryForwardUsed: { id: string; origin: CarryForwardCandidate['origin']; amount: string } | null;
  entries: EntryResult[];
  blockers: Issue<BlockerCode>[];
  warnings: Issue<WarningCode>[];
  inputHash: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RATE_GAP_DAYS = 14; // sanity bound: NBP never skips this many days

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]));
  }
  return value;
}

export function hashInput(input: CalculationInput, ruleSetId: string | null): string {
  const normalized = {
    ...input,
    ruleSetId,
    entries: [...input.entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    carryForward: [...(input.carryForward ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1)),
    engineVersion: ENGINE_VERSION,
  };
  return createHash('sha256').update(JSON.stringify(canonical(normalized))).digest('hex');
}

function daysBetween(earlier: string, later: string): number {
  return (Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / 86_400_000;
}

export function calculatePit38Crypto(input: CalculationInput): CalculationResult {
  const ruleSet: RuleSet | undefined = input.ruleSetId ? ruleSetById(input.ruleSetId) : ruleSetForYear(input.taxYear);
  const blockers: Issue<BlockerCode>[] = [];
  const warnings: Issue<WarningCode>[] = [];
  const inputHash = hashInput(input, ruleSet?.id ?? null);

  if (!ruleSet || ruleSet.taxYear !== input.taxYear) {
    return {
      taxYear: input.taxYear,
      ruleSetId: null,
      engineVersion: ENGINE_VERSION,
      status: 'UNSUPPORTED',
      fields: null,
      fieldNumbers: null,
      labelsPl: FIELD_LABELS_PL,
      explanations: null,
      carryForwardUsed: null,
      entries: [],
      blockers: [{ code: 'UNSUPPORTED_YEAR', message: `No verified rule set for tax year ${input.taxYear}.` }],
      warnings: [],
      inputHash,
    };
  }
  if (ruleSet.status === 'provisional') {
    blockers.push({ code: 'RULE_SET_PROVISIONAL', message: `${ruleSet.id} is provisional: the official form for ${ruleSet.taxYear} is not verified yet.` });
  }

  // ---- entries ---------------------------------------------------------------
  const seen = new Set<string>();
  const results: EntryResult[] = [];
  const revenueIds: string[] = [];
  const costIds: string[] = [];
  let revenue = new Dec(0);
  let costsYear = new Dec(0);

  const exclude = (entry: TaxEntry, code: BlockerCode, message: string, conversion: EntryResult['conversion'] = null): void => {
    blockers.push({ code, message, entryIds: [entry.id] });
    results.push({ id: entry.id, taxKind: entry.taxKind, field: null, included: false, pln: null, conversion });
  };

  for (const entry of input.entries) {
    if (seen.has(entry.id)) {
      exclude(entry, 'DUPLICATE_ENTRY_ID', `Entry ${entry.id} appears more than once; counted once.`);
      continue;
    }
    seen.add(entry.id);

    if (!DATE.test(entry.localDate) || Number(entry.localDate.slice(0, 4)) !== input.taxYear) {
      exclude(entry, 'ENTRY_OUTSIDE_TAX_YEAR', `Entry ${entry.id} dated ${entry.localDate} is outside tax year ${input.taxYear}.`);
      continue;
    }
    if (entry.taxKind === 'NEEDS_REVIEW') {
      exclude(entry, 'NEEDS_REVIEW', `Entry ${entry.id} is not classified yet.`);
      continue;
    }

    let amount: InstanceType<typeof Dec>;
    try {
      amount = parseDecimal(entry.amount, `entry ${entry.id} amount`);
    } catch (error) {
      exclude(entry, 'INVALID_AMOUNT', (error as Error).message);
      continue;
    }
    if (amount.isNegative()) {
      exclude(entry, 'INVALID_AMOUNT', `Entry ${entry.id}: amount must be non-negative (direction is given by taxKind).`);
      continue;
    }

    let pln: InstanceType<typeof Dec>;
    let conversion: EntryResult['conversion'] = null;
    if (entry.currency === 'PLN') {
      pln = toGrosze(amount);
    } else {
      const fx = entry.fx;
      if (!fx) {
        exclude(entry, 'MISSING_RATE', `Entry ${entry.id}: no NBP rate for ${entry.currency} before ${entry.localDate}.`);
        continue;
      }
      conversion = { amount: entry.amount, currency: entry.currency, mid: fx.mid, table: fx.table, effectiveDate: fx.effectiveDate };
      let mid: InstanceType<typeof Dec>;
      try {
        mid = parseDecimal(fx.mid, `entry ${entry.id} fx.mid`);
      } catch (error) {
        exclude(entry, 'INVALID_RATE', (error as Error).message, conversion);
        continue;
      }
      const gap = DATE.test(fx.effectiveDate) ? daysBetween(fx.effectiveDate, entry.localDate) : NaN;
      // Note: decimal.js isPositive() is true for zero, hence greaterThan(0).
      if (fx.currency !== entry.currency || !mid.greaterThan(0) || !(gap >= 1 && gap <= MAX_RATE_GAP_DAYS)) {
        exclude(
          entry,
          'INVALID_RATE',
          `Entry ${entry.id}: rate must be an NBP ${entry.currency} rate published before ${entry.localDate} (got ${fx.currency} ${fx.effectiveDate}).`,
          conversion,
        );
        continue;
      }
      pln = toGrosze(amount.times(mid)); // assumption A1
    }

    const field = entry.taxKind === 'VC_DISPOSAL_REVENUE' ? 'revenue' : 'costsYear';
    if (field === 'revenue') {
      revenue = revenue.plus(pln);
      revenueIds.push(entry.id);
    } else {
      costsYear = costsYear.plus(pln);
      costIds.push(entry.id);
    }
    results.push({ id: entry.id, taxKind: entry.taxKind, field, included: true, pln: formatPln(pln), conversion });
  }

  // ---- carry-forward (art. 22 ust. 16) ----------------------------------------
  let costsPrior = new Dec(0);
  let carryForwardUsed: CalculationResult['carryForwardUsed'] = null;
  const candidates = input.carryForward ?? [];
  if (candidates.length > 0) {
    const selected = candidates.filter((c) => c.selected);
    if (selected.length === 0) {
      blockers.push({ code: 'CARRY_FORWARD_NOT_SELECTED', message: 'Choose which carry-forward amount to use (Finoryt calculation or the filed return).' });
    } else if (selected.length > 1) {
      blockers.push({ code: 'CARRY_FORWARD_MULTIPLE_SELECTED', message: 'Only one carry-forward amount can be used; using none until resolved.' });
    } else {
      const chosen = selected[0] as CarryForwardCandidate;
      if (chosen.fromYear !== input.taxYear - 1) {
        blockers.push({ code: 'CARRY_FORWARD_WRONG_YEAR', message: `Carry-forward must come from ${input.taxYear - 1}, got ${chosen.fromYear}.` });
      } else {
        try {
          const amount = parseDecimal(chosen.amount, `carry-forward ${chosen.id}`);
          if (amount.isNegative()) throw new TypeError('carry-forward must be non-negative');
          costsPrior = toGrosze(amount);
          carryForwardUsed = { id: chosen.id, origin: chosen.origin, amount: formatPln(costsPrior) };
          for (const other of candidates) {
            if (other !== chosen && other.fromYear === chosen.fromYear && !new Dec(other.amount).equals(costsPrior)) {
              warnings.push({
                code: 'CARRY_FORWARD_DISCREPANCY',
                message: `Carry-forward ${chosen.id} (${formatPln(costsPrior)} PLN, ${chosen.origin}) differs from ${other.id} (${other.amount} PLN, ${other.origin}).`,
              });
            }
          }
        } catch (error) {
          blockers.push({ code: 'INVALID_AMOUNT', message: (error as Error).message });
        }
      }
    }
  }

  // ---- annual result (art. 30b ust. 1a) ----------------------------------------
  const totalCosts = costsYear.plus(costsPrior);
  const income = Dec.max(0, revenue.minus(totalCosts));
  const excessCosts = Dec.max(0, totalCosts.minus(revenue));
  const rate = new Dec(ruleSet.rate);
  const taxBase = toFullZloty(income);
  const tax = toGrosze(taxBase.times(rate));

  let foreignTax = new Dec(0);
  if (input.foreignTaxCredit !== undefined) {
    try {
      foreignTax = toGrosze(parseDecimal(input.foreignTaxCredit, 'foreignTaxCredit'));
      if (foreignTax.isNegative()) throw new TypeError('foreignTaxCredit must be non-negative');
    } catch (error) {
      blockers.push({ code: 'INVALID_AMOUNT', message: (error as Error).message });
      foreignTax = new Dec(0);
    }
    if (foreignTax.greaterThan(tax)) {
      warnings.push({ code: 'FOREIGN_TAX_CAPPED', message: `Foreign tax credit capped at the computed tax (${formatPln(tax)} PLN).` });
      foreignTax = tax;
    }
  }
  const taxDue = toFullZloty(tax.minus(foreignTax));

  const fields: Record<SemanticField, string> = {
    revenue: formatPln(revenue),
    costsYear: formatPln(costsYear),
    costsPrior: formatPln(costsPrior),
    income: formatPln(income),
    excessCosts: formatPln(excessCosts),
    taxBase: taxBase.toFixed(0),
    rate: rate.toString(),
    tax: formatPln(tax),
    foreignTax: formatPln(foreignTax),
    taxDue: taxDue.toFixed(0),
  };

  const n = (f: SemanticField): string => (ruleSet.fieldNumbers[f] ? `poz. ${ruleSet.fieldNumbers[f]}` : f);
  const explanations: Record<SemanticField, FieldExplanation> = {
    revenue: { formula: 'Σ revenue from paid disposal of virtual currencies (art. 17 ust. 1f)', entryIds: revenueIds },
    costsYear: { formula: 'Σ documented acquisition and disposal costs of the year (art. 22 ust. 14)', entryIds: costIds },
    costsPrior: { formula: 'excess costs carried from the previous year (art. 22 ust. 16)', entryIds: carryForwardUsed ? [carryForwardUsed.id] : [] },
    income: { formula: `max(0, ${n('revenue')} − (${n('costsYear')} + ${n('costsPrior')}))`, entryIds: [] },
    excessCosts: { formula: `max(0, (${n('costsYear')} + ${n('costsPrior')}) − ${n('revenue')}) → next year's ${n('costsPrior')}`, entryIds: [] },
    taxBase: { formula: `${n('income')} rounded to full złoty (< 50 gr down, ≥ 50 gr up)`, entryIds: [] },
    rate: { formula: `${rate.times(100).toString()}% (art. 30b ust. 1a)`, entryIds: [] },
    tax: { formula: `${n('taxBase')} × ${n('rate')}`, entryIds: [] },
    foreignTax: { formula: 'foreign tax credit entered by the user (art. 30b ust. 5e–5f)', entryIds: [] },
    taxDue: { formula: `${n('tax')} − ${n('foreignTax')}, rounded to full złoty`, entryIds: [] },
  };

  return {
    taxYear: input.taxYear,
    ruleSetId: ruleSet.id,
    engineVersion: ENGINE_VERSION,
    status: blockers.length === 0 && ruleSet.status === 'supported' ? 'FINAL' : 'PRELIMINARY',
    fields,
    fieldNumbers: { ...ruleSet.fieldNumbers },
    labelsPl: FIELD_LABELS_PL,
    explanations,
    carryForwardUsed,
    entries: results,
    blockers,
    warnings,
    inputHash,
  };
}

export { SEMANTIC_FIELDS };
