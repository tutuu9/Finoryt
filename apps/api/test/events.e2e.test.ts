/** Operations list, review queue and manual reclassification on a real PostgreSQL (#22). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

describe.skipIf(!dockerAvailable)('operations and review', { timeout: 180_000 }, () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });

  const enc = encodeURIComponent;
  const p2pId = () => `${h.accountId}:ext:funding-bills:f-4`;

  it('lists operations with pagination, sorting and filters', async () => {
    const total = await h.prisma.ledgerEvent.count({ where: { userId: h.userId } });
    const page1 = (await h.agent.get('/api/v1/events?year=2026&pageSize=5&sort=occurredAt').expect(200)).body;
    expect(page1).toMatchObject({ total, page: 1, pageSize: 5 });
    expect(page1.items).toHaveLength(5);
    const dates = page1.items.map((e: { occurredAt: string }) => e.occurredAt);
    expect([...dates].sort()).toEqual(dates);
    const page2 = (await h.agent.get('/api/v1/events?year=2026&pageSize=5&page=2&sort=occurredAt').expect(200)).body;
    expect(page2.items[0].id).not.toBe(page1.items[0].id);

    const trades = (await h.agent.get('/api/v1/events?type=TRADE').expect(200)).body;
    expect(trades.items.every((e: { type: string }) => e.type === 'TRADE')).toBe(true);
    const eth = (await h.agent.get('/api/v1/events?asset=eth').expect(200)).body;
    expect(eth.items.every((e: { legs: { asset: string }[] }) => e.legs.some((l) => l.asset === 'ETH'))).toBe(true);
    expect((await h.agent.get('/api/v1/events?year=2025').expect(200)).body.total).toBe(0);
    await h.agent.get('/api/v1/events?pageSize=1000').expect(400);
    await h.agent.get('/api/v1/events?type=NOPE').expect(400);
  });

  it('review queue lists only operations needing a decision, grouped by rule', async () => {
    const queue = (await h.agent.get('/api/v1/review').expect(200)).body;
    expect(queue.total).toBe(10);
    expect(queue.items.every((e: { classification: { reviewStatus: string } }) => e.classification.reviewStatus === 'NEEDS_REVIEW')).toBe(true);
    expect(Object.values(queue.byRule as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(10);
  });

  it('detail shows legs, raw records and classification history', async () => {
    const d = (await h.agent.get(`/api/v1/events/${enc(p2pId())}`).expect(200)).body;
    expect(d).toMatchObject({ type: 'UNKNOWN', channel: 'P2P', legs: [{ role: 'IN', asset: 'USDT', quantity: '100' }] });
    expect(d.rawRecords).toEqual([expect.objectContaining({ dataset: 'funding-bills', externalId: 'f-4' })]);
    expect(d.classificationHistory).toHaveLength(1);
    expect(d.classificationHistory[0]).toMatchObject({ reviewStatus: 'NEEDS_REVIEW', supersededAt: null });
  });

  it('manual reclassification needs a reason, keeps history, writes the audit log and feeds the calculation', async () => {
    const before = (await h.agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201)).body;

    await h.agent.post(`/api/v1/events/${enc(p2pId())}/classification`).set('Origin', TEST_ORIGIN).send({ kind: 'VC_BUY', reason: '' }).expect(400);
    await h.agent.post(`/api/v1/events/${enc(p2pId())}/classification`).set('Origin', TEST_ORIGIN).send({ kind: 'VC_BUY', reason: 'P2P purchase, bank transfer 400 PLN', lines: [{ taxKind: 'VC_ACQUISITION_COST', amount: '1e3', currency: 'PLN' }] }).expect(400);
    const invalid = await h.agent.post(`/api/v1/events/${enc(p2pId())}/classification`).set('Origin', TEST_ORIGIN).send({ kind: 'VC_TO_VC', reason: 'wrong', lines: [{ taxKind: 'VC_ACQUISITION_COST', amount: '1.00', currency: 'PLN' }] }).expect(422);
    expect(JSON.parse(invalid.text)).toMatchObject({ code: 'INVALID_CLASSIFICATION' });

    const done = (await h.agent
      .post(`/api/v1/events/${enc(p2pId())}/classification`)
      .set('Origin', TEST_ORIGIN)
      .send({ kind: 'VC_BUY', reason: 'P2P purchase, bank transfer 400 PLN (synthetic)', lines: [{ taxKind: 'VC_ACQUISITION_COST', amount: '400.00', currency: 'PLN' }] })
      .expect(200)).body;
    expect(done.classification).toMatchObject({ kind: 'VC_BUY', reviewStatus: 'MANUAL' });
    expect(done.classificationHistory.map((c: { reviewStatus: string; supersededAt: string | null }) => [c.reviewStatus, c.supersededAt === null])).toEqual([['NEEDS_REVIEW', false], ['MANUAL', true]]);
    expect((await h.agent.get('/api/v1/review').expect(200)).body.total).toBe(9);

    const audit = await h.prisma.auditLog.findFirstOrThrow({ where: { userId: h.userId, action: 'classification.manual', entityId: p2pId() } });
    expect(audit.before).toMatchObject({ reviewStatus: 'NEEDS_REVIEW' });
    expect(audit.after).toMatchObject({ kind: 'VC_BUY', reviewStatus: 'MANUAL' });

    expect((await h.agent.get('/api/v1/tax-years/2026/summary').expect(200)).body.stale).toBe(true);
    const after = (await h.agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201)).body;
    const cost = (s: { result: { fields: { costsYear: string } } }) => Number(s.result.fields.costsYear);
    expect((cost(after) - cost(before)).toFixed(2)).toBe('400.00');

    const detail = (await h.agent.get(`/api/v1/events/${enc(p2pId())}`).expect(200)).body;
    expect(detail.lastCalculation.entries).toEqual([expect.objectContaining({ id: `${p2pId()}:manual-0`, pln: '400.00', included: true })]);
  });

  it('reset returns to the rule classification with a new history entry', async () => {
    const res = (await h.agent.post(`/api/v1/events/${enc(p2pId())}/classification/reset`).set('Origin', TEST_ORIGIN).send({ reason: 'mistake' }).expect(200)).body;
    expect(res.classification.reviewStatus).toBe('NEEDS_REVIEW');
    expect(res.classificationHistory).toHaveLength(3);
    expect(await h.prisma.classification.count({ where: { eventId: p2pId(), supersededAt: null } })).toBe(1);
  });

  it('concurrent decisions never leave two current classifications', async () => {
    const send = () =>
      h.agent.post(`/api/v1/events/${enc(p2pId())}/classification`).set('Origin', TEST_ORIGIN).send({ kind: 'OWN_TRANSFER', reason: 'received from own wallet (synthetic)' });
    const results = await Promise.all([send(), send(), send()]);
    expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true);
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(await h.prisma.classification.count({ where: { eventId: p2pId(), supersededAt: null } })).toBe(1);
  });

  it('ownership is enforced on every endpoint', async () => {
    await h.createUser('events-other@example.test', 'synthetic other password 9');
    const other = await h.signIn('events-other@example.test', 'synthetic other password 9');
    expect((await other.get('/api/v1/events').expect(200)).body.total).toBe(0);
    expect((await other.get('/api/v1/review').expect(200)).body.total).toBe(0);
    await other.get(`/api/v1/events/${enc(p2pId())}`).expect(404);
    await other.post(`/api/v1/events/${enc(p2pId())}/classification`).set('Origin', TEST_ORIGIN).send({ kind: 'OWN_TRANSFER', reason: 'intrusion attempt' }).expect(404);
    await other.post(`/api/v1/events/${enc(p2pId())}/classification/reset`).set('Origin', TEST_ORIGIN).send({ reason: 'intrusion attempt' }).expect(404);
    expect(await h.prisma.auditLog.count({ where: { entityId: p2pId(), action: { startsWith: 'classification' }, userId: { not: h.userId } } })).toBe(0);
  });
});
