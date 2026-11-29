import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OkxEuClient, okxPrehash } from '../src/okx-eu/client.js';
import { assertReadOnly, NotReadOnlyKeyError, paginateById, paginateByTs, syncOkxEu } from '../src/okx-eu/sync.js';
import { SyncOutput } from '../src/core/output.js';
import { fakeFetch, noSleep, silent, type RecordedCall } from './helpers.js';

const credentials = { apiKey: 'test-key', apiSecret: 'test-secret', passphrase: 'test-pass' };

describe('okxPrehash', () => {
  it('includes the query string in requestPath and the body', () => {
    expect(okxPrehash('2020-12-08T09:08:57.715Z', { method: 'GET', path: '/api/v5/account/balance', queryString: 'ccy=BTC', bodyText: '' }))
      .toBe('2020-12-08T09:08:57.715ZGET/api/v5/account/balance?ccy=BTC');
  });
});

describe('OkxEuClient', () => {
  it('signs with Base64 HMAC-SHA256 and talks only to eea.okx.com', async () => {
    const { fetch, calls } = fakeFetch(() => ({ body: { code: '0', msg: '', data: [] } }));
    const client = new OkxEuClient({ credentials, fetch, sleep: noSleep, now: () => Date.parse('2026-01-05T10:00:00.000Z') });
    await client.get('/api/v5/trade/fills-history', { instType: 'SPOT' }, 0);
    const call = calls[0] as RecordedCall;
    expect(call.url.hostname).toBe('eea.okx.com');
    const ts = call.headers['OK-ACCESS-TIMESTAMP'] as string;
    const expected = createHmac('sha256', 'test-secret').update(`${ts}GET/api/v5/trade/fills-history?instType=SPOT`).digest('base64');
    expect(call.headers['OK-ACCESS-SIGN']).toBe(expected);
    expect(call.headers['OK-ACCESS-PASSPHRASE']).toBe('test-pass');
  });

  it('retries on rate-limit code 50011', async () => {
    let n = 0;
    const { fetch } = fakeFetch(() => ({ body: ++n === 1 ? { code: '50011', msg: 'Too Many Requests', data: [] } : { code: '0', msg: '', data: [{ a: 1 }] } }));
    const client = new OkxEuClient({ credentials, fetch, sleep: noSleep });
    await expect(client.get('/x', {}, 0)).resolves.toEqual([{ a: 1 }]);
  });
});

describe('assertReadOnly', () => {
  const clientWithPerm = (perm: string): OkxEuClient =>
    new OkxEuClient({ credentials, sleep: noSleep, fetch: fakeFetch(() => ({ body: { code: '0', msg: '', data: [{ perm }] } })).fetch });

  it('accepts read_only', async () => {
    await expect(assertReadOnly(clientWithPerm('read_only'))).resolves.toBeUndefined();
  });

  it.each(['read_only,trade', 'read_only,withdraw,trade', 'trade', ''])('rejects "%s"', async (perm) => {
    await expect(assertReadOnly(clientWithPerm(perm))).rejects.toBeInstanceOf(NotReadOnlyKeyError);
  });
});

const page = (from: number, count: number, ts: (i: number) => number): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, i) => ({ billId: String(from - i), ts: String(ts(from - i)) }));

describe('paginateById', () => {
  it('follows the last billId and stops on a short page', async () => {
    const afters: (string | undefined)[] = [];
    const rows: unknown[] = [];
    await paginateById(
      async (after) => {
        afters.push(after);
        return after === undefined ? page(300, 100, (i) => i * 1000) : page(200, 30, (i) => i * 1000);
      },
      'billId', 'ts', 0, (r) => rows.push(...r),
    );
    expect(afters).toEqual([undefined, '201']);
    expect(rows).toHaveLength(130);
  });

  it('stops and filters once records are older than fromMs', async () => {
    const rows: unknown[] = [];
    let calls = 0;
    await paginateById(async () => (calls++, page(300, 100, (i) => i * 1000)), 'billId', 'ts', 250_000, (r) => rows.push(...r));
    expect(calls).toBe(1);
    expect(rows).toHaveLength(51);
  });
});

