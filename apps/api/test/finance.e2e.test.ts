import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { MIGRATIONS_DIR } from '@finoryt/database';
import pg from 'pg';
import { describe, it, expect } from 'vitest';
import { OKX_FIXTURE } from '../../../packages/integrations/test/fixtures/synthetic/okx-eu.js';
import { dockerAvailable, startHarness } from './harness.js';
import { RatesRepository } from '../src/tax/rates.repository.js';
import { normalize } from '../src/finance/statement.js';
import { table } from '../src/finance/table.js';
import { storeEntries } from '../src/finance/import.js';
import { TEST_ORIGIN } from './helpers.js';

describe.skipIf(!dockerAvailable)('finance upgrade and isolation', { timeout: 180000 }, () => {
  it('upgrades a populated previous schema without rewriting the event or snapshot', async () => {
    const container = await new PostgreSqlContainer('postgres:17-alpine').start();
    const db = new pg.Client({ connectionString: container.getConnectionUri() });
    try {
      await db.connect();
      const dirs = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
      const run = (dir: string) => db.query(readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8'));
      const boundary = dirs.indexOf('20261224000000_personal_finance');
      expect(boundary).toBeGreaterThan(0);
      for (const dir of dirs.slice(0, boundary)) await run(dir);
      await db.query(`
        INSERT INTO "User" (name,email) VALUES ('Test','demo@example.test');
        INSERT INTO "ExchangeAccount" (id,"userId",source,label) SELECT gen_random_uuid(),id,'OKX_EU','Test' FROM "User";
        INSERT INTO "LedgerEvent" (id,"userId","accountId",type,"occurredAt","localDate","rawKeys")
          SELECT 'old',"userId",id,'TRADE',now(),CURRENT_DATE,ARRAY['existing'] FROM "ExchangeAccount";
        INSERT INTO "ReportSnapshot" (id,"userId","taxYear","engineVersion","inputHash",input,result,status)
          SELECT gen_random_uuid(),id,2025,'1','saved','{}','{}','PRELIMINARY' FROM "User";
      `);
      for (const dir of dirs.slice(boundary)) await run(dir);
      expect((await db.query('SELECT id,"financeKind","rawKeys" FROM "LedgerEvent"')).rows).toEqual([
        { id: 'old', financeKind: null, rawKeys: ['existing'] },
      ]);
      expect((await db.query('SELECT "inputHash" FROM "ReportSnapshot"')).rows).toEqual([{ inputHash: 'saved' }]);
    } finally {
      await db.end();
      await container.stop();
    }
  });
  it('imports native tables, matches transfers, restricts decisions and protects confirmed pairs', async () => {
    const h = await startHarness();
    try {
      const prefix = '/api/v1/finance';
      // Reproduce a statement-1 booking with no source id and a truncated date.
      const legacyId = (
        await h.agent
          .post('/api/v1/accounts')
          .set('Origin', TEST_ORIGIN)
          .send({ source: 'REVOLUT', label: 'Old' })
          .expect(201)
      ).body.id;
      const bytes = readFileSync(new URL('../../../tests/fixtures/synthetic/exports/revolut.csv', import.meta.url));
      const rows = await table(bytes, 'csv', 'REVOLUT');
      const previous = normalize({ source: 'REVOLUT', id: legacyId }, rows.slice(0, 1));
      const batch = {
        format: 'csv' as const,
        sha256: 'synthetic',
        sheet: 'csv',
        profile: 'template',
        skippedRows: [],
        options: {},
      };
      const first = await storeEntries(h.prisma, h.userId, legacyId, previous, batch);
      if (!('token' in first)) throw new Error('Missing preview');
      await storeEntries(h.prisma, h.userId, legacyId, previous, batch, first.token);
      const replay = await h.agent
        .post(prefix + '/statements/' + legacyId)
        .set('Origin', TEST_ORIGIN)
        .send({ content: bytes.toString('base64'), format: 'csv' })
        .expect(200);
      expect(replay.body).toMatchObject({ duplicates: 1, eventsInserted: 0 });
      await h.prisma.ledgerEvent.updateMany({
        where: { userId: h.userId, accountId: legacyId },
        data: { status: 'SUPERSEDED' },
      });
      const upload = async (source: string, file: string) => {
        const { id } = (
          await h.agent.post('/api/v1/accounts').set('Origin', TEST_ORIGIN).send({ source, label: file }).expect(201)
        ).body;
        const content = readFileSync(
          new URL('../../../tests/fixtures/synthetic/exports/' + file, import.meta.url),
        ).toString('base64');
        const submit = (confirm?: string) =>
          h.agent
            .post(prefix + '/statements/' + id)
            .set('Origin', TEST_ORIGIN)
            .send({ content, format: file.split('.')[1], confirm });
        const preview = (await submit().expect(200)).body;
        expect(preview.profile).toBe(source);
        if (source === 'REVOLUT') {
          expect(preview.skippedRows).toEqual([3]);
          await h.agent
            .post(prefix + '/statements/' + id)
            .set('Origin', TEST_ORIGIN)
            .send({ content, format: 'csv', confirm: preview.token, offset: '+01:00' })
            .expect(409);
        }
        await submit(preview.token).expect(200);
        expect((await submit().expect(200)).body).toMatchObject({ duplicates: preview.rows, eventsInserted: 0 });
      };
      for (const [source, file] of [
        ['REVOLUT', 'revolut.csv'],
        ['ZEN', 'zen.csv'],
        ['MBANK', 'mbank.csv'],
        ['XTB', 'xtb.xlsx'],
        ['TRADING_212', 'trading212.csv'],
        ['BYBIT_EU', 'bybit.csv'],
        ['OKX_EU', 'okx.csv'],
        ['MEXC', 'mexc.csv'],
        ['MEXC', 'mexc-withdraw.csv'],
        ['MEXC', 'mexc-deposit.csv'],
      ] as const)
        await upload(source, file);
      const month = '2026-03';
      const report = async () =>
        (
          await h.agent
            .post(prefix + '/report')
            .set('Origin', TEST_ORIGIN)
            .send({ month })
            .expect(200)
        ).body.activity as { id: string; account: string; transfer?: { status: string } }[];
      const activity = await report();
      const find = (file: string) => activity.find((a) => a.account === file)!;
      expect(find('mbank.csv').transfer).toMatchObject({ status: 'AUTO', candidates: [{ date: '2026-04-01' }] });
      expect(find('mexc-deposit.csv').transfer?.status).toBe('AUTO');
      expect(find('revolut.csv').transfer?.status).toBe('AUTO');
      const outId = find('revolut.csv').id,
        inId = find('zen.csv').id;
      const password = 'synthetic second password 1';
      await h.createUser('second@example.test', password);
      const other = await h.signIn('second@example.test', password);
      const decide = (accepted: boolean, agent = h.agent, target = inId) =>
        agent
          .put(prefix + '/transfers')
          .set('Origin', TEST_ORIGIN)
          .send({ outId, inId: target, accepted });
      await decide(true, other).expect(404);
      await decide(true, h.agent, find('mbank.csv').id).expect(400);
      await decide(false).expect(200);
      expect((await report()).find((r) => r.id === outId)?.transfer?.status).toBe('UNMATCHED');
      await decide(true).expect(200);
      expect((await report()).find((r) => r.id === inId)?.transfer?.status).toBe('CONFIRMED');
      const csv = await h.agent.get(prefix + '/report/' + month + '/csv').expect(200);
      expect(csv.text).toContain('PLN,250,BANK_TRANSFER,CONFIRMED,' + inId);
      expect(csv.text).toContain('PLN,250,BANK_TRANSFER,CONFIRMED,' + outId);
      expect(csv.text).toContain('original_kind,transfer_status,counterpart_id');
      const otherReport = await other
        .post(prefix + '/report')
        .set('Origin', TEST_ORIGIN)
        .send({ month })
        .expect(200);
      expect(otherReport.body.activity).toEqual([]);
      await upload('ZEN', 'zen.csv');
      const duplicate = (await report()).find((e) => e.account === 'zen.csv' && e.id !== inId)!;
      await decide(true, h.agent, duplicate.id).expect(409);
      expect(await h.prisma.auditLog.count({ where: { userId: h.userId, entity: 'transferDecision' } })).toBe(2);
      await decide(false).expect(200);
      expect((await report()).find((e) => e.id === duplicate.id)?.transfer?.status).toBe('AUTO');
      await h.agent
        .delete(prefix + '/me')
        .set('Origin', TEST_ORIGIN)
        .send({ password: 'synthetic harness password 1', confirm: 'DELETE' })
        .expect(204);
      expect(await h.prisma.transferDecision.count({ where: { userId: h.userId } })).toBe(0);
    } finally {
      await h.stop();
    }
  });
  it('previews, deduplicates, isolates, audits and erases only the confirmed owner', async () => {
    const h = await startHarness();
    try {
      const prefix = '/api/v1/finance';
      const otherPassword = 'synthetic other password 2';
      const otherId = await h.createUser('test2@example.test', otherPassword);
      const other = await h.signIn('test2@example.test', otherPassword);
      const send = (path: string, data: object, agent = h.agent) =>
        agent
          .post(prefix + path)
          .set('Origin', TEST_ORIGIN)
          .send(data);
      const file = (name: string) => ({
        format: name.split('.')[1],
        content: readFileSync(new URL('../../../tests/fixtures/synthetic/' + name, import.meta.url)).toString('base64'),
      });
      const { id } = (
        await h.agent
          .post('/api/v1/accounts')
          .set('Origin', TEST_ORIGIN)
          .send({ source: 'MBANK', label: 'Synthetic' })
          .expect(201)
      ).body;
      const path = '/statements/' + id;
      const csv = file('wallet.csv');
      const xlsx = file('wallet.xlsx');
      const prior = await h.agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201);
      await send(path, csv, other).expect(404);
      const { token } = (await send(path, csv).expect(200)).body;
      expect(await h.prisma.rawRecord.count({ where: { accountId: id } })).toBe(0);
      await send(path, { ...xlsx, confirm: token }).expect(409);
      expect((await send(path, { ...csv, confirm: token }).expect(200)).body.eventsInserted).toBe(9);
      await send(path, { ...csv, confirm: token }).expect(409);
      const repeat = await send(path, xlsx).expect(200);
      expect((await send(path, { ...xlsx, confirm: repeat.body.token }).expect(200)).body).toMatchObject({
        eventsInserted: 0,
        duplicates: 9,
      });
      const changed = Buffer.from(csv.content, 'base64').toString().replace('6000.01', '3000');
      await send(path, { ...csv, content: Buffer.from(changed).toString('base64') }).expect(409);
      const again = await h.agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201);
      expect(again.body.inputHash).toBe(prior.body.inputHash);
      // A legacy cache row has the numeric value only. A missing day must block reuse.
      await h.prisma.fxRate.create({
        data: { currency: 'CHF', mid: '4.75', tableNo: 'synthetic', effectiveDate: new Date('2025-03-03') },
      });
      const offline = new RatesRepository(h.prisma, async () => new Response('unavailable', { status: 400 }));
      expect((await offline.forYear(2025, ['CHF'])).resolve('CHF', '2025-03-05')).toBeUndefined();
      await h.prisma.fxCoverage.createMany({
        data: ['2025-03-03', '2025-03-04'].map((d) => ({ currency: 'CHF', day: new Date(d) })),
      });
      expect((await offline.forYear(2025, ['CHF'])).resolve('CHF', '2025-03-05')).toMatchObject({
        mid: '4.75',
        table: 'synthetic',
      });
      const fill = OKX_FIXTURE['spot-fills'][0]!;
      const overlap = Buffer.from([Object.keys(fill).join(','), Object.values(fill).join(',')].join('\n')).toString(
        'base64',
      );
      expect(
        (await send('/statements/' + h.accountId, { format: 'csv', content: overlap }).expect(200)).body.duplicates,
      ).toBe(1);
      const month = '2026-03';
      for (const [source, fixture] of [
        ['BYBIT_EU', 'bybit.csv'],
        ['MEXC', 'mexc.csv'],
        ['XTB', 'broker.csv'],
        ['OKX_EU', 'okx.csv'],
      ] as const) {
        const account = await h.agent
          .post('/api/v1/accounts')
          .set('Origin', TEST_ORIGIN)
          .send({ source, label: source })
          .expect(201);
        const upload = '/statements/' + account.body.id;
        const sample = file(fixture);
        const preview = await send(upload, sample).expect(200);
        await send(upload, { ...sample, confirm: preview.body.token }).expect(200);
        const repeated = await send(upload, sample).expect(200);
        expect(repeated.body.eventsInserted).toBe(0);
        const taxRows = await h.prisma.classification.count({
          where: { event: { userId: h.userId, accountId: account.body.id } },
        });
        expect(taxRows).toBe(source === 'XTB' ? 0 : 1);
      }
      const report = await send('/report', { month }).expect(200);
      const event = report.body.activity.find((a: { accountId: string }) => a.accountId === id);
      expect((await send('/origin', { id: event.id }).expect(200)).body[0]).toMatchObject({
        fileRow: 10,
        syncRun: { origin: 'FILE' },
      });
      await send('/origin', { id: event.id }, other).expect(404);
      expect((await send('/report', { month, question: 'expenses' }, other)).body.rows).toEqual([]);
      const download = await h.agent.get(prefix + '/report/' + month + '/csv').expect(200);
      expect(download.text).toContain('expenses,2026-03,,,,,,,PLN,2011');
      expect(download.headers).toMatchObject({
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="monthly.csv"',
        'cache-control': 'private, no-store',
      });
      const script = encodeURIComponent('<script>alert(1)</script>');
      const refused = await h.agent.get(prefix + '/report/' + script + '/csv').expect(400);
      expect(refused.text).not.toContain('<script>');
      expect((await other.get(prefix + '/report/' + month + '/csv').expect(200)).text).not.toContain('2011');
      const label = (agent: typeof other) =>
        agent
          .put(prefix + '/category')
          .set('Origin', TEST_ORIGIN)
          .send({ id: event.id, category: 'other' });
      await label(other).expect(404);
      await label(h.agent).expect(200);
      expect(await h.prisma.auditLog.count({ where: { userId: h.userId, action: 'category.confirmed' } })).toBe(1);
      for (const amount of ['0', '0.00', 'abc', '1,5', '-4'])
        await send('/plans', { kind: 'RESERVE', label: 'Goal', currency: 'PLN', amount }).expect(400);
      const plan = (
        await send('/plans', { kind: 'RESERVE', label: 'Goal', currency: 'PLN', amount: '400' }).expect(201)
      ).body;
      await other
        .delete(prefix + '/plans/' + plan.id)
        .set('Origin', TEST_ORIGIN)
        .expect(404);
      const erase = (password: string) =>
        h.agent
          .delete(prefix + '/me')
          .set('Origin', TEST_ORIGIN)
          .send({ password, confirm: 'DELETE' });
      await erase('incorrect').expect(403);
      await erase('synthetic harness password 1').expect(204);
      expect(await h.prisma.user.count({ where: { id: otherId } })).toBe(1);
      expect(await h.prisma.rawRecord.count({ where: { userId: h.userId } })).toBe(0);
      expect(await h.prisma.financePlan.count({ where: { userId: h.userId } })).toBe(0);
      await send('/report', { month }).expect(401);
    } finally {
      await h.stop();
    }
  });
});
