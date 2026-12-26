/** Until the end of April people still work on the return for the previous year. */
export function defaultTaxYear(now = new Date()): number {
  return now.getUTCMonth() < 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
}

export const taxYear = (requested: string | undefined): number => Number(requested) || defaultTaxYear();
