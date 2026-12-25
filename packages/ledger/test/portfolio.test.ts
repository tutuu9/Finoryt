import { describe, expect, it } from 'vitest';
import { Dec } from '@finoryt/shared';
import {
  moneyWeightedGrowth,
  portfolio,
  portfolioScope,
  type Activity,
  type BalanceCheckpoint,
  type Leg,
  type PortfolioInput,
  type PricePoint,
} from '../src/index.js';

let counter = 0;
/** "-1000 PLN" is an OUT leg, "10 BTC" an IN leg, "fee 1 PLN" a fee. */
const legs = (text: string): Leg[] =>
  text.split(', ').map((part) => {
    const [, fee, sign, quantity, asset] = /^(fee )?(-?)([\d.]+) (\S+)$/.exec(part)!;
    return { role: fee ? 'FEE' : sign ? 'OUT' : 'IN', asset: asset!, quantity: quantity! };
  });
const row = (date: string, kind: string, text: string, extra: Partial<Activity> = {}): Activity => ({
  id: 'e' + ++counter,
  accountId: 'a',
  account: 'Synthetic broker',
  source: 'XTB',
  date,
  occurredAt: date + 'T12:00:00.000Z',
  kind,
  category: null,
  description: '',
  legs: legs(text),
  ...extra,
});
const price = (asset: string, date: string, value: string, currency = 'PLN', origin = 'MANUAL'): PricePoint => ({
  asset,
  date,
  price: value,
  currency,
  origin,
});
const run = (history: Activity[], until: string, prices: PricePoint[] = [], extra: Partial<PortfolioInput> = {}) =>
  portfolio({
    history,
    prices,
    until,
    currency: 'PLN',
    rate: (code, date) => (code === 'EUR' ? { mid: '4', date } : code === 'USD' ? { mid: '3.5', date } : undefined),
    ...extra,
  })!;
const period = (report: ReturnType<typeof run>, name: string) => report.returns.find((r) => r.period === name)!;

