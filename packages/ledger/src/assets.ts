/**
 * Asset qualification (docs/tax/poland-rules.md R2). A crypto→crypto exchange is non-taxable only
 * when BOTH assets are virtual currencies (art. 2 ust. 2 pkt 26 AML act). Qualification is decided
 * per asset with a source — never from the ticker, a fiat peg or the name. Unknown → review.
 */

export type Qualification = 'FIAT' | 'VIRTUAL_CURRENCY' | 'NOT_VIRTUAL_CURRENCY' | 'UNKNOWN';

export interface AssetQualificationEntry {
  asset: string;
  qualification: Exclude<Qualification, 'FIAT' | 'UNKNOWN'>;
  /** "confirmed" needs a cited source; "assumed" is a working assumption pending FIN-007 (#7). */
  basis: 'confirmed' | 'assumed';
  source: string;
  checkedAt: string;
}

export interface AssetQualificationTable {
  version: string;
  entries: readonly AssetQualificationEntry[];
}

/** ISO 4217 currencies seen on supported platforms; all are legal tender ("prawny środek płatniczy"). */
export const FIAT_CURRENCIES: ReadonlySet<string> = new Set([
  'PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'RON', 'BGN', 'JPY', 'CAD', 'AUD',
  'NZD', 'TRY', 'UAH', 'BRL', 'MXN', 'ZAR', 'HKD', 'SGD', 'CNY', 'KRW', 'INR', 'ILS', 'ISK', 'AED',
]);

const ASSUMED = (asset: string): AssetQualificationEntry => ({
  asset,
  qualification: 'VIRTUAL_CURRENCY',
  basis: 'assumed',
  source: 'Working assumption: decentralised payment-type cryptocurrency; to be confirmed in FIN-007 (#7).',
  checkedAt: '2026-11-29',
});

/**
 * USDC: maintainer decision 2026-12-03 (#7) — treated as a virtual currency, following the common Polish
 * practice for stablecoins. Open point: under MiCA USDC is an e-money token, and the AML definition excludes
 * e-money; revisit if an advisor or a KIS interpretation says otherwise (docs/tax/poland-rules.md R2).
 */
const USDC: AssetQualificationEntry = {
  asset: 'USDC',
  qualification: 'VIRTUAL_CURRENCY',
  basis: 'assumed',
  source: 'Maintainer decision 2026-12-03 (#7): stablecoin treated as waluta wirtualna (common practice); MiCA e-money-token status not yet assessed by an advisor.',
  checkedAt: '2026-12-03',
};

/**
 * Initial table. Other stablecoins and e-money tokens (USDT, EURC, …) are deliberately absent → UNKNOWN →
 * review, until their qualification is decided (advisor question 4).
 */
export const DEFAULT_ASSET_TABLE: AssetQualificationTable = Object.freeze({
  version: '2026-12-03.1',
  entries: Object.freeze([...['BTC', 'ETH', 'LTC', 'BCH', 'XRP', 'ADA', 'SOL', 'DOT', 'DOGE', 'TRX', 'XLM', 'AVAX', 'ATOM'].map(ASSUMED), USDC]),
});

export class AssetQualifier {
  private readonly map: Map<string, AssetQualificationEntry>;

  constructor(readonly table: AssetQualificationTable = DEFAULT_ASSET_TABLE) {
    this.map = new Map(table.entries.map((e) => [e.asset.toUpperCase(), e]));
  }

  qualify(asset: string): Qualification {
    const code = asset.toUpperCase();
    if (FIAT_CURRENCIES.has(code)) return 'FIAT';
    return this.map.get(code)?.qualification ?? 'UNKNOWN';
  }

  entry(asset: string): AssetQualificationEntry | undefined {
    return this.map.get(asset.toUpperCase());
  }
}
