/** Fake MEXC Spot API answering from the synthetic fixture (no network). */
import type { FetchLike } from '@finoryt/integrations';
import { MEXC_FIXTURE } from '../../../packages/integrations/test/fixtures/synthetic/mexc.js';

/** `state.rejectKey` makes signed requests fail as with a revoked or expired key. */
export function fakeMexcFetch(): { fetch: FetchLike; balances: string[]; state: { rejectKey: boolean } } {
  const balances = ['BTC', 'ETH'];
  const state = { rejectKey: false };
  const fetch: FetchLike = async (input) => {
    const url = new URL(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.hostname !== 'api.mexc.com') return json({ code: 1, msg: 'unexpected host' }, 400);
    if (state.rejectKey && url.searchParams.has('signature')) return json({ code: 10072, msg: 'invalid access key' }, 400);
    switch (url.pathname) {
      case '/api/v3/time': return json({ serverTime: Date.now() });
      case '/api/v3/account': return json({ balances: balances.map((asset) => ({ asset, free: '1', locked: '0' })) });
      case '/api/v3/exchangeInfo': return json({ symbols: MEXC_FIXTURE.symbols });
      case '/api/v3/capital/deposit/hisrec': return json(MEXC_FIXTURE.deposits);
      case '/api/v3/capital/withdraw/history': return json(MEXC_FIXTURE.withdrawals);
      case '/api/v3/capital/convert': return json({ data: MEXC_FIXTURE['dust-convert'], page: 1, totalPageNum: 1 });
      case '/api/v3/myTrades': return json(MEXC_FIXTURE['spot-trades'].filter((t) => 'symbol' in t && t.symbol === url.searchParams.get('symbol')));
      default: return json({ code: 1, msg: 'unknown path' }, 404);
    }
  };
  return { fetch, balances, state };
}