describe('paginateByTs', () => {
  it('does not skip records sharing the boundary timestamp and de-duplicates', async () => {
    // 150 deposits; ids 1..150, newest first; ten of them share ts=5000 across the page boundary.
    const all = Array.from({ length: 150 }, (_, i) => {
      const id = 150 - i;
      return { depId: String(id), ts: String(id >= 46 && id <= 55 ? 5000 : id * 100) };
    }).sort((a, b) => Number(b.ts) - Number(a.ts));
    const rows: Record<string, unknown>[] = [];
    await paginateByTs(
      async (after) => all.filter((r) => after === undefined || Number(r.ts) < Number(after)).slice(0, 100),
      'depId', 'ts', 0, (r) => rows.push(...r),
    );
    expect(new Set(rows.map((r) => r.depId)).size).toBe(150);
    expect(rows).toHaveLength(150);
  });
});

describe('syncOkxEu', () => {
  it('aborts before downloading anything when the key can trade', async () => {
    const { fetch, calls } = fakeFetch((call) =>
      call.url.pathname === '/api/v5/public/time'
        ? { body: { code: '0', msg: '', data: [{ ts: String(Date.now()) }] } }
        : { body: { code: '0', msg: '', data: [{ perm: 'read_only,trade' }] } },
    );
    const client = new OkxEuClient({ credentials, fetch, sleep: noSleep });
    const output = new SyncOutput(mkdtempSync(join(tmpdir(), 'finoryt-')), 'okx-eu', 'test');
    await expect(syncOkxEu({ client, output, fromMs: 0, logger: silent })).rejects.toBeInstanceOf(NotReadOnlyKeyError);
    expect(calls.map((c) => c.url.pathname)).toEqual(['/api/v5/public/time', '/api/v5/account/config']);
  });

  it('writes every dataset and a structure summary without values', async () => {
    const { fetch } = fakeFetch((call) => {
      const path = call.url.pathname;
      if (path === '/api/v5/public/time') return { body: { code: '0', msg: '', data: [{ ts: String(Date.now()) }] } };
      if (path === '/api/v5/account/config') return { body: { code: '0', msg: '', data: [{ perm: 'read_only' }] } };
      if (path === '/api/v5/trade/fills-history')
        return { body: { code: '0', msg: '', data: [{ billId: '9', ts: '1767600000000', instId: 'BTC-EUR', side: 'buy', fillSz: '0.0123', fillPx: '81234.5', fee: '-0.81', feeCcy: 'EUR' }] } };
      return { body: { code: '0', msg: '', data: [] } };
    });
    const dir = mkdtempSync(join(tmpdir(), 'finoryt-'));
    const output = new SyncOutput(dir, 'okx-eu', 'test');
    await syncOkxEu({ client: new OkxEuClient({ credentials, fetch, sleep: noSleep }), output, fromMs: 0, logger: silent });
    const { structurePath } = output.finish();
    const structure = readFileSync(structurePath, 'utf8');
    expect(structure).toContain('"fillSz"');
    expect(structure).toContain('decimal-string');
    expect(structure).toContain('"BTC-EUR"'); // enum-like ticker is allowed
    expect(structure).not.toContain('0.0123');
    expect(structure).not.toContain('81234.5');
    expect(structure).not.toContain('1767600000000');
    const manifest = JSON.parse(readFileSync(join(dir, 'okx-eu', 'manifest.json'), 'utf8')) as { datasets: Record<string, { count: number }> };
    expect(Object.keys(manifest.datasets)).toEqual(['spot-fills', 'trading-bills', 'funding-bills', 'deposits', 'withdrawals', 'convert-history']);
    expect(manifest.datasets['spot-fills']?.count).toBe(1);
  });
});
