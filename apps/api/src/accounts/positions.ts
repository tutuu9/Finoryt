import { z } from 'zod';
import { normalize, type Entry } from '../finance/statement.js';
import { Dec } from '@finoryt/shared';
import type { ApiCredentials } from './credential-cipher.js';

const decimal = z
  .string()
  .regex(/^-?\d+(\.\d+)?([Ee][+-]?\d{1,2})?$/)
  .transform((value) => new Dec(value).toFixed());
const schema = z.array(
  z.object({
    instrument: z.object({ ticker: z.string() }),
    quantity: decimal,
    walletImpact: z.object({
      currency: z.string(),
      currentValue: decimal,
      totalCost: decimal,
      unrealizedProfitLoss: decimal,
    }),
  }),
);

// https://docs.trading212.com/api/positions/getpositions
// Node 24 provides the original numeric lexeme to the reviver, including fractional shares.
async function get(credentials: ApiCredentials, request: typeof fetch, path: string): Promise<unknown> {
  const token = Buffer.from(credentials.apiKey + ':' + credentials.apiSecret).toString('base64');
  const res = await request('https://live.trading212.com/api/v0/equity/' + path, {
    method: 'GET',
    redirect: 'error',
    headers: { Authorization: 'Basic ' + token },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error('Positions unavailable');
  return JSON.parse(await res.text(), (_key: string, v: unknown, context?: { source?: string }) =>
    typeof v === 'number' ? context?.source : v,
  );
}

export async function positions(credentials: ApiCredentials, request: typeof fetch = fetch) {
  const data = await get(credentials, request, 'positions');
  return schema.parse(data).map((p) => ({ ticker: p.instrument.ticker, quantity: p.quantity, ...p.walletImpact }));
}

// Public instrument types only. Do not retain account entitlements or credentials.
const types = new Map<string, { value: string; expires: number }>();
const catalog = z.array(z.object({ ticker: z.string(), type: z.string() }));
const trade = z.object({
  order: z.object({ id: z.string(), ticker: z.string(), side: z.enum(['BUY', 'SELL']) }),
  fill: z.object({
    id: z.string(),
    type: z.literal('TRADE'),
    filledAt: z.string(),
    quantity: decimal,
    walletImpact: z.object({ currency: z.string(), netValue: decimal }),
  }),
});

// https://docs.trading212.com/api/historical-events/orders_1.md
// Only fixed GET paths. A pagination link can supply a numeric cursor, never the request URL.
export async function fills(
  accountId: string,
  credentials: ApiCredentials,
  cursor?: string,
  request: typeof fetch = fetch,
) {
  const path = 'history/orders?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
  const page = z
    .object({ items: z.array(z.unknown()).max(50), nextPagePath: z.string().nullish() })
    .parse(await get(credentials, request, path));
  const next = page.nextPagePath ? new URL(page.nextPagePath, 'https://live.trading212.com') : null;
  const nextCursor = next
    ? z
        .string()
        .regex(/^[0-9]{1,30}$/)
        .parse(next.searchParams.get('cursor'))
    : null;
  if (
    next &&
    (next.origin !== 'https://live.trading212.com' ||
      next.pathname !== '/api/v0/equity/history/orders' ||
      nextCursor === cursor)
  )
    throw new Error('Invalid pagination');
  const trades = page.items.map((v) => trade.safeParse(v));
  if (trades.some((t) => t.success && (types.get(t.data.order.ticker)?.expires ?? 0) < Date.now())) {
    const list = catalog.parse(await get(credentials, request, 'metadata/instruments'));
    const expires = Date.now() + 600000;
    types.clear();
    for (const item of list) types.set(item.ticker, { value: item.type, expires });
  }
  const entries: Entry[] = [];
  for (const [index, result] of trades.entries()) {
    if (!result.success) continue;
    const { order, fill } = result.data;
    const instrument = types.get(order.ticker)?.value;
    if (instrument !== 'ETF' && instrument !== 'STOCK') continue;
    // Cash is already net. Preserve the tax breakdown in the raw payload without debiting fees twice.
    const impact = new Dec(fill.walletImpact.netValue).abs();
    const row = {
      date: fill.filledAt,
      orderId: order.id,
      fillId: fill.id,
      kind: order.side,
      currency: fill.walletImpact.currency,
      amount: (order.side === 'BUY' ? impact.neg() : impact).toFixed(),
      quantity: new Dec(fill.quantity).abs().toFixed(),
      instrument,
      // Tickers can hold a lower-case exchange letter. Asset codes are upper case.
      symbol: order.ticker.toUpperCase(),
    };
    const [entry] = normalize({ id: accountId, source: 'TRADING_212' }, [row]);
    entries.push({ ...entry!, row: index + 1, payload: { record: page.items[index], instrument } });
  }
  return { entries, skipped: page.items.length - entries.length, nextCursor };
}
