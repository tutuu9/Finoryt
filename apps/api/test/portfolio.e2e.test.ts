import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RatesRepository } from '../src/tax/rates.repository.js';
import { fakeNbpFetch } from './fake-nbp.js';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

const ms = (day: string) => Date.parse(day + 'T12:00:00Z');
const BROKER = `date,orderId,fillId,kind,amount,currency,fee,instrument,symbol,quantity
2026-01-05T12:00:00Z,1,1,BUY,-1000,PLN,0,ETF,DEMO,10
2026-02-02T12:00:00Z,2,2,BUY,-1200,PLN,0,ETF,DEMO,10`;
const EXCHANGE = `instId,billId,subType,side,fillPx,fillSz,fee,feeCcy,ts
USDT-EUR,1,1,buy,0.8,1000,0,EUR,${ms('2026-01-07')}
BTC-USDT,2,1,buy,100,4,0,USDT,${ms('2026-01-10')}
ABC-USDT,3,1,buy,2,50,0,USDT,${ms('2026-01-12')}`;

describe.skipIf(!dockerAvailable)('portfolio value and prices', { timeout: 180000 }, () => {
  let h: Harness;
  let investor: Harness['agent'];
  let userId: string;
  const send = (method: 'post' | 'put' | 'delete', path: string, data: object = {}, agent = investor) =>
    agent[method]('/api/v1/' + path)
      .set('Origin', TEST_ORIGIN)
      .send(data);
  const base64 = (text: string) => Buffer.from(text).toString('base64');
  const account = async (source: string, content?: string) => {
    const { id } = (await send('post', 'accounts', { source, label: source }).expect(201)).body;
    if (content) {
      const body = { format: 'csv', content: base64(content) };
      const { token } = (await send('post', 'finance/statements/' + id, body).expect(200)).body;
      await send('post', 'finance/statements/' + id, { ...body, confirm: token }).expect(200);
    }
    return id as string;
  };
  const report = async (month: string, currency = 'PLN', agent = investor) =>
    (await send('post', 'finance/portfolio', { month, currency }, agent).expect(200)).body;
  const holding = async (asset: string, month = '2026-01') =>
    (await report(month)).portfolio.holdings.find((x: { asset: string }) => x.asset === asset);

  beforeAll(async () => {
    h = await startHarness();
    userId = await h.createUser('investor@example.test', 'synthetic password 6');
    investor = await h.signIn('investor@example.test', 'synthetic password 6');
  }, 180000);
  afterEach(() => void vi.unstubAllGlobals());
  afterAll(() => h?.stop());

  it('has no portfolio without investments', async () => {
    expect(await report('2026-01')).toEqual({ portfolio: null, ratesAvailable: true, assets: [], sources: [] });
  });

  it('values recorded operations with own trade prices and NBP rates', async () => {
    await account('XTB', BROKER);
    await account('OKX_EU', EXCHANGE);
    const { portfolio, assets, sources, ratesAvailable } = await report('2026-01');
    expect({ assets, sources, ratesAvailable }).toEqual({
      assets: ['ABC', 'BTC', 'ETF:DEMO', 'USDT'],
      sources: [],
      ratesAvailable: true,
    });
    // 1000 PLN of the ETF and 800 EUR of USDT. NBP is 4.25 on every weekday of the fake.
    expect(portfolio).toMatchObject({
      currency: 'PLN',
      from: '2026-01-05',
      until: '2026-01-31',
      value: '4400',
      invested: '4400',
      missingRates: [],
      unpriced: [],
    });
    expect(portfolio.holdings.map((x: { asset: string; value: string }) => [x.asset, x.value])).toEqual([
      ['USDT', '1700'],
      ['BTC', '1360'],
      ['ETF:DEMO', '1000'],
      ['ABC', '340'],
    ]);
    expect((await report('2026-02')).portfolio).toMatchObject({ value: '5800', invested: '5600' });
    expect((await report('2026-01', 'EUR')).portfolio.value).toBe('1035.294117647058823529');
    expect((await report('2025-12')).portfolio).toBeNull();
    await send('post', 'finance/portfolio', { month: '2026-01', currency: 'CHF' }).expect(400);
  });

  it('stores entered prices for one owner only', async () => {
    const price = { asset: 'ETF:DEMO', date: '2026-01-31', price: '110', currency: 'PLN' };
    for (const bad of [
      { price: '0' },
      { price: 110 },
      { price: '1,5' },
      { currency: 'POINTS' },
      { currency: 'ETF:DEMO' },
      { asset: 'EUR' },
      { asset: 'USDT', currency: 'USDT' },
      { date: '2999-01-01' },
    ])
      await send('put', 'finance/prices', { ...price, ...bad }).expect(400);
    await send('put', 'finance/prices', price).expect(200);
    await send('put', 'finance/prices', { ...price, price: '999' }, h.agent).expect(200);
    expect(await holding('ETF:DEMO')).toMatchObject({ price: '110', origin: 'MANUAL', value: '1100', result: '100' });
    const all = (await report('2026-01')).portfolio.returns.at(-1);
    expect(all).toMatchObject({ period: 'ALL', added: '4400', gain: '100', endValue: '4500' });
    await send('delete', 'finance/prices/ETF:DEMO/2026-01-31', {}, h.agent).expect(204);
    expect(await holding('ETF:DEMO')).toMatchObject({ price: '110' });
  });

  it('imports price files without replacing an entered price', async () => {
    const file = base64('Date,Close\n2026-01-30,105\n2026-01-31,1\n2026-02-28,130\n2026-03-01,');
    const target = { asset: 'ETF:DEMO', currency: 'PLN' };
    await send('post', 'finance/prices/import', { content: file }).expect(400);
    const imported = (await send('post', 'finance/prices/import', { content: file, target }).expect(200)).body;
    expect(imported).toEqual({ stored: 2, manual: 1, skipped: 1 });
    expect(await holding('ETF:DEMO')).toMatchObject({ price: '110', origin: 'MANUAL' });
    expect(await holding('ETF:DEMO', '2026-02')).toMatchObject({ price: '130', origin: 'FILE', value: '2600' });
    const again = base64('date,asset,price,currency\n2026-02-28,ETF:DEMO,120,PLN');
    await send('post', 'finance/prices/import', { content: again }).expect(200);
    expect(await holding('ETF:DEMO', '2026-02')).toMatchObject({ price: '120' });
    const broken = (
      await send('post', 'finance/prices/import', { content: base64('date,price\n5,1'), target }).expect(400)
    ).body;
    expect(broken.code).toBe('INVALID_ROW_2');
  });

  it('downloads missing daily closes only on request, falls back to another pair and continues after a failure', async () => {
    expect(h.market.calls).toEqual([]);
    h.market.down = true;
    const failed = (await send('post', 'finance/prices/update').expect(200)).body;
    expect(failed).toEqual({ stored: 0, missing: [], pending: ['ABC', 'BTC', 'USDT'] });
    h.market.down = false;
    await send('put', 'finance/prices', { asset: 'BTC', date: '2026-01-31', price: '500', currency: 'PLN' }).expect(
      200,
    );
    const { stored, missing, pending } = (await send('post', 'finance/prices/update').expect(200)).body;
    expect({ missing, pending }).toEqual({ missing: ['ABC'], pending: [] });
    // Every completed day since the purchase, except the day with an entered price.
    const today = Date.parse(new Date().toISOString().slice(0, 10));
    const days = (from: string) => (today - Date.parse(from)) / 86400000;
    expect(stored).toBe(days('2026-01-10') - 1 + days('2026-01-07'));
    expect(new Set(h.market.calls)).toEqual(
      new Set(['ABC-EUR', 'ABC-USDC', 'ABC-USDT', 'BTC-EUR', 'BTC-USDC', 'BTC-USDT', 'USDT-EUR']),
    );
    const at = (asset: string, day: string) =>
      h.prisma.assetPrice.findUnique({ where: { userId_asset_date: { userId, asset, date: new Date(day) } } });
    expect(await at('BTC', '2026-01-19')).toMatchObject({ currency: 'USDT', origin: 'MARKET' });
    expect(await at('BTC', '2026-01-20')).toMatchObject({ currency: 'EUR', origin: 'MARKET' });
    expect(await at('BTC', '2026-01-31')).toMatchObject({ currency: 'PLN', origin: 'MANUAL' });
    expect(await holding('BTC')).toMatchObject({ value: '2000' });
    // 4 BTC × 110 EUR × 4.25
    expect(await holding('BTC', '2026-02')).toMatchObject({ value: '1870', origin: 'MARKET', stale: false });
    expect((await send('post', 'finance/prices/update').expect(200)).body.stored).toBe(0);
    expect((await report('2026-02')).sources).toContainEqual(
      expect.objectContaining({
        asset: 'BTC',
        origin: 'MARKET',
        currency: 'USDT',
        count: 10,
        from: '2026-01-10',
        to: '2026-01-19',
      }),
    );
    expect(await h.prisma.assetPrice.count({ where: { userId: { not: userId } } })).toBe(0);
  });

  it('flags a stored price far from the own trade and removes it', async () => {
    await send('put', 'finance/prices', {
      asset: 'ETF:DEMO',
      date: '2026-02-02',
      price: '12000',
      currency: 'PLN',
    }).expect(200);
    expect((await report('2026-02')).portfolio.conflicts).toMatchObject([
      { asset: 'ETF:DEMO', date: '2026-02-02', price: '12000', traded: '120', tradedCurrency: 'PLN' },
    ]);
    await send('delete', 'finance/prices/ETF:DEMO/2026-02-02', {}, h.agent).expect(404);
    await send('delete', 'finance/prices/ETF%3ADEMO/2026-02-02').expect(204);
    expect((await report('2026-02')).portfolio.conflicts).toEqual([]);
    await send('delete', 'finance/prices/EUR').expect(400);
    await send('delete', 'finance/prices/BTC').expect(204);
    await send('delete', 'finance/prices/BTC').expect(404);
    expect(await holding('BTC')).toMatchObject({ origin: 'TRADE' });
  });

  it('keeps the value of positions read from the broker', async () => {
    const id = await account('TRADING_212', BROKER.replaceAll('DEMO', 'SYNA').replaceAll(',ETF,', ',STOCK,'));
    const credentials = { apiKey: 'synthetic-key', apiSecret: 'synthetic-secret' };
    await send('put', `accounts/${id}/credentials`, credentials).expect(200);
    const position = (ticker: string, quantity: string, currentValue: string) =>
      `{"instrument":{"ticker":"${ticker}"},"quantity":${quantity},"walletImpact":{"currency":"EUR","currentValue":${currentValue},"totalCost":1,"unrealizedProfitLoss":1}}`;
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return new Response(`[${position('SYNAd_EQ', '20', '610.1')},${position('OTHER_US_EQ', '3', '9')}]`);
    });
    expect((await send('post', `accounts/${id}/positions`).expect(200)).body).toHaveLength(2);
    expect(urls).toEqual(['https://live.trading212.com/api/v0/equity/positions']);
    const stored = await h.prisma.assetPrice.findMany({ where: { userId, origin: 'BROKER' } });
    expect(stored.map((p) => [p.asset, p.price.toFixed(), p.currency])).toEqual([['STOCK:SYNA', '30.505', 'EUR']]);
  });

  it('asks NBP only for unknown days and keeps working without it', async () => {
    const nbp = fakeNbpFetch();
    const rates = (fetch: typeof nbp.fetch) => new RatesRepository(h.prisma, fetch, () => '2020-03-02');
    const known = await rates(nbp.fetch).lastKnown(['GBP'], '2020-01-15', '2020-12-31');
    expect(known.available).toBe(true);
    // Saturday uses Friday. Today and later days use the last complete day.
    expect(known.on('GBP', '2020-02-29')).toEqual({ date: '2020-02-28', mid: '4.2500' });
    expect(known.on('GBP', '2020-12-31')?.date).toBe('2020-02-28');
    expect(known.on('GBP', '2019-12-31')).toBeUndefined();
    expect(known.on('USD', '2020-02-29')).toBeUndefined();
    expect(nbp.calls).toEqual(['/api/exchangerates/rates/a/gbp/2020-01-01/2020-03-01/']);
    await rates(nbp.fetch).lastKnown(['GBP'], '2020-01-15', '2020-12-31');
    expect(nbp.calls).toHaveLength(1);

    let attempts = 0;
    const down = async () => {
      attempts++;
      throw new Error('offline');
    };
    const offline = await rates(down).lastKnown(['GBP', 'CHF', 'SEK'], '2019-12-30', '2020-03-02');
    expect(offline.available).toBe(false);
    expect(attempts).toBe(2);
    expect(offline.on('GBP', '2020-02-03')?.mid).toBe('4.2500');
  });

  it('erases prices with the owner', async () => {
    await send('delete', 'finance/me', { password: 'synthetic password 6', confirm: 'DELETE' }).expect(204);
    expect(await h.prisma.assetPrice.count({ where: { userId } })).toBe(0);
  });
});
