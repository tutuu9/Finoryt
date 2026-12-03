import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BybitEuClient, bybitPrehash, BYBIT_EU_TAX_PATHS } from '../src/bybit-eu/client.js';
import { parseFileList, syncBybitEu } from '../src/bybit-eu/sync.js';
import { SyncOutput } from '../src/core/output.js';
import { fakeFetch, noSleep, silent, type RecordedCall } from './helpers.js';

const credentials = { apiKey: 'XXXXXXXXXX', apiSecret: 'test-secret' };

describe('bybitPrehash', () => {
  it('matches the documented layout timestamp + key + recvWindow + payload', () => {
    // Example from https://bybit-exchange.github.io/eu-docs/v3/intro
    expect(bybitPrehash('1658384314791', 'XXXXXXXXXX', '5000', { method: 'GET', queryString: 'category=option&symbol=BTC-29JUL22-25000-C', bodyText: '' }))
      .toBe('1658384314791XXXXXXXXXX5000category=option&symbol=BTC-29JUL22-25000-C');
    expect(bybitPrehash('1', 'K', '5000', { method: 'POST', queryString: '', bodyText: '{"queryId":"q"}' })).toBe('1K5000{"queryId":"q"}');
  });
});

describe('BybitEuClient', () => {
  it('signs POST bodies with hex HMAC and refuses non-allowlisted paths', async () => {
    const { fetch, calls } = fakeFetch(() => ({ body: { retCode: 0, retMsg: 'OK', result: { registerTime: '1634515200' } } }));
    const client = new BybitEuClient({ credentials, fetch, sleep: noSleep, now: () => 1700000000000 });
    await client.call(BYBIT_EU_TAX_PATHS.registerTime, {});
    const call = calls[0] as RecordedCall;
    expect(call.url.href).toBe('https://api.bybit.eu/fht/compliance/tax/v3/private/registertime');
    const expected = createHmac('sha256', 'test-secret').update(`1700000000000XXXXXXXXXX10000{}`).digest('hex');
    expect(call.headers['X-BAPI-SIGN']).toBe(expected);
    await expect(client.call('/v5/order/create', {})).rejects.toThrow(/allowlist/);
  });
});

describe('clock drift', () => {
  it('aligns with server_timestamp from retCode 10002 and retries once', async () => {
    const timestamps: string[] = [];
    const { fetch } = fakeFetch((call) => {
      timestamps.push(call.headers['X-BAPI-TIMESTAMP'] as string);
      return timestamps.length === 1
        ? { body: { retCode: 10002, retMsg: 'invalid request, please check your server timestamp or recv_window param: req_timestamp[1000000000000],server_timestamp[1000000063000],recv_window[10000]', result: {} } }
        : { body: { retCode: 0, retMsg: 'OK', result: { registerTime: '1' } } };
    });
    const client = new BybitEuClient({ credentials, fetch, sleep: noSleep, now: () => 1000000000000 });
    await expect(client.call(BYBIT_EU_TAX_PATHS.registerTime, {})).resolves.toEqual({ registerTime: '1' });
    expect(timestamps).toEqual(['1000000000000', '1000000063000']);
  });
});

describe('parseFileList', () => {
  it('accepts S3 lists and rejects other hosts', () => {
    const ok = parseFileList(JSON.stringify({ Files: ['a/part-0.orc', 'a/_SUCCESS'], Basepath: 'https://bucket.s3.ap-southeast-1.amazonaws.com/' }));
    expect(ok.Files).toHaveLength(2);
    expect(() => parseFileList(JSON.stringify({ Files: [], Basepath: 'https://evil.test/' }))).toThrow(/host/);
    expect(() => parseFileList(JSON.stringify({ Files: [], Basepath: 'http://bucket.s3.amazonaws.com/' }))).toThrow();
  });
});

