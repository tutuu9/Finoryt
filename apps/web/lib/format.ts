/** Intl reads the decimal text itself, so an amount is rounded for display without a float in between. */
const exact = (value: string) => value as `${number}`;
const sign = (signed: boolean) => (signed ? 'exceptZero' : 'auto');
const currencies = new Set(Intl.supportedValuesOf('currency'));

/** Estimates are rounded to two decimals. */
export function formatMoney(value: string, currency: string, locale: string, signed = false): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency, signDisplay: sign(signed) }).format(exact(value));
}

/** Recorded amounts keep up to eight decimals, so that a small difference stays visible: "4.00012 EUR", "0.05 BTC". */
export function formatAmount(value: string, asset: string, locale: string, signed = false): string {
  if (!currencies.has(asset)) return formatNumber(value, locale, signed) + ' ' + asset;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: asset,
    maximumFractionDigits: 8,
    signDisplay: sign(signed),
  }).format(exact(value));
}

/** Percentage points as calculated by the API: "-10.891" → "-10.89%". */
export function formatPercent(value: string, locale: string, signed = true): string {
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'percent',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: sign(signed),
  }).format(exact(value));
}

/** Quantities and unit prices: eight decimals, or eight significant digits for smaller values. */
export function formatNumber(value: string, locale: string, signed = false): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 8,
    maximumSignificantDigits: 8,
    roundingPriority: 'morePrecision',
    signDisplay: sign(signed),
  }).format(exact(value));
}

export function formatDay(
  date: string,
  locale: string,
  options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' },
): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
}