describe('portfolio value and returns', () => {
  const history = [
    row('2026-01-10', 'BUY', '-1000 PLN, 10 ETF:DEMO, fee 10 PLN'),
    row('2026-02-10', 'BUY', '-1200 PLN, 10 ETF:DEMO'),
  ];
  const prices = [price('ETF:DEMO', '2026-01-31', '110'), price('ETF:DEMO', '2026-02-28', '90')];

  it('separates money added from the result and values positions with the last known price', () => {
    const report = run(history, '2026-02-28', prices);
    expect(report).toMatchObject({
      from: '2026-01-10',
      value: '1800',
      invested: '2210',
      missingRates: [],
      conflicts: [],
    });
    expect(report.holdings).toEqual([
      {
        asset: 'ETF:DEMO',
        quantity: '20',
        price: '90',
        currency: 'PLN',
        date: '2026-02-28',
        origin: 'MANUAL',
        stale: false,
        value: '1800',
        share: '100',
        cost: '2210',
        result: '-410',
        resultPercent: '-18.5520362',
      },
    ]);
    // (1000 / 1010) × (1100 / 1000) × (1200 / 1100) × (1800 / 2400)
    expect(period(report, 'ALL')).toMatchObject({
      from: '2026-01-09',
      startValue: '0',
      endValue: '1800',
      added: '2210',
      withdrawn: '0',
      gain: '-410',
      timeWeighted: { percent: '-10.89108911', yearly: null },
    });
    expect(period(report, 'MONTH')).toMatchObject({
      from: '2026-01-31',
      startValue: '1100',
      added: '1200',
      gain: '-500',
      timeWeighted: { percent: '-18.18181818' },
    });
    // The rate must turn 1010 on 9 January and 1200 on 9 February into 1800 on 28 February.
    const growth = new Dec(period(report, 'ALL').moneyWeighted.percent!).div(100).plus(1);
    const total = growth.times(1010).plus(growth.pow(new Dec(19).div(50)).times(1200));
    expect(total.toDecimalPlaces(4).toFixed()).toBe('1800');
  });

  it('lists weekly points for a short history and month ends for a long one', () => {
    const short = run(history, '2026-02-28', prices).points;
    expect(short.map((p) => p.date)).toEqual([
      '2026-01-10',
      '2026-01-17',
      '2026-01-24',
      '2026-01-31',
      '2026-02-07',
      '2026-02-14',
      '2026-02-21',
      '2026-02-28',
    ]);
    expect(short[0]).toEqual({
      date: '2026-01-10',
      value: '1000',
      invested: '1010',
      flow: '1010',
      returnPercent: '-0.99009901',
      stale: false,
    });
    expect(short.at(-1)).toMatchObject({ value: '1800', invested: '2210', flow: '0', returnPercent: '-25' });
    const long = run(history, '2026-08-15', prices).points;
    expect(long.map((p) => p.date).slice(0, 3)).toEqual(['2026-01-10', '2026-01-31', '2026-02-28']);
    expect(long.at(-1)).toMatchObject({ date: '2026-08-15', value: '1800', stale: true });
  });

  it('measures sales, dividends and broker costs, but not interest on free cash', () => {
    const rows = [
      row('2026-01-10', 'BUY', '-1000 PLN, 10 ETF:DEMO'),
      row('2026-01-20', 'INCOME', '50 PLN', { description: 'DEMO dividend' }),
      row('2026-01-20', 'EXPENSE', '-10 PLN', { description: 'Withholding tax' }),
      row('2026-01-20', 'INCOME', '99 PLN', { description: 'Free-funds Interest 2026-01' }),
      row('2026-01-21', 'INCOME', '500 PLN', { source: 'MBANK', accountId: 'bank' }),
      row('2026-01-25', 'SELL', '-4 ETF:DEMO, 480 PLN, fee 2 PLN'),
    ];
    const report = run(rows, '2026-01-31', [price('ETF:DEMO', '2026-01-25', '110')]);
    expect(report).toMatchObject({ value: '660', invested: '482' });
    // 20 January: (1000 + 50 − 10) / 1000. 25 January: 1100 / 1000, then (660 + 478) / 1100.
    const expected = new Dec('1.04').times(1138).div(1000).minus(1).times(100);
    expect(period(report, 'ALL')).toMatchObject({
      added: '1010',
      withdrawn: '528',
      gain: '178',
      timeWeighted: { percent: expected.toDecimalPlaces(8).toFixed() },
    });
    expect(report.holdings[0]).toMatchObject({ quantity: '6', cost: '600', result: '60' });
  });

  it('keeps deposits, withdrawals and transfers out of the result', () => {
    const okx = { source: 'OKX_EU', accountId: 'okx', account: 'OKX' };
    const wallet = { source: 'MEXC', accountId: 'mexc', account: 'MEXC' };
    const out = row('2026-01-31', 'TRANSFER_OUT', '-2 BTC, fee 0.01 BTC', okx),
      inc = row('2026-02-01', 'TRANSFER_IN', '2 BTC', wallet);
    const rows = [
      row('2026-01-10', 'TRANSFER_IN', '3 BTC', okx),
      out,
      inc,
      row('2026-02-20', 'TRANSFER_OUT', '-1 BTC', wallet),
    ];
    const prices = ['2026-01-10', '2026-01-31', '2026-02-20'].map((d) => price('BTC', d, '100', 'EUR'));
    const matched = run(rows, '2026-02-28', prices, {
      decisions: [{ outId: out.id, inId: inc.id, accepted: true }],
    });
    expect(matched.unmatched).toBe(2);
    // Nothing is missing on the day between both sides of the transfer.
    expect(
      run(rows, '2026-01-31', prices, { decisions: [{ outId: out.id, inId: inc.id, accepted: true }] }).value,
    ).toBe('1196');
    expect(matched).toMatchObject({ value: '796', invested: '800' });
    expect(period(matched, 'ALL').timeWeighted.percent).toBe('-0.33333333');
    const separate = run(rows, '2026-02-28', prices);
    expect(separate.unmatched).toBe(4);
    expect(separate).toMatchObject({ value: '796', invested: '800' });
    expect(period(separate, 'ALL').gain).toBe('-4');
  });

  it('resolves prices through a stablecoin and the NBP rate and never assumes a peg', () => {
    const okx = { source: 'OKX_EU' };
    const rows = [
      row('2026-01-05', 'TRADE', '-100 EUR, 110 USDT', okx),
      row('2026-01-06', 'TRADE', '-55 USDT, 0.5 SOL', okx),
      row('2026-01-07', 'TRADE', '-0.1 SOL, 0.002 NEW', okx),
    ];
    const report = run(rows, '2026-01-07');
    const holding = (asset: string) => report.holdings.find((h) => h.asset === asset);
    // 1 USDT = 100/110 EUR = 400/110 PLN; 1 SOL = 110 USDT = 400 PLN.
    expect(holding('SOL')).toMatchObject({
      price: '110',
      currency: 'USDT',
      origin: 'TRADE',
      quantity: '0.4',
      cost: '160',
    });
    expect(new Dec(holding('SOL')!.value).toDecimalPlaces(8).toFixed()).toBe('160');
    // NEW has no price: 0.1 SOL left the portfolio at its market value.
    expect(report.unpriced).toEqual([{ asset: 'NEW', quantity: '0.002' }]);
    expect(period(report, 'ALL')).toMatchObject({ added: '400', timeWeighted: { percent: '0' } });
    expect(run([row('2026-01-05', 'TRANSFER_IN', '5 USDT', okx)], '2026-01-07')).toMatchObject({
      value: '0',
      holdings: [],
    });
  });

  it('reports a missing rate instead of guessing it', () => {
    const rows = [row('2026-01-05', 'BUY', '-100 CHF, 1 ETF:DEMO')];
    expect(run(rows, '2026-01-31')).toMatchObject({
      value: '0',
      unpriced: [{ asset: 'ETF:DEMO', quantity: '1' }],
      missingRates: ['CHF'],
    });
    // The price is known in PLN, the cash side is not: the purchase counts at market value.
    expect(run(rows, '2026-01-31', [price('ETF:DEMO', '2026-01-05', '450')])).toMatchObject({
      value: '450',
      invested: '450',
      missingRates: ['CHF'],
    });
  });

  it('counts rewards as a result, also when their price is known only at the sale', () => {
    const okx = { source: 'OKX_EU' };
    const rows = [
      row('2026-01-05', 'TRADE', '-1000 PLN, 1 ETH', okx),
      row('2026-01-06', 'REWARD', '0.1 ETH', okx),
      row('2026-01-07', 'REWARD', '50 AIR', okx),
      row('2026-01-08', 'UNKNOWN', '40 AIR', okx),
      row('2026-01-20', 'TRADE', '-90 AIR, 180 PLN', okx),
    ];
    const report = run(rows, '2026-01-31');
    // 40 AIR of unknown origin count as added at 2 PLN, 50 AIR as earned.
    expect(report).toMatchObject({ value: '1100', invested: '900' });
    expect(period(report, 'ALL')).toMatchObject({ added: '1080', withdrawn: '180', gain: '200' });
  });

  it('treats a derivative result as earned and an unexplained credit as added', () => {
    const okx = { source: 'OKX_EU' };
    const buy = row('2026-01-05', 'TRADE', '-400 PLN, 100 USDT', okx);
    const pnl = row('2026-01-06', 'UNKNOWN', '25 USDT', { ...okx, channel: 'DERIVATIVE' });
    expect(period(run([buy, pnl], '2026-01-31'), 'ALL')).toMatchObject({
      gain: '100',
      timeWeighted: { percent: '25' },
    });
    expect(period(run([buy, { ...pnl, channel: null }], '2026-01-31'), 'ALL')).toMatchObject({
      gain: '0',
      added: '500',
    });
    const loss = row('2026-01-07', 'UNKNOWN', '-50 USDT', { ...okx, channel: 'DERIVATIVE' });
    expect(run([buy, loss], '2026-01-31').holdings[0]).toMatchObject({ value: '200', cost: '400', result: '-200' });
  });

  it('is not affected by splits, new tickers and mergers', () => {
    const rows = [
      row('2026-01-05', 'BUY', '-1000 PLN, 10 STOCK:OLD'),
      row('2026-01-10', 'SPLIT', '-10 STOCK:OLD, 20 STOCK:OLD'),
      row('2026-01-10', 'BUY', '-100 PLN, 2 STOCK:OLD'),
      row('2026-01-12', 'RENAME', '-22 STOCK:OLD, 22 STOCK:NEW'),
      row('2026-01-14', 'MERGER', '-22 STOCK:NEW, 11 STOCK:BIG'),
    ];
    const report = run(rows, '2026-01-31');
    expect(report.holdings).toMatchObject([
      { asset: 'STOCK:BIG', quantity: '11', value: '1100', cost: '1100', origin: 'ACTION' },
    ]);
    expect(report.points.map((p) => p.returnPercent)).toEqual(report.points.map(() => '0'));
    expect(period(report, 'ALL').timeWeighted.percent).toBe('0');
    expect(period(report, 'ALL').moneyWeighted.percent).toBe('0');
    // The new company is worth 100, the parent lost as much on the same day.
    const spinoff = run(
      [rows[0]!, row('2026-01-10', 'SPINOFF', '5 STOCK:KID', { relatedAsset: 'STOCK:OLD' })],
      '2026-01-31',
      [price('STOCK:OLD', '2026-01-10', '90'), price('STOCK:KID', '2026-01-10', '20')],
    );
    expect(spinoff).toMatchObject({ value: '1000', invested: '1000' });
    expect(period(spinoff, 'ALL').timeWeighted.percent).toBe('0');
  });

  it('completes the history from stated balances and lists what was missing', () => {
    const okx = { source: 'OKX_EU', account: 'OKX' };
    const rows = [
      row('2026-01-10', 'TRADE', '-2 BTC, 200 PLN', okx),
      row('2026-02-10', 'TRADE', '-100 PLN, 1 BTC', okx),
    ];
    const without = run(rows, '2026-02-28');
    expect(without.adjustments).toEqual([
      { date: '2026-01-10', accountId: 'a', account: 'OKX', asset: 'BTC', quantity: '2', reason: 'OVERSOLD' },
    ]);
    expect(without).toMatchObject({ value: '100', invested: '100' });
    expect(period(without, 'ALL')).toMatchObject({ adjusted: true, gain: '0' });
    expect(period(without, 'MONTH')).toMatchObject({ adjusted: false });

    const stated = (date: string, amount: string): BalanceCheckpoint => ({
      id: date,
      accountId: 'a',
      account: 'OKX',
      asset: 'BTC',
      date,
      amount,
      origin: 'MANUAL',
    });
    const complete = run(rows, '2026-02-28', [], {
      checkpoints: [stated('2026-02-15', '4'), stated('2026-02-20', '3.5')],
    });
    expect(complete.adjustments).toMatchObject([
      { date: '2026-02-20', quantity: '-0.5', reason: 'STATED' },
      { date: '2026-01-10', quantity: '5', reason: 'OPENING' },
    ]);
    expect(complete.holdings).toMatchObject([{ asset: 'BTC', quantity: '3.5', cost: '350' }]);
    expect(period(complete, 'ALL')).toMatchObject({ added: '600', withdrawn: '250', gain: '0' });
  });

  it('does not turn the last cents into a total loss', () => {
    const okx = { source: 'OKX_EU' };
    const rows = [
      row('2026-01-05', 'TRADE', '-1000 PLN, 100 USDT', okx),
      row('2026-01-10', 'TRADE', '-99.96 USDT, 1099.56 PLN', okx),
      row('2026-01-15', 'REWARD', '0.01 USDT, fee 0.05 USDT', okx),
      row('2026-01-20', 'TRADE', '-1100 PLN, 100 USDT', okx),
    ];
    const report = run(rows, '2026-01-31', [price('USDT', '2026-01-15', '11')]);
    expect(period(report, 'ALL')).toMatchObject({ gain: '99.56', timeWeighted: { percent: '10' } });
    // A fee charged by the broker after everything was sold.
    const sold = run(
      [
        row('2026-01-05', 'BUY', '-1000 PLN, 10 ETF:DEMO'),
        row('2026-01-10', 'SELL', '-10 ETF:DEMO, 1200 PLN'),
        row('2026-01-25', 'EXPENSE', '-5 PLN', { description: 'Commission' }),
      ],
      '2026-01-31',
    );
    expect(sold).toMatchObject({ value: '0', invested: '-195', holdings: [] });
    expect(period(sold, 'ALL')).toMatchObject({ gain: '195', timeWeighted: { percent: '20' } });
  });

  it('skips confirmed duplicates and flags prices far from own trades', () => {
    const okx = { source: 'OKX_EU' };
    const first = row('2026-01-05', 'TRADE', '-400 PLN, 1 SOL', okx),
      second = { ...first, id: 'copy' };
    const candidates = run([first, second], '2026-01-31', [price('SOL', '2026-01-05', '40', 'PLN', 'FILE')]);
    expect(candidates.holdings[0]?.quantity).toBe('2');
    expect(candidates.conflicts).toEqual([
      {
        asset: 'SOL',
        date: '2026-01-05',
        price: '40',
        currency: 'PLN',
        origin: 'FILE',
        traded: '400',
        tradedCurrency: 'PLN',
      },
    ]);
    expect(run([first], '2026-01-31', [price('SOL', '2026-01-05', '110', 'EUR')]).conflicts).toEqual([]);
  });

  it('reports in another currency', () => {
    const rows = [row('2026-01-05', 'BUY', '-400 PLN, 1 ETF:DEMO')];
    expect(run(rows, '2026-01-31', [price('ETF:DEMO', '2026-01-31', '120', 'USD')], { currency: 'EUR' })).toMatchObject(
      {
        currency: 'EUR',
        value: '105',
        invested: '100',
      },
    );
    expect(portfolioScope(rows, [price('ETF:DEMO', '2026-01-31', '120', 'USD')], 'EUR')).toEqual({
      from: '2026-01-05',
      currencies: ['EUR', 'USD'],
    });
    expect(portfolioScope([row('2026-01-05', 'EXPENSE', '-5 EUR', { source: 'ZEN' })], [], 'PLN')).toBeUndefined();
  });

  it('values a position known only from a stated balance', () => {
    const checkpoints: BalanceCheckpoint[] = [
      {
        id: 'c',
        accountId: 'b',
        account: 'Broker',
        asset: 'ETF:DEMO',
        date: '2026-01-05',
        amount: '3',
        origin: 'MANUAL',
      },
    ];
    const prices = [price('ETF:DEMO', '2026-01-08', '100', 'EUR'), price('ETF:DEMO', '2026-01-31', '110', 'EUR')];
    const report = run([], '2026-01-31', prices, { checkpoints });
    expect(report).toMatchObject({ from: '2026-01-05', value: '1320', invested: '1200' });
    expect(report.adjustments).toMatchObject([{ date: '2026-01-05', quantity: '3', reason: 'OPENING' }]);
    expect(period(report, 'ALL')).toMatchObject({ gain: '120', timeWeighted: { percent: '10' } });
    expect(portfolioScope([], prices, 'PLN', checkpoints)).toEqual({ from: '2026-01-05', currencies: ['EUR'] });
  });

  it('returns nothing before the first investment', () => {
    expect(portfolio({ history, prices, until: '2026-01-09', currency: 'PLN', rate: () => undefined })).toBeUndefined();
  });

  it('shows a yearly rate only for a year or more', () => {
    const rows = [row('2024-01-01', 'BUY', '-100 PLN, 1 ETF:DEMO')];
    const report = run(rows, '2025-12-30', [price('ETF:DEMO', '2025-12-30', '121')]);
    // 730 days from the start of 1 January 2024.
    expect(period(report, 'ALL')).toMatchObject({
      timeWeighted: { percent: '21', yearly: '10' },
      moneyWeighted: { percent: '21', yearly: '10' },
    });
    expect(period(report, 'TWELVE_MONTHS')).toMatchObject({
      from: '2024-12-30',
      timeWeighted: { percent: '21', yearly: '21' },
    });
    expect(period(report, 'YEAR_TO_DATE').timeWeighted.yearly).toBeNull();
  });

  it('depends only on prices, not on the size and timing of purchases, for one asset traded at closing prices', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 25; round++) {
      const rows: Activity[] = [];
      const closes: PricePoint[] = [];
      let units = 0;
      for (let d = 1; d <= 28; d++) {
        const date = '2026-02-' + String(d).padStart(2, '0');
        const close = 50 + random(100);
        closes.push(price('ETF:DEMO', date, String(close)));
        const quantity = 1 + random(9);
        const action = random(5);
        if (d === 1 || action < 2) {
          rows.push(row(date, 'BUY', `-${quantity * close} PLN, ${quantity} ETF:DEMO`));
          units += quantity;
        } else if (action === 2 && units > quantity) {
          rows.push(row(date, 'SELL', `-${quantity} ETF:DEMO, ${quantity * close} PLN`));
          units -= quantity;
        }
      }
      const report = run(rows, '2026-02-28', closes);
      const all = period(report, 'ALL');
      const growth = new Dec(closes.at(-1)!.price).div(closes[0]!.price).minus(1).times(100);
      expect(all.timeWeighted.percent).toBe(growth.toDecimalPlaces(8).toFixed());
      expect(report.value).toBe(String(units * Number.parseInt(closes.at(-1)!.price, 10)));
      expect(new Dec(all.gain).plus(all.added).minus(all.withdrawn).toFixed()).toBe(report.value);
      expect(all.moneyWeighted.percent).not.toBeNull();
    }
  });
});