describe('syncBybitEu', () => {
  it('requests 60-day windows, polls, and downloads part files', async () => {
    const day = 86_400_000;
    const now = Date.parse('2026-03-15T12:00:00Z');
    const created: Record<string, string>[] = [];
    const sleeps: number[] = [];
    let statusCalls = 0;
    const { fetch } = fakeFetch((call) => {
      if (call.url.hostname.endsWith('amazonaws.com')) return { bytes: new Uint8Array([79, 82, 67]) }; // "ORC"
      const body = JSON.parse(call.body ?? '{}') as Record<string, string>;
      switch (call.url.pathname) {
        case BYBIT_EU_TAX_PATHS.registerTime:
          return { body: { retCode: 0, retMsg: 'OK', result: { registerTime: String(Date.parse('2026-01-01T00:00:00Z') / 1000) } } };
        case BYBIT_EU_TAX_PATHS.create:
          created.push(body);
          return { body: { retCode: 0, retMsg: 'OK', result: { queryId: `q${created.length}` } } };
        case BYBIT_EU_TAX_PATHS.status:
          return { body: { retCode: 0, retMsg: 'OK', result: { status: ++statusCalls % 2 === 1 ? '1' : '2' } } };
        case BYBIT_EU_TAX_PATHS.url:
          return { body: { retCode: 0, retMsg: 'OK', result: { url: JSON.stringify({ Files: [`${body.queryId}/part-00000.orc`, `${body.queryId}/_SUCCESS`], Basepath: 'https://b.s3.ap-southeast-1.amazonaws.com/' }) } } };
        default:
          return { status: 404 };
      }
    });
    const dir = mkdtempSync(join(tmpdir(), 'finoryt-'));
    const output = new SyncOutput(dir, 'bybit-eu', 'test');
    await syncBybitEu({
      client: new BybitEuClient({ credentials, fetch, sleep: noSleep }),
      output,
      reports: ['TRADE/1'],
      now: () => now,
      sleep: async (ms: number) => void sleeps.push(ms),
      fetch,
      logger: silent,
    });
    output.finish();
    // Every Tax API call after the first waits requestGapMs (default 1.5 s); polling waits 15 s.
    const apiCalls = 1 + created.length + statusCalls + created.length; // registertime + create + status + url
    expect(sleeps.filter((ms) => ms === 1500)).toHaveLength(apiCalls - 1);
    expect(sleeps.filter((ms) => ms === 15_000).length).toBeGreaterThan(0);

    // 2026-01-01 → 2026-03-16 (exclusive) = 74 days → two windows (60 + 14)
    expect(created).toEqual([
      { type: 'TRADE', number: '1', startTime: String(Date.parse('2026-01-01T00:00:00Z') / 1000), endTime: String((Date.parse('2026-01-01T00:00:00Z') + 60 * day) / 1000) },
      { type: 'TRADE', number: '1', startTime: String((Date.parse('2026-01-01T00:00:00Z') + 60 * day) / 1000), endTime: String(Date.parse('2026-03-16T00:00:00Z') / 1000) },
    ]);
    expect(existsSync(join(dir, 'bybit-eu', 'trade-1', '2026-01-01_2026-03-02', 'part-00000.orc'))).toBe(true);
    expect(existsSync(join(dir, 'bybit-eu', 'trade-1', '2026-01-01_2026-03-02', '_SUCCESS'))).toBe(false);
    const manifest = JSON.parse(readFileSync(join(dir, 'bybit-eu', 'manifest.json'), 'utf8')) as { datasets: Record<string, { files: string[] }> };
    expect(manifest.datasets['trade-1']?.files).toHaveLength(2);
  });

  it('lets an explicit --from override the reported registration date', async () => {
    const created: Record<string, string>[] = [];
    const { fetch } = fakeFetch((call) => {
      const body = JSON.parse(call.body ?? '{}') as Record<string, string>;
      if (call.url.pathname === BYBIT_EU_TAX_PATHS.registerTime) return { body: { retCode: 0, retMsg: 'OK', result: { registerTime: String(Date.parse('2026-11-29T00:00:00Z') / 1000) } } };
      if (call.url.pathname === BYBIT_EU_TAX_PATHS.create) { created.push(body); return { body: { retCode: 0, retMsg: 'OK', result: { queryId: 'q' } } }; }
      return { body: { retCode: 0, retMsg: 'OK', result: { status: '-1' } } };
    });
    const output = new SyncOutput(mkdtempSync(join(tmpdir(), 'finoryt-')), 'bybit-eu', 'test');
    await syncBybitEu({
      client: new BybitEuClient({ credentials, fetch, sleep: noSleep }),
      output, reports: ['TRADE/1', 'DEPOSIT&WITHDRAWAL/1'], fromMs: Date.parse('2026-10-01T00:00:00Z'),
      now: () => Date.parse('2026-11-29T12:00:00Z'), sleep: noSleep, logger: silent,
    });
    expect(created[0]?.startTime).toBe(String(Date.parse('2026-10-01T00:00:00Z') / 1000));
    // both report types are requested for the first window before polling
    expect(created.slice(0, 2).map((c) => c.type)).toEqual(['TRADE', 'DEPOSIT&WITHDRAWAL']);
  });

  it('records a warning instead of failing the whole run when a report fails', async () => {
    const { fetch } = fakeFetch((call) => {
      if (call.url.pathname === BYBIT_EU_TAX_PATHS.registerTime) return { body: { retCode: 0, retMsg: 'OK', result: { registerTime: '1767225600' } } };
      if (call.url.pathname === BYBIT_EU_TAX_PATHS.create) return { body: { retCode: 0, retMsg: 'OK', result: { queryId: 'q' } } };
      return { body: { retCode: 0, retMsg: 'OK', result: { status: '-1' } } };
    });
    const dir = mkdtempSync(join(tmpdir(), 'finoryt-'));
    const output = new SyncOutput(dir, 'bybit-eu', 'test');
    await syncBybitEu({ client: new BybitEuClient({ credentials, fetch, sleep: noSleep }), output, reports: ['TRADE/1'], now: () => Date.parse('2026-01-10T00:00:00Z'), sleep: noSleep, logger: silent });
    output.finish();
    const manifest = JSON.parse(readFileSync(join(dir, 'bybit-eu', 'manifest.json'), 'utf8')) as { warnings: string[] };
    expect(manifest.warnings.some((w) => w.includes('report status failed'))).toBe(true);
  });
});
