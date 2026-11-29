/**
 * Decimal policy (ADR-0004): every amount is a decimal string at the boundary and a Decimal inside.
 * A dedicated Decimal constructor keeps settings isolated from other users of decimal.js.
 */
import { Decimal as DecimalJs } from 'decimal.js';

export const Dec = DecimalJs.clone({ precision: 40, rounding: DecimalJs.ROUND_HALF_UP, toExpNeg: -40, toExpPos: 40 });
export type Dec = InstanceType<typeof Dec>;

const DECIMAL_STRING = /^-?\d+(\.\d+)?$/;

/** Parses a decimal string strictly — no exponents, no thousands separators, no JS numbers. */
export function parseDecimal(value: string, field: string): Dec {
  if (typeof value !== 'string' || !DECIMAL_STRING.test(value)) {
    throw new TypeError(`${field}: expected a decimal string like "123.45", got ${JSON.stringify(value)}`);
  }
  return new Dec(value);
}

/** PLN with grosze (0.01), half-up. */
export function toGrosze(value: Dec): Dec {
  return value.toDecimalPlaces(2, Dec.ROUND_HALF_UP);
}

/** Full złoty: < 50 gr down, ≥ 50 gr up (MF PIT-38 brochure 2025, poz. 41 and 45). Inputs here are non-negative. */
export function toFullZloty(value: Dec): Dec {
  return value.toDecimalPlaces(0, Dec.ROUND_HALF_UP);
}

export function formatPln(value: Dec): string {
  return value.toFixed(2);
}
