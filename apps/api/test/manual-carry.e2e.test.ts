/** Manual operations (#33) and carry-forward selection (#34) on a real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

describe.skipIf(!dockerAvailable)('manual operations and carry-forward', { timeout: 180_000 }, () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness();
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });

  const enc = encodeURIComponent;
  const post = (path: string, body: unknown) => h.agent.post(path).set('Origin', TEST_ORIGIN).send(body as object);

  it('validates manual operations and requires a justification', async () => {
    await post('/api/v1/events/manual', { type: 'ADJUSTMENT', occurredAt: '2026-03-01T10:00:00Z', reason: '', lines: [{ taxKind: 'VC_ACQUISITION_COST', amount: '10', currency: 'PLN' }] }).expect(400);
    await post('/api/v1/events/manual', { type: 'ADJUSTMENT', occurredAt: '2026-03-01T10:00:00Z', reason: 'missing lines' }).expect(400);
    await post('/api/v1/events/manual', { type: 'TRADE', occurredAt: '2026-03-01T10:00:00Z', reason: 'one leg only', legs: [{ role: 'IN', asset: 'BTC', quantity: '1' }] }).expect(400);
    await post('/api/v1/events/manual', { type: 'CRYPTO_PAYMENT', occurredAt: '2026-03-01T10:00:00Z', reason: 'no value', legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.01' }] }).expect(400);
    await post('/api/v1/events/manual', { type: 'TRADE', occurredAt: '2026-03-01T10:00:00Z', reason: 'bad qty', legs: [{ role: 'IN', asset: 'BTC', quantity: '1e3' }, { role: 'OUT', asset: 'PLN', quantity: '5' }] }).expect(400);
  });

  it('creates, classifies, audits and calculates a manual adjustment; reset keeps its lines; delete is audited', async () => {
    const before = (await post('/api/v1/tax-years/2026/calculate', {}).expect(201)).body;
    const created = (await post('/api/v1/events/manual', {
      type: 'ADJUSTMENT',
      occurredAt: '2026-03-01T10:00:00Z',
      reason: 'Purchase at a closed exchange, bank statement (synthetic)',
      lines: [{ taxKind: 'VC_ACQUISITION_COST', amount: '250.00', currency: 'PLN' }],
    }).expect(201)).body;
    expect(created).toMatchObject({ type: 'ADJUSTMENT', channel: 'MANUAL', source: 'MANUAL', status: 'ACTIVE', classification: { kind: 'MANUAL_ADJUSTMENT', reviewStatus: 'MANUAL' } });
    expect(created.rawRecords).toEqual([expect.objectContaining({ dataset: 'manual' })]);
    const audit = await h.prisma.auditLog.findFirstOrThrow({ where: { userId: h.userId, action: 'event.manual.created', entityId: created.id } });
    expect(audit.after).toMatchObject({ input: { reason: 'Purchase at a closed exchange, bank statement (synthetic)' } });

    const after = (await post('/api/v1/tax-years/2026/calculate', {}).expect(201)).body;
    expect((Number(after.result.fields.costsYear) - Number(before.result.fields.costsYear)).toFixed(2)).toBe('250.00');

    const reset = (await post(`/api/v1/events/${enc(created.id)}/classification/reset`, { reason: 'check reset' }).expect(200)).body;
    expect(reset.classification).toMatchObject({ kind: 'MANUAL_ADJUSTMENT' });

    await h.agent.delete(`/api/v1/events/${enc(created.id)}`).set('Origin', TEST_ORIGIN).send({ reason: 'entered twice' }).expect(204);
    expect((await h.agent.get(`/api/v1/events/${enc(created.id)}`).expect(200)).body.status).toBe('DELETED');
    expect((await h.agent.get('/api/v1/tax-years/2026/summary').expect(200)).body.stale).toBe(true);
    const imported = (await h.agent.get('/api/v1/events?pageSize=1').expect(200)).body.items[0];
    await h.agent.delete(`/api/v1/events/${enc(imported.id)}`).set('Origin', TEST_ORIGIN).send({ reason: 'not allowed' }).expect(409);
  });

  it('creates a manual crypto payment and trade classified by the ledger rules', async () => {
    const payment = (await post('/api/v1/events/manual', {
      type: 'CRYPTO_PAYMENT',
      occurredAt: '2026-04-02T12:00:00Z',
      reason: 'Paid for a service with BTC, invoice (synthetic)',
      legs: [{ role: 'OUT', asset: 'btc', quantity: '0.001' }],
      counterValue: { amount: '300.00', currency: 'PLN' },
    }).expect(201)).body;
    expect(payment.legs).toEqual([{ role: 'OUT', asset: 'BTC', quantity: '0.001' }]);
    expect(payment.classification).toMatchObject({ kind: 'VC_PAYMENT', reviewStatus: 'AUTO' });

    const trade = (await post('/api/v1/events/manual', {
      type: 'TRADE',
      occurredAt: '2026-04-03T12:00:00Z',
      reason: 'OTC sale, confirmation (synthetic)',
      legs: [{ role: 'OUT', asset: 'BTC', quantity: '0.002' }, { role: 'IN', asset: 'PLN', quantity: '700' }],
    }).expect(201)).body;
    expect(trade.classification.kind).toBe('VC_SELL');
  });

  it('does not let another user see or use manual operations or foreign accounts', async () => {
    await h.createUser('other-manual@example.test', 'synthetic other password 1');
    const other = await h.signIn('other-manual@example.test', 'synthetic other password 1');
    await other.post('/api/v1/events/manual').set('Origin', TEST_ORIGIN).send({ type: 'ADJUSTMENT', accountId: h.accountId, occurredAt: '2026-03-01T10:00:00Z', reason: 'foreign account', lines: [{ taxKind: 'VC_ACQUISITION_COST', amount: '1', currency: 'PLN' }] }).expect(404);
    const mine = await h.prisma.ledgerEvent.findFirstOrThrow({ where: { userId: h.userId, channel: 'MANUAL' } });
    await other.get(`/api/v1/events/${enc(mine.id)}`).expect(404);
    expect((await other.get('/api/v1/tax-years/2026/carry-forward').expect(200)).body.candidates).toEqual([]);
  });

  it('records a filed-return carry-forward with evidence, selects one candidate and reports a discrepancy', async () => {
    const empty = (await h.agent.get('/api/v1/tax-years/2026/carry-forward').expect(200)).body;
    expect(empty).toMatchObject({ taxYear: 2026, fromYear: 2025, candidates: [], snapshotSuggestion: null, discrepancy: false });
    await post('/api/v1/tax-years/2026/carry-forward', { action: 'manual', amount: '-1', evidence: 'filed PIT-38' }).expect(400);
    await post('/api/v1/tax-years/2026/carry-forward', { action: 'manual', amount: '100.00', evidence: '' }).expect(400);
    await post('/api/v1/tax-years/2026/carry-forward', { action: 'snapshot' }).expect(422);

    const one = (await post('/api/v1/tax-years/2026/carry-forward', { action: 'manual', amount: '120.00', evidence: 'Filed PIT-38 for 2025 (synthetic)' }).expect(200)).body;
    expect(one.candidates).toEqual([expect.objectContaining({ origin: 'MANUAL_FILED_RETURN', amount: '120.00', selected: true })]);
    const calc = (await post('/api/v1/tax-years/2026/calculate', {}).expect(201)).body;
    expect(calc.result.fields.costsPrior).toBe('120.00');
    expect(calc.result.carryForwardUsed).toMatchObject({ id: one.candidates[0].id });

    const two = (await post('/api/v1/tax-years/2026/carry-forward', { action: 'manual', amount: '100.00', evidence: 'Corrected return (synthetic)', select: false }).expect(200)).body;
    expect(two.discrepancy).toBe(true);
    expect(two.candidates.filter((c: { selected: boolean }) => c.selected)).toHaveLength(1);

    const second = two.candidates.find((c: { amount: string }) => c.amount === '100.00').id;
    const switched = (await post('/api/v1/tax-years/2026/carry-forward', { action: 'select', id: second }).expect(200)).body;
    expect(switched.candidates.map((c: { selected: boolean }) => c.selected)).toEqual([false, true]);
    expect((await h.agent.get('/api/v1/tax-years/2026/summary').expect(200)).body.stale).toBe(true);
    const recalc = (await post('/api/v1/tax-years/2026/calculate', {}).expect(201)).body;
    expect(recalc.result.fields.costsPrior).toBe('100.00');
    expect(recalc.result.warnings.map((w: { code: string }) => w.code)).toContain('CARRY_FORWARD_DISCREPANCY');
    expect(await h.prisma.auditLog.count({ where: { userId: h.userId, action: 'carry-forward.changed' } })).toBe(3);
    await post('/api/v1/tax-years/2026/carry-forward', { action: 'select', id: '00000000-0000-4000-8000-000000000000' }).expect(404);
  });
});
