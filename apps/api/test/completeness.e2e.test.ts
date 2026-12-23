/** Completeness of a tax year (#35) on a real PostgreSQL. Skipped without Docker locally; mandatory in CI. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompletenessService, type CompletenessView, type SourceCompleteness } from '../src/tax/completeness.js';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

const TODAY = '2026-12-22';

describe.skipIf(!dockerAvailable)('tax-year completeness', { timeout: 180_000 }, () => {
  let h: Harness;
  let service: CompletenessService;

  const get = (year = 2026): Promise<CompletenessView> => service.get(h.userId, year);
  const source = async (accountId: string, year = 2026): Promise<SourceCompleteness> => (await get(year)).sources.find((s) => s.accountId === accountId)!;
  const addAccount = async (kind: string): Promise<string> => (await h.agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source: kind, label: kind }).expect(201)).body.id;
  const addRun = (accountId: string, data: { status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED'; from?: string; to?: string; startedAt: string; errorCode?: string; stats?: object }) =>
    h.prisma.syncRun.create({
      data: {
        userId: h.userId,
        accountId,
        origin: 'API',
        adapterVersion: 'synthetic',
        status: data.status,
        startedAt: new Date(data.startedAt),
        finishedAt: new Date(data.startedAt),
        periodFrom: data.from ? new Date(data.from) : null,
        periodTo: data.to ? new Date(data.to) : null,
        errorCode: data.errorCode ?? null,
        stats: data.stats ?? {},
      },
    });

  beforeAll(async () => {
    h = await startHarness();
    service = new CompletenessService(h.prisma, () => TODAY);
    // The harness has synced OKX once; pin that run to a fixed day.
    await h.prisma.syncRun.updateMany({ where: { accountId: h.accountId }, data: { startedAt: new Date('2026-12-22T09:00:00Z'), periodTo: new Date('2026-12-22T09:00:00Z') } });
  }, 180_000);
  afterAll(() => h?.stop());

  it('OKX: fills older than three months are missing, but not before the account was funded', async () => {
    const stats = (await h.prisma.syncRun.findFirstOrThrow({ where: { accountId: h.accountId } })).stats as { datasets: Record<string, { from: string }> };
    const funded = stats.datasets['funding-bills']!.from.slice(0, 10);
    expect(funded > '2026-01-01').toBe(true);

    const okx = await source(h.accountId);
    expect(okx.covered).toEqual([{ from: '2026-09-25', to: '2026-12-21' }]);
    expect(okx.problems).toEqual([
      { code: 'TRADES_NOT_COVERED', ranges: [{ from: funded, to: '2026-09-24' }] },
      { code: 'RECORDS_NOT_MAPPED', count: 1 }, // the fixture contains one malformed fill on purpose
    ]);
    expect((await source(h.accountId, 2025)).problems.map((p) => p.code)).toEqual(['RECORDS_NOT_MAPPED']);
  });

  it('an account that was never synced or whose sync failed is reported', async () => {
    const mexc = await addAccount('MEXC');
    expect(await source(mexc)).toMatchObject({ lastSyncAt: null, covered: [], problems: [{ code: 'NEVER_SYNCED' }] });

    await addRun(mexc, { status: 'FAILED', startedAt: '2026-10-01T09:00:00Z', errorCode: 'EXCHANGE_ERROR' });
    expect((await source(mexc)).problems).toEqual([{ code: 'LAST_SYNC_FAILED', errorCode: 'EXCHANGE_ERROR' }]);

    await addRun(mexc, { status: 'PARTIAL', startedAt: '2026-10-02T09:00:00Z' }); // a dataset failed: no periodTo
    expect((await source(mexc)).problems).toEqual([{ code: 'LAST_SYNC_INCOMPLETE' }]);

    // Two complete syncs more than 30 days apart lose the trades in between.
    await addRun(mexc, { status: 'SUCCEEDED', startedAt: '2026-10-03T09:00:00Z', from: '2024-10-01T00:00:00Z', to: '2026-10-03T09:00:00Z' });
    await addRun(mexc, { status: 'SUCCEEDED', startedAt: '2026-12-20T09:00:00Z', from: '2026-09-22T09:00:00Z', to: '2026-12-20T09:00:00Z' });
    expect(await source(mexc)).toMatchObject({
      lastSyncAt: '2026-12-20T09:00:00.000Z',
      covered: [{ from: '2026-09-04', to: '2026-10-02' }, { from: '2026-11-21', to: '2026-12-19' }],
      problems: [{ code: 'TRADES_NOT_COVERED', ranges: [{ from: '2026-01-01', to: '2026-09-03' }, { from: '2026-10-03', to: '2026-11-20' }] }],
    });
  });

  it('Bybit EU: the first sync covers the whole history', async () => {
    const bybit = await addAccount('BYBIT_EU');
    // The app stores the start time of the sync as periodFrom of the first Bybit run.
    await addRun(bybit, { status: 'SUCCEEDED', startedAt: '2026-12-22T08:00:00Z', from: '2026-12-22T08:00:00Z', to: '2026-12-22T08:10:00Z' });
    expect(await source(bybit)).toMatchObject({ covered: [{ from: '2026-01-01', to: '2026-12-21' }], problems: [] });
  });

  it('counts operations to review and assets without a qualification', async () => {
    const view = await get();
    const review = (await h.agent.get('/api/v1/review?year=2026&pageSize=1').expect(200)).body as { total: number; byRule: Record<string, number> };
    expect(view.operationsToReview).toBe(review.total);
    expect(view.unknownAssets).toEqual([]);

    await h.agent
      .post('/api/v1/events/manual')
      .set('Origin', TEST_ORIGIN)
      .send({ type: 'TRADE', occurredAt: '2026-05-05T10:00:00Z', reason: 'Synthetic trade', legs: [{ role: 'OUT', asset: 'EUR', quantity: '100' }, { role: 'IN', asset: 'USDT', quantity: '110' }] })
      .expect(201);
    expect(await get()).toMatchObject({ operationsToReview: review.total + 1, unknownAssets: [{ asset: 'USDT', operations: 1 }] });
    expect(await get(2025)).toMatchObject({ operationsToReview: 0, unknownAssets: [] });
  });

  it('is served to the owner only', async () => {
    const own = (await h.agent.get('/api/v1/tax-years/2026/completeness').expect(200)).body as CompletenessView;
    expect(own.sources).toHaveLength(3);
    expect(own.sourcesComplete).toBe(false);

    await h.createUser('other-completeness@example.test', 'synthetic other password 1');
    const other = await h.signIn('other-completeness@example.test', 'synthetic other password 1');
    expect((await other.get('/api/v1/tax-years/2026/completeness').expect(200)).body).toEqual({ taxYear: 2026, sourcesComplete: true, sources: [], operationsToReview: 0, unknownAssets: [] });
    await h.agent.get('/api/v1/tax-years/1999/completeness').expect(422);
  });
});
