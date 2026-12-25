import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { warsawLocalDate } from '@finoryt/shared';

export const month = z.string().regex(/^(19|20)\d\d-(0[1-9]|1[0-2])$/);
export const signedAmount = z.string().regex(/^-?\d{1,20}(\.\d{1,18})?$/);
/** Asset codes as stored in the ledger: PLN, BTC, ETF:EXAMPLE. */
export const assetCode = z.string().regex(/^((ETF|STOCK|SECURITY):)?[A-Z0-9][A-Z0-9._-]{0,29}$/);
/** A calendar day in Poland that has already started. */
export const pastDay = z.iso.date().refine((d) => d >= '1900-01-01' && d <= warsawLocalDate(new Date()));

export function validate<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException({ code: 'INVALID_INPUT' });
  return result.data;
}
export const asDate = (day: string) => new Date(day + 'T00:00:00Z');
export const asDay = (date: Date) => date.toISOString().slice(0, 10);
