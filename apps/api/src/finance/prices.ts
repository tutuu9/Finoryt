import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import type { Prisma } from '@finoryt/database';
import { FIAT_CURRENCIES, QUOTE_ASSETS, type PricePoint } from '@finoryt/ledger';
import { Dec, warsawLocalDate } from '@finoryt/shared';
import { asDate, asDay, assetCode, pastDay } from './input.js';
import { positive, RowError } from './statement.js';
import { field } from './table.js';

/** Crypto or a security. Money is converted with NBP rates and has no price of its own. */
export const investmentCode = assetCode.refine((code) => !FIAT_CURRENCIES.has(code));
export const priceCurrency = z.string().refine((code) => FIAT_CURRENCIES.has(code) || QUOTE_ASSETS.includes(code));
export const priceInput = z
  .object({
    asset: investmentCode,
    date: pastDay,
    price: positive,
    currency: priceCurrency,
  })
  .refine((p) => p.asset !== p.currency);

const MAX_ROWS = 20000;
const MAX_BYTES = 750000;
const DATE = ['date', 'data'];
const PRICE = ['price', 'close', 'cena', 'zamkniecie', 'kurszamkniecia'];

export async function readPrices(tx: Prisma.TransactionClient, userId: string): Promise<PricePoint[]> {
  const rows = await tx.assetPrice.findMany({ where: { userId }, orderBy: [{ date: 'asc' }, { asset: 'asc' }] });
  return rows.map((p) => ({
    asset: p.asset,
    date: asDay(p.date),
    price: p.price.toFixed(),
    currency: p.currency,
    origin: p.origin,
  }));
}

function decode(bytes: Buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1250').decode(bytes);
  }
}

/**
 * Closing prices from a CSV file: `date,asset,price,currency`, or a quote history of one asset with a date and a
 * closing price column. Days without a price are counted, any other unclear row rejects the file with its number.
 */
export function decodePrices(bytes: Buffer, target?: { asset: string; currency: string }) {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('Unsupported file size');
  const text = decode(bytes);
  const first = text.split(/\r?\n/, 1)[0]!;
  const column = (labels: string[], names: string[]) => {
    const found = labels.flatMap((label, i) => (names.includes(label) ? [i] : []));
    return found.length === 1 ? found[0]! : -1;
  };
  const layouts = [';', '\t', ','].flatMap((delimiter) => {
    const labels = first.split(delimiter).map(field);
    const [date, price] = [column(labels, DATE), column(labels, PRICE)];
    return date < 0 || price < 0
      ? []
      : [{ delimiter, date, price, asset: column(labels, ['asset']), currency: column(labels, ['currency']) }];
  });
  const layout = layouts[0];
  if (!layout) throw new Error('Unknown columns');
  const own = layout.asset >= 0 && layout.currency >= 0;
  if (!own && !target) throw new Error('Unknown asset');
  const records = parse(text, {
    bom: true,
    delimiter: layout.delimiter,
    from: 2,
    info: true,
    max_record_size: 4096,
    relax_column_count: true,
    skip_empty_lines: true,
    to: MAX_ROWS + 2,
    trim: true,
  }) as unknown as { record: string[]; info: { lines: number } }[];
  if (!records.length || records.length > MAX_ROWS) throw new Error('Unsupported number of rows');

  const points = new Map<string, PricePoint>();
  let skipped = 0;
  for (const { record, info } of records) {
    const raw = record[layout.price] ?? '';
    if (['', 'null', '-'].includes(raw.toLowerCase())) {
      skipped++;
      continue;
    }
    // A comma separates decimals only when it does not separate columns: "1,234" would be ambiguous.
    const price = layout.delimiter === ',' ? raw : raw.replace(',', '.');
    const date = (record[layout.date] ?? '')
      .replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')
      .replace(/^(\d\d)\.(\d\d)\.(\d{4})$/, '$3-$2-$1');
    const result = priceInput.safeParse({
      date,
      price,
      asset: own ? record[layout.asset] : target!.asset,
      currency: own ? record[layout.currency] : target!.currency,
    });
    if (!result.success) throw new RowError(info.lines);
    const key = result.data.asset + '|' + date;
    const known = points.get(key);
    if (known && (known.currency !== result.data.currency || !new Dec(known.price).eq(price)))
      throw new RowError(info.lines);
    points.set(key, { ...result.data, origin: 'FILE' });
  }
  return { points: [...points.values()], skipped };
}

/** A file replaces downloaded prices, but never a price entered by hand. Returns the number of stored prices. */
export function storeFilePrices(tx: Prisma.TransactionClient, userId: string, points: PricePoint[]) {
  return tx.$executeRaw`
    INSERT INTO "AssetPrice" ("userId", "asset", "date", "price", "currency", "origin", "updatedAt")
    SELECT ${userId}::uuid, p.asset, p.date, p.price, p.currency, 'FILE', now()
    FROM unnest(
      ${points.map((p) => p.asset)}::text[],
      ${points.map((p) => p.date)}::date[],
      ${points.map((p) => p.price)}::numeric[],
      ${points.map((p) => p.currency)}::text[]
    ) AS p(asset, date, price, currency)
    ON CONFLICT ("userId", "asset", "date") DO UPDATE
      SET "price" = EXCLUDED."price", "currency" = EXCLUDED."currency", "origin" = 'FILE', "updatedAt" = now()
      WHERE "AssetPrice"."origin" <> 'MANUAL'`;
}

type Position = { ticker: string; quantity: string; currency: string; currentValue: string };

/**
 * Keeps today's unit value of open positions that the user has just read from the broker. A position belongs to a
 * recorded security when the symbol is the full ticker (AAPL_US_EQ) or its short form in statements (AAPL). Two
 * positions for one symbol are left out, and so are values too small to be exact.
 */
export async function storeBrokerPrices(
  tx: Prisma.TransactionClient,
  userId: string,
  accountId: string,
  positions: Position[],
) {
  const legs = await tx.eventLeg.findMany({
    where: { asset: { contains: ':' }, event: { userId, accountId, status: 'ACTIVE' } },
    select: { asset: true },
    distinct: ['asset'],
  });
  const date = asDate(warsawLocalDate(new Date()));
  let stored = 0;
  for (const { asset } of legs) {
    const symbol = asset.slice(asset.indexOf(':') + 1);
    const full = positions.filter((p) => p.ticker.toUpperCase() === symbol);
    const short = positions.filter((p) => p.ticker.replace(/[a-z]?(_[A-Z]{2})?_EQ$/, '').toUpperCase() === symbol);
    const [position, ...others] = full.length ? full : short;
    if (!position || others.length || !FIAT_CURRENCIES.has(position.currency)) continue;
    const [value, quantity] = [new Dec(position.currentValue), new Dec(position.quantity)];
    if (value.lt(1) || !quantity.gt(0)) continue;
    const key = { userId, asset, date };
    const known = await tx.assetPrice.findUnique({ where: { userId_asset_date: key } });
    if (known && known.origin !== 'BROKER') continue;
    const data = { price: value.div(quantity).toDecimalPlaces(18).toFixed(), currency: position.currency };
    await tx.assetPrice.upsert({
      where: { userId_asset_date: key },
      create: { ...key, ...data, origin: 'BROKER' },
      update: data,
    });
    stored++;
  }
  return stored;
}
