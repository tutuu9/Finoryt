/**
 * Immutable rule sets for the virtual-currency part of PIT-38 (ADR-0006, docs/tax/rule-versioning.md).
 * A published rule set is never edited; corrections create a new revision (-v2).
 */

export type SemanticField =
  | 'revenue' // Przychód
  | 'costsYear' // Koszty uzyskania przychodów poniesione w roku podatkowym
  | 'costsPrior' // Koszty poniesione w latach ubiegłych i nieodliczone
  | 'income' // Dochód
  | 'excessCosts' // Koszty niepotrącone (do przeniesienia)
  | 'taxBase' // Podstawa obliczenia podatku
  | 'rate' // Stawka podatku
  | 'tax' // Podatek od dochodów, o których mowa w art. 30b ust. 1a
  | 'foreignTax' // Podatek zapłacony za granicą
  | 'taxDue'; // Podatek należny

export const SEMANTIC_FIELDS: readonly SemanticField[] = [
  'revenue', 'costsYear', 'costsPrior', 'income', 'excessCosts', 'taxBase', 'rate', 'tax', 'foreignTax', 'taxDue',
];

/** Polish labels shown in both UI languages (brochure wording; on-form labels to be confirmed, FIN-005). */
export const FIELD_LABELS_PL: Record<SemanticField, string> = {
  revenue: 'Przychód',
  costsYear: 'Koszty uzyskania przychodów',
  costsPrior: 'Koszty uzyskania przychodów poniesione w latach ubiegłych i nieodliczone',
  income: 'Dochód',
  excessCosts: 'Koszty uzyskania przychodów niepotrącone w roku podatkowym',
  taxBase: 'Podstawa obliczenia podatku',
  rate: 'Stawka podatku',
  tax: 'Podatek od dochodów, o których mowa w art. 30b ust. 1a ustawy',
  foreignTax: 'Podatek zapłacony za granicą',
  taxDue: 'Podatek należny',
};

export interface Source {
  id: string;
  title: string;
  url: string;
  checkedAt: string;
}

export interface RuleSet {
  id: string;
  country: 'PL';
  taxYear: number;
  status: 'supported' | 'provisional';
  form: { code: 'PIT-38'; version: string | null; verified: boolean };
  /** Decimal string. */
  rate: string;
  rounding: { perConversion: 'PLN_0.01_HALF_UP'; taxBase: 'PLN_FULL_HALF_UP'; taxDue: 'PLN_FULL_HALF_UP' };
  fxRule: 'NBP_A_MID_LAST_BUSINESS_DAY_BEFORE';
  /** Field numbers ("poz.") — null when not verified for this year. */
  fieldNumbers: Record<SemanticField, string | null>;
  deadlines: { filingFrom: string; filingTo: string; paymentBy: string; timezone: 'Europe/Warsaw'; verified: boolean };
  sources: Source[];
  assumptions: string[];
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

const MF_CRYPTO: Source = {
  id: 'S1',
  title: 'MF — Zbycie kryptowalut',
  url: 'https://www.podatki.gov.pl/podatki-osobiste/pit/informacje-podstawowe/co-jest-opodatkowane/zbycie-kryptowalut/',
  checkedAt: '2026-11-29',
};
const MF_BROCHURE_2025: Source = {
  id: 'S3',
  title: 'MF — Broszura informacyjna do PIT-38 za 2025 r.',
  url: 'https://www.podatki.gov.pl/media/g5ebnm2e/broszura-do-pit-38-za-2025-r.pdf',
  checkedAt: '2026-11-29',
};
const NBP_API: Source = { id: 'S6', title: 'NBP Web API', url: 'https://api.nbp.pl/en.html', checkedAt: '2026-11-29' };

const COMMON_ASSUMPTIONS = [
  'A1: each foreign-currency amount is converted separately and rounded to 0.01 PLN (half-up) before summing.',
  'Event dates are local dates in Europe/Warsaw.',
  'Foreign tax credit (poz. 44) is entered manually and defaults to 0.',
];

const NULL_FIELDS: Record<SemanticField, string | null> = {
  revenue: null, costsYear: null, costsPrior: null, income: null, excessCosts: null,
  taxBase: null, rate: null, tax: null, foreignTax: null, taxDue: null,
};

export const PL_2025_V1: RuleSet = deepFreeze({
  id: 'PL-2025-v1',
  country: 'PL',
  taxYear: 2025,
  status: 'supported',
  form: { code: 'PIT-38', version: '18', verified: true },
  rate: '0.19',
  rounding: { perConversion: 'PLN_0.01_HALF_UP', taxBase: 'PLN_FULL_HALF_UP', taxDue: 'PLN_FULL_HALF_UP' },
  fxRule: 'NBP_A_MID_LAST_BUSINESS_DAY_BEFORE',
  fieldNumbers: {
    revenue: '36', costsYear: '37', costsPrior: '38', income: '39', excessCosts: '40',
    taxBase: '41', rate: '42', tax: '43', foreignTax: '44', taxDue: '45',
  },
  deadlines: { filingFrom: '2026-02-15', filingTo: '2026-04-30', paymentBy: '2026-04-30', timezone: 'Europe/Warsaw', verified: true },
  sources: [MF_CRYPTO, MF_BROCHURE_2025, NBP_API],
  assumptions: COMMON_ASSUMPTIONS,
} satisfies RuleSet);

export const PL_2026_V1: RuleSet = deepFreeze({
  id: 'PL-2026-v1',
  country: 'PL',
  taxYear: 2026,
  status: 'provisional',
  form: { code: 'PIT-38', version: null, verified: false },
  rate: '0.19',
  rounding: { perConversion: 'PLN_0.01_HALF_UP', taxBase: 'PLN_FULL_HALF_UP', taxDue: 'PLN_FULL_HALF_UP' },
  fxRule: 'NBP_A_MID_LAST_BUSINESS_DAY_BEFORE',
  fieldNumbers: NULL_FIELDS,
  // 30 April 2027 is a Friday; to be confirmed with the official 2026 brochure (FIN-003).
  deadlines: { filingFrom: '2027-02-15', filingTo: '2027-04-30', paymentBy: '2027-04-30', timezone: 'Europe/Warsaw', verified: false },
  sources: [MF_CRYPTO, NBP_API],
  assumptions: [...COMMON_ASSUMPTIONS, 'MF lists PIT-38(18) for 2025 and 2026; the 2026 brochure is not verified yet, so semantics of PL-2025-v1 are assumed unchanged.'],
} satisfies RuleSet);

export const RULE_SETS: readonly RuleSet[] = [PL_2025_V1, PL_2026_V1];

export function ruleSetForYear(taxYear: number): RuleSet | undefined {
  return RULE_SETS.filter((r) => r.taxYear === taxYear).at(-1);
}

export function ruleSetById(id: string): RuleSet | undefined {
  return RULE_SETS.find((r) => r.id === id);
}
