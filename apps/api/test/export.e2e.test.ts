/** CSV export of a snapshot on a real PostgreSQL: detail reconciles with the summary; ownership enforced. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Dec } from '@finoryt/shared';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

const parse = (csv: string): string[][] =>
  csv
    .replace(/^\uFEFF/, '')
    .trim()
    .split('\r\n')
    .map((line) => line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replaceAll('""', '"')).slice(0, -1));

describe.skipIf(!dockerAvailable)('CSV export', { timeout: 180_000 }, () => {
  let h: Harness;
  let snapshotId: string;
  beforeAll(async () => {
    h = await startHarness();
    snapshotId = (await h.agent.post('/api/v1/tax-years/2026/calculate').set('Origin', TEST_ORIGIN).expect(201)).body.id;
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });

  it('summary and detail are downloadable, and detail totals equal the summary', async () => {
    const summary = await h.agent.get(`/api/v1/snapshots/${snapshotId}/export?kind=summary`).expect(200);
    expect(summary.headers['content-type']).toContain('text/csv');
    expect(summary.headers['content-disposition']).toMatch(/attachment; filename="finoryt-pit38-2026-summary-/);
    const sRows = parse(summary.text);
    const field = (k: string) => sRows.find((r) => r[0] === 'field' && r[1] === k)![4];
    expect(field('revenue')).toBe('2167.50');
    expect(sRows.some((r) => r[0] === 'meta' && r[1] === 'notice' && r[4]!.includes('PRELIMINARY'))).toBe(true);

    const detail = parse((await h.agent.get(`/api/v1/snapshots/${snapshotId}/export?kind=detail`).expect(200)).text);
    const [header, ...rows] = detail;
    const col = (name: string) => header!.indexOf(name);
    const sum = (f: string) => rows.filter((r) => r[col('field')] === f && r[col('included')] === 'yes').reduce((acc, r) => acc.plus(r[col('pln')]!), new Dec(0)).toFixed(2);
    expect(sum('revenue')).toBe(field('revenue'));
    expect(sum('costsYear')).toBe(field('costsYear'));
    expect(rows.some((r) => r[col('nbp_mid')] === '4.2500' && r[col('nbp_table')]!.endsWith('/A/NBP/SYN'))).toBe(true);
    expect(rows.some((r) => r[col('blockers')]!.includes('NEEDS_REVIEW'))).toBe(true);
  });

  it('validates kind and enforces ownership', async () => {
    await h.agent.get(`/api/v1/snapshots/${snapshotId}/export?kind=xlsx`).expect(400);
    await h.createUser('export-other@example.test', 'synthetic other password 5');
    const other = await h.signIn('export-other@example.test', 'synthetic other password 5');
    await other.get(`/api/v1/snapshots/${snapshotId}/export?kind=detail`).expect(404);
  });
});
