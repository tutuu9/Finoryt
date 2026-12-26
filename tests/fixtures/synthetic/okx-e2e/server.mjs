import { createServer } from 'node:http';
import { URL } from 'node:url';

const milliseconds = (iso) => String(Date.parse(iso));

function fill(billId, side, date, fillPx, fillSz, fee) {
  return {
    billId,
    instId: 'BTC-EUR',
    instType: 'SPOT',
    side,
    subType: side === 'buy' ? '1' : '2',
    fillPx,
    fillSz,
    fee,
    feeCcy: 'EUR',
    ts: milliseconds(`${date}T10:00:00Z`),
  };
}

// Replay fixed tax-year records. The additional recent deposit has no tax impact and
// remains inside the worker's overlap window for the second sync.
const recentDeposit = String(Date.now() - 3_600_000);
const okxRows = new Map([
  ['/api/v5/trade/fills-history', [
    fill('synthetic-invalid', 'buy', '2025-03-14', '10000', '', '0'),
    fill('synthetic-sell', 'sell', '2025-03-11', '20000', '0.01', '-1'),
    fill('synthetic-buy', 'buy', '2025-03-10', '10000', '0.01', '-2'),
  ]],
  ['/api/v5/account/bills-archive', []],
  ['/api/v5/asset/bills-history', [
    { billId: 'synthetic-review', type: '116', ccy: 'BTC', balChg: '0.002', ts: milliseconds('2025-03-13T10:00:00Z') },
  ]],
  ['/api/v5/asset/deposit-history', [
    { depId: 'synthetic-recent-deposit', ccy: 'BTC', amt: '0.001', state: '2', ts: recentDeposit },
    { depId: 'synthetic-deposit', ccy: 'BTC', amt: '0.005', state: '2', ts: milliseconds('2025-03-12T10:00:00Z') },
  ]],
  ['/api/v5/asset/withdrawal-history', []],
  ['/api/v5/asset/convert/history', []],
]);

const okxHeaders = ['ok-access-key', 'ok-access-sign', 'ok-access-timestamp', 'ok-access-passphrase'];
const dayMs = 86_400_000;
const nbpPath = /^\/api\/exchangerates\/rates\/a\/eur\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})\/$/;

function reply(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(body);
}

function json(response, status, value) {
  reply(response, status, JSON.stringify(value));
}

function okx(response, data) {
  json(response, 200, { code: '0', msg: '', data });
}

function nbp(response, from, to) {
  const first = Date.parse(`${from}T00:00:00Z`);
  const last = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first || last - first >= 93 * dayMs) {
    return json(response, 400, { error: 'Invalid fixture date range' });
  }

  const rates = [];
  for (let timestamp = first; timestamp <= last; timestamp += dayMs) {
    const date = new Date(timestamp);
    const weekday = date.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const day = date.toISOString().slice(0, 10);
    rates.push(`{"no":"${day.replaceAll('-', '')}/A/NBP/SYN","effectiveDate":"${day}","mid":4.2500}`);
  }
  if (rates.length === 0) return json(response, 404, { error: 'No synthetic rates for this range' });
  reply(response, 200, `{"table":"A","code":"EUR","currency":"euro","rates":[${rates.join(',')}]}`);
}

// Public daily candles: one listed pair with the same close every day. A signed request would reveal the account.
function candles(request, response, query) {
  if (okxHeaders.some((header) => request.headers[header])) {
    return json(response, 400, { error: 'Public prices must be requested without account headers' });
  }
  if (query.get('instId') !== 'BTC-EUR') {
    return json(response, 200, { code: '51001', msg: 'Unknown synthetic instrument', data: [] });
  }
  const today = Math.floor(Date.now() / dayMs) * dayMs;
  const data = [];
  let day = Math.min(today, Number(query.get('after')) - dayMs);
  for (; day >= Date.parse('2025-01-01T00:00:00Z') && data.length < 300; day -= dayMs) {
    data.push([String(day), '15000', '15000', '15000', '15000', '1', '1', '1', day < today ? '1' : '0']);
  }
  okx(response, data);
}

createServer((request, response) => {
  const url = new URL(request.url, 'http://fixture');
  if (request.method !== 'GET') return json(response, 405, { error: 'Fixture accepts GET only' });
  if (url.pathname === '/health') return json(response, 200, { status: 'ok' });
  if (url.pathname.startsWith('/api/v0/equity/')) {
    if (!request.headers.authorization?.startsWith('Basic ')) return json(response, 401, {});
    if (url.pathname.endsWith('/positions')) return json(response, 200, [{
      instrument: { ticker: 'SYNTH' }, quantity: '0.5',
      walletImpact: { currency: 'EUR', currentValue: '12', totalCost: '10', unrealizedProfitLoss: '2' },
    }]);
    if (url.pathname.endsWith('/metadata/instruments')) return json(response, 200, [{ ticker: 'SYNTH', type: 'ETF' }]);
    if (url.pathname.endsWith('/history/orders')) return json(response, 200, {items:[{
      order: { id: '12', ticker: 'SYNTH', side: 'BUY' },
      fill: { type: 'TRADE', id: '567', filledAt: '2026-03-10T12:00:00Z', quantity: '0.5', walletImpact: { currency: 'EUR', netValue: '-10' } },
    }], nextPagePath: null});
  }
  const range = nbpPath.exec(url.pathname);
  if (range) return nbp(response, range[1], range[2]);
  if (url.pathname.startsWith('/api/exchangerates/rates/a/usd/')) {
    return json(response, 404, { error: 'No synthetic USD rates' });
  }
  if (url.pathname === '/api/v5/market/history-candles') return candles(request, response, url.searchParams);
  if (url.pathname === '/api/v5/public/time') return okx(response, [{ ts: String(Date.now()) }]);

  const rows = okxRows.get(url.pathname);
  if (url.pathname === '/api/v5/account/config' || rows) {
    if (okxHeaders.some((header) => !request.headers[header])) {
      return json(response, 401, { code: '50111', msg: 'Missing synthetic request credentials', data: [] });
    }
    if (url.pathname === '/api/v5/account/config') return okx(response, [{ perm: 'read_only' }]);
    return okx(response, url.searchParams.has('after') ? [] : rows);
  }

  return json(response, 404, { error: 'Unknown fixture path' });
}).listen(8080, '0.0.0.0');
