import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { dockerAvailable, startHarness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

describe.skipIf(!dockerAvailable)('reconciliation decisions', { timeout: 180000 }, () => {
  it('binds duplicate choices to the owner, preserves evidence and invalidates only new tax inputs', async () => {
    const h = await startHarness();
    try {
      const post = (path: string, data: object) =>
        h.agent
          .post('/api/v1/' + path)
          .set('Origin', TEST_ORIGIN)
          .send(data);
      const csv = readFileSync(new URL('../../../tests/fixtures/synthetic/okx.csv', import.meta.url), 'utf8');
      const upload = async (data: string) => {
        const path = 'finance/statements/' + h.accountId;
        const body = { format: 'csv', content: Buffer.from(data).toString('base64') };
        const preview = (await post(path, body).expect(200)).body;
        await post(path, { ...body, confirm: preview.token }).expect(200);
        return preview;
      };
      const calculate = async () => (await post('tax-years/2026/calculate', {}).expect(201)).body;
      await upload(csv);
      const once = await calculate();
      const overlap = csv.replace('demo-okx-1', 'demo-okx-2');
      await upload(overlap);
      const twice = await calculate();
      expect(twice.inputHash).not.toBe(once.inputHash);
      const report = async () => (await post('finance/report', { month: '2026-03' }).expect(200)).body;
      const g = (await report()).reconciliations.find((g: { ids: string[] }) =>
        g.ids.some((id) => id.includes('demo-okx-1')),
      );
      const keepId = g.ids.find((id: string) => id.includes('demo-okx-1'));
      const decide = (data: object, agent = h.agent) =>
        agent
          .put('/api/v1/finance/reconciliations')
          .set('Origin', TEST_ORIGIN)
          .send({ key: g.key, ...data });
      await h.createUser('reviewer@example.test', 'synthetic password 4');
      const other = await h.signIn('reviewer@example.test', 'synthetic password 4');
      await decide({ accepted: true, keepId }, other).expect(404);
      await decide({ accepted: true, keepId: 'not-a-member' }).expect(400);
      await decide({ accepted: true, keepId }).expect(200);
      expect((await h.agent.get('/api/v1/snapshots/' + twice.id).expect(200)).body.stale).toBe(true);
      expect((await h.agent.get('/api/v1/snapshots/' + twice.id + '/verify').expect(200)).body.reproducible).toBe(true);
      expect((await calculate()).inputHash).toBe(once.inputHash);
      expect((await report()).activity.filter((a: { excluded: boolean }) => a.excluded)).toHaveLength(1);
      expect((await upload(overlap)).eventsInserted).toBe(0);
      expect(
        await h.prisma.ledgerEvent.count({ where: { userId: h.userId, id: { in: g.ids }, status: 'ACTIVE' } }),
      ).toBe(2);
      await decide({ accepted: false }).expect(200);
      expect((await calculate()).inputHash).toBe(twice.inputHash);
      expect(await h.prisma.auditLog.count({ where: { userId: h.userId, action: 'duplicate.changed' } })).toBe(2);
    } finally {
      await h.stop();
    }
  });

  it('reserves confirmed fragments across reimports and releases them on rejection', async () => {
    const h = await startHarness();
    try {
      const post = (path: string, data: object) =>
        h.agent
          .post('/api/v1/finance/' + path)
          .set('Origin', TEST_ORIGIN)
          .send(data);
      for (const [source, name] of [
        ['MBANK', 'reconcile-bank'],
        ['TRADING_212', 'reconcile-broker'],
        ['XTB', 'exports/xtb-actions'],
      ] as const) {
        const { id } = (
          await h.agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source, label: name }).expect(201)
        ).body;
        const body = {
          format: 'csv',
          content: readFileSync(
            new URL('../../../tests/fixtures/synthetic/' + name + '.csv', import.meta.url),
          ).toString('base64'),
        };
        const path = 'statements/' + id;
        const { token } = (await post(path, body).expect(200)).body;
        await post(path, { ...body, confirm: token }).expect(200);
        expect((await post(path, body).expect(200)).body.eventsInserted).toBe(0);
      }
      const report = async () => (await post('report', { month: '2026-04' }).expect(200)).body;
      const groups = (await report()).reconciliations;
      const split = groups.find((g: { kind: string }) => g.kind === 'SPLIT');
      const decide = (key: string, accepted: boolean) =>
        h.agent.put('/api/v1/finance/reconciliations').set('Origin', TEST_ORIGIN).send({ key, accepted });
      await decide(split.key, true).expect(200);
      expect((await report()).reconciliations.find((g: { key: string }) => g.key === split.key).status).toBe(
        'CONFIRMED',
      );
      expect((await report()).expenses[0].amount).toBe('95');
      await decide(split.key, false).expect(200);
      expect((await report()).expenses[0].amount).toBe('595');
      const fx = groups.find((g: { kind: string; rate: string }) => g.kind === 'FX' && g.rate === '3.85');
      await decide(fx.key, true).expect(200);
      const download = await h.agent.get('/api/v1/finance/report/2026-04/csv').expect(200);
      expect(download.text).toContain('FX,' + fx.key + ',3.85');
      expect(await h.prisma.reconciliation.count({ where: { userId: h.userId } })).toBe(2);
    } finally {
      await h.stop();
    }
  });
});
