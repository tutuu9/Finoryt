/** Fake OKX EU API answering from the synthetic fixture (no network). */
import type { FetchLike } from '@finoryt/integrations';
import { OKX_FIXTURE } from '../../../packages/integrations/test/fixtures/synthetic/okx-eu.js';

const ROUTES: Record<string, keyof typeof OKX_FIXTURE> = {
  '/api/v5/trade/fills-history': 'spot-fills',
  '/api/v5/account/bills-archive': 'trading-bills',
  '/api/v5/asset/bills-history': 'funding-bills',
  '/api/v5/asset/deposit-history': 'deposits',
  '/api/v5/asset/withdrawal-history': 'withdrawals',
  '/api/v5/asset/convert/history': 'convert-history',
};

export function fakeOkxFetch(options: { perm?: string; failConfig?: boolean } = {}): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.hostname !== 'eea.okx.com') return json({ code: '1', msg: 'unexpected host' }, 400);
    if (url.pathname === '/api/v5/public/time') return json({ code: '0', msg: '', data: [{ ts: String(Date.now()) }] });
    if (url.pathname === '/api/v5/account/config') {
      if (options.failConfig) return json({ code: '50111', msg: 'Invalid OK-ACCESS-KEY' }, 401);
      return json({ code: '0', msg: '', data: [{ perm: options.perm ?? 'read_only' }] });
    }
    const dataset = ROUTES[url.pathname];
    if (!dataset) return json({ code: '1', msg: 'unknown path' }, 404);
    // single page: everything on the first request, nothing after the cursor
    return json({ code: '0', msg: '', data: url.searchParams.get('after') ? [] : OKX_FIXTURE[dataset] });
  };
  return { fetch, calls };
}