describe('money-weighted return', () => {
  const flows = (...items: [number, string][]) => items.map(([day, amount]) => ({ day, amount: new Dec(amount) }));
  const growth = (list: ReturnType<typeof flows>, days: number, final: string) =>
    moneyWeightedGrowth(list, days, new Dec(final))?.toDecimalPlaces(10).toFixed() ?? null;

  it('solves simple cases exactly', () => {
    expect(growth(flows([0, '100']), 30, '110')).toBe('1.1');
    expect(growth(flows([0, '100']), 1, '100')).toBe('1');
    expect(growth(flows([0, '100'], [10, '50']), 20, '150')).toBe('1');
    // 100 g² + 100 g = 231 has the root g = 1.1 per half of the span.
    expect(growth(flows([0, '100'], [10, '100']), 20, '231')).toBe('1.21');
    expect(growth(flows([0, '100'], [10, '-120']), 10, '0')).toBe('1.2');
    expect(growth(flows([0, '100']), 3650, '1')).toBe('0.01');
  });

  it('has no value without a single answer', () => {
    expect(growth(flows(), 10, '5')).toBeNull();
    expect(growth(flows([0, '100']), 0, '100')).toBeNull();
    // Both +10% and +20% per step fit: 100 g² − 230 g + 132 = 0.
    expect(growth(flows([0, '100'], [1, '-230'], [2, '132']), 2, '0')).toBeNull();
    // Everything lost.
    expect(growth(flows([0, '100']), 10, '0')).toBeNull();
  });
});
