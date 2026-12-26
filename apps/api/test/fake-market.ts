/** Fake public OKX candles: the same synthetic close on every UTC day since a listing, newest first. */
import type { FetchLike } from '@finoryt/integrations';

const DAY = 86_400_000;
const LISTED: Record<string, { since: string; close: string }> = {
  'BTC-EUR': { since: '2026-01-20', close: '110' },
  'BTC-USDT': { since: '2025-01-01', close: '125' },
  'USDT-EUR': { since: '2025-01-01', close: '0.9' },
};

export function fakeMarket() {
  const market = { calls: [] as string[], down: false, fetch: undefined as unknown as FetchLike };
  market.fetch = async (input, init) => {
    const url = new URL(input);
    const query = Object.fromEntries(url.searchParams);
    market.calls.push(query.instId ?? url.pathname);
    if (url.hostname !== 'eea.okx.com' || url.pathname !== '/api/v5/market/history-candles' || query.bar !== '1Dutc')
      return new Response('unexpected request', { status: 400 });
    if (Object.keys(init?.headers ?? {}).length) return new Response('unexpected headers', { status: 400 });
    if (market.down) return new Response('down', { status: 503 });
    const pair = LISTED[query.instId ?? ''];
    if (!pair) return Response.json({ code: '51001', msg: "Instrument ID doesn't exist.", data: [] });
    const data: string[][] = [];
    const now = Date.now();
    for (let t = Number.parseInt(query.after!, 10) - DAY; t >= Date.parse(pair.since) && data.length < 300; t -= DAY) {
      if (t <= now) data.push([String(t), '1', '1', '1', pair.close, '1', '1', '1', t + DAY <= now ? '1' : '0']);
    }
    return Response.json({ code: '0', msg: '', data });
  };
  return market;
}
