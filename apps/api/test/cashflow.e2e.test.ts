import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

type Check = { id: string; date: string; status: string; origin: string; amount: string; difference: string | null };
const header = '#Waluta;PLN;\n#Data operacji;#Data księgowania;#Opis operacji;#Tytuł;#Kwota;#Saldo po operacji;\n';
const JANUARY =
  '2026-01-05;2026-01-05;WPŁYW;Synthetic salary;1000,00;1 500,00;\n2026-01-31;2026-01-31;ZAKUP;Synthetic shop;-200,50;1 299,50;';
// The bank lists this month from the newest row and booked the payment of 30 January in February.
const FEBRUARY =
  '2026-02-27;2026-02-27;ZAKUP;Synthetic rent;-700,00;549,50;\n2026-01-30;2026-02-02;ZAKUP;Synthetic ticket;-50,00;1 249,50;';
const MARCH =
  '2026-03-02;2026-03-02;ZAKUP;Synthetic food;-49,50;500,00;\n2026-03-20;2026-03-20;WPŁYW;Synthetic salary;1000,00;1 500,00;';

describe.skipIf(!dockerAvailable)('saved scenarios and stated balances', { timeout: 180000 }, () => {
  let h: Harness;
  let other: Harness['agent'];
  let bank: string;
  const send = (method: 'post' | 'put' | 'delete', path: string, data: object = {}, agent = h.agent) =>
    agent[method]('/api/v1/' + path)
      .set('Origin', TEST_ORIGIN)
      .send(data);
  const report = async (month: string) => (await send('post', 'finance/report', { month }).expect(200)).body;
  const upload = async (rows: string) => {
    const path = 'finance/statements/' + bank;
    const body = { format: 'csv', content: Buffer.from(header + rows).toString('base64') };
    const preview = (await send('post', path, body).expect(200)).body;
    const saved = (await send('post', path, { ...body, confirm: preview.token }).expect(200)).body;
    return { preview, saved };
  };
  const checks = async (month = '2026-03') =>
    ((await report(month)).balances as Check[]).map((b) => [b.date, b.status, b.amount, b.difference]).reverse();

  beforeAll(async () => {
    h = await startHarness();
    await h.createUser('neighbour@example.test', 'synthetic password 5');
    other = await h.signIn('neighbour@example.test', 'synthetic password 5');
    bank = (await send('post', 'accounts', { source: 'MBANK', label: 'Synthetic bank' }).expect(201)).body.id;
  }, 180000);
  afterAll(() => h?.stop());

  it('stores proven statement balances, finds a missing month and closes the gap after the import', async () => {
    const january = await upload(JANUARY);
    expect(january.preview.balances).toEqual([
      {
        asset: 'PLN',
        status: 'CONSISTENT',
        row: null,
        from: '2026-01-05',
        to: '2026-01-31',
        opening: '500',
        closing: '1299.5',
      },
    ]);
    const run = await h.prisma.syncRun.findUniqueOrThrow({ where: { id: january.saved.runId } });
    expect(JSON.stringify(run.stats)).not.toMatch(/1299|1500/);
    expect(await checks('2026-01')).toEqual([
      ['2026-01-05', 'OPENING', '1500', null],
      ['2026-01-31', 'MATCHED', '1299.5', '0'],
    ]);

    await upload(MARCH);
    expect(await checks()).toEqual([
      ['2026-01-05', 'OPENING', '1500', null],
      ['2026-01-31', 'MATCHED', '1299.5', '0'],
      ['2026-03-02', 'DIFFERENCE', '500', '-750'],
      ['2026-03-20', 'MATCHED', '1500', '0'],
    ]);

    // The payment booked later counts on the day it was made, so the balance of 31 January is recalculated.
    await upload(FEBRUARY);
    expect(await checks()).toEqual([
      ['2026-01-05', 'OPENING', '1500', null],
      ['2026-01-31', 'MATCHED', '1249.5', '0'],
      ['2026-02-27', 'MATCHED', '549.5', '0'],
      ['2026-03-02', 'MATCHED', '500', '0'],
      ['2026-03-20', 'MATCHED', '1500', '0'],
    ]);
    // The older file imported again proves only the days before that payment and keeps the corrected balance.
    await upload(JANUARY);
    expect((await checks('2026-01')).slice(1)).toEqual([
      ['2026-01-29', 'MATCHED', '1500', '0'],
      ['2026-01-31', 'MATCHED', '1249.5', '0'],
    ]);

    const wallet = (await report('2026-02')).wallets.find((w: { accountId: string }) => w.accountId === bank);
    expect(wallet).toMatchObject({ amount: '49.5', balance: '549.5', checkedOn: '2026-02-27' });
  });

  it('warns about a broken running balance without blocking the import', async () => {
    const { preview, saved } = await upload(
      '2026-03-25;2026-03-25;ZAKUP;Synthetic A;-10,00;1 490,00;\n2026-03-26;2026-03-26;ZAKUP;Synthetic B;-10,00;1 400,00;',
    );
    expect(preview.balances).toMatchObject([{ asset: 'PLN', status: 'BROKEN', row: 4, opening: null, closing: null }]);
    expect(saved.eventsInserted).toBe(2);
    expect(
      await h.prisma.balanceCheckpoint.count({ where: { accountId: bank, date: { gte: new Date('2026-03-25') } } }),
    ).toBe(0);
  });

  it('keeps manual balances, checks their owner and rejects future days', async () => {
    const manual = { accountId: bank, asset: 'PLN', date: '2026-02-27', amount: '-1' };
    await send('put', 'finance/balances', manual, other).expect(404);
    for (const bad of [
      { date: '2999-01-01' },
      { date: '2026-02-30' },
      { amount: '1e3' },
      { amount: 5 },
      { asset: 'pln' },
    ])
      await send('put', 'finance/balances', { ...manual, ...bad }).expect(400);
    const { id } = (await send('put', 'finance/balances', manual).expect(200)).body;
    await upload(FEBRUARY);
    const difference = ((await report('2026-02')).balances as Check[]).find((b) => b.id === id);
    expect(difference).toMatchObject({ origin: 'MANUAL', amount: '-1', status: 'DIFFERENCE', difference: '-550.5' });
    expect((await send('post', 'finance/report', { month: '2026-02' }, other).expect(200)).body.balances).toEqual([]);
    await send('delete', 'finance/balances/' + id, {}, other).expect(404);
    await send('delete', 'finance/balances/' + id).expect(204);
    await send('delete', 'finance/balances/' + id).expect(404);
    expect(await h.prisma.auditLog.count({ where: { userId: h.userId, entity: 'balanceCheckpoint' } })).toBe(2);
  });

  it('saves scenarios per owner and recalculates them from the stated balance', async () => {
    const scenario = {
      name: ' Without a bonus ',
      currency: 'PLN',
      monthlyIncome: '100',
      monthlyExpenses: '400.25',
      once: '-100',
      months: 2,
    };
    const { id } = (await send('post', 'finance/scenarios', scenario).expect(201)).body;
    await send('post', 'finance/scenarios', { ...scenario, name: 'Without a bonus' }).expect(409);
    await send('post', 'finance/scenarios', { ...scenario, name: 'Without a bonus' }, other).expect(201);
    for (const bad of [{ name: ' ' }, { months: 61 }, { monthlyIncome: '-1' }, { currency: 'BTC' }, { once: '1e2' }])
      await send('post', 'finance/scenarios', { ...scenario, ...bad }).expect(400);
    const saved = async () => (await report('2026-02')).scenarios;
    expect(await saved()).toEqual([
      {
        ...scenario,
        id,
        name: 'Without a bonus',
        opening: '549.5',
        forecast: [
          { month: '2026-03', currency: 'PLN', closing: '149.25', subscriptions: '0' },
          { month: '2026-04', currency: 'PLN', closing: '-151', subscriptions: '0' },
        ],
        shortfall: '2026-04',
      },
    ]);
    const second = (await send('post', 'finance/scenarios', { ...scenario, name: 'Other' }).expect(201)).body.id;
    await send('put', 'finance/scenarios/' + id, { ...scenario, name: 'Other' }).expect(409);
    await send('put', 'finance/scenarios/' + id, scenario, other).expect(404);
    await send('put', 'finance/scenarios/' + id, { ...scenario, monthlyExpenses: '0' }).expect(200);
    expect((await saved())[0]).toMatchObject({ shortfall: null, monthlyExpenses: '0' });
    await send('delete', 'finance/scenarios/' + second, {}, other).expect(404);
    await send('delete', 'finance/scenarios/' + second).expect(204);
    for (let i = 1; i < 20; i++) await send('post', 'finance/scenarios', { ...scenario, name: 'S' + i }).expect(201);
    await send('post', 'finance/scenarios', { ...scenario, name: 'One too many' }).expect(409);
    expect(
      (await h.prisma.auditLog.findMany({ where: { userId: h.userId, entityId: id }, orderBy: { at: 'asc' } })).map(
        (a) => a.action,
      ),
    ).toEqual(['scenario.created', 'scenario.updated']);
  });

  it('removes an account with imported operations and erases the owner', async () => {
    await send('delete', 'accounts/' + bank, {}, other).expect(404);
    await send('delete', 'accounts/' + bank).expect(204);
    expect(await h.prisma.balanceCheckpoint.count({ where: { userId: h.userId } })).toBe(0);
    expect(await h.prisma.ledgerEvent.count({ where: { accountId: bank } })).toBe(0);
    await send('delete', 'finance/me', { password: 'synthetic harness password 1', confirm: 'DELETE' }).expect(204);
    expect(await h.prisma.financeScenario.count()).toBe(1);
  });
});
