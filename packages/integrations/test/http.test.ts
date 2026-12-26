import { describe, expect, it } from 'vitest';
import { assertAllowedUrl, buildQueryString, HttpClient, HttpError } from '../src/core/http.js';
import { fakeFetch, noSleep } from './helpers.js';

describe('assertAllowedUrl', () => {
  it('rejects non-HTTPS and hosts outside the allowlist', () => {
    expect(() => assertAllowedUrl('http://api.example.test/x', ['api.example.test'])).toThrow(/HTTPS/);
    expect(() => assertAllowedUrl('https://evil.test/x', ['api.example.test'])).toThrow(/allowlist/);
    expect(assertAllowedUrl('https://api.example.test/x', ['api.example.test']).hostname).toBe('api.example.test');
  });
});

describe('buildQueryString', () => {
  it('keeps insertion order and drops empty values', () => {
    expect(buildQueryString({ b: '2', a: '1', c: undefined, d: '' })).toBe('b=2&a=1');
  });
});

describe('HttpClient', () => {
  const base = { baseUrl: 'https://api.example.test', allowedHosts: ['api.example.test'] };

  it('rejects redirects before forwarding request headers', async () => {
    const client = new HttpClient({ ...base, fetch: async (_url, init) => {
      expect(init?.redirect).toBe('error');
      return Response.json({});
    }});
    await client.request({ method: 'GET', path: '/x' });
  });

  it('retries 429 honouring Retry-After and then succeeds', async () => {
    let n = 0;
    const { fetch } = fakeFetch(() => (++n < 3 ? { status: 429, headers: { 'retry-after': '2' } } : { body: { ok: true } }));
    const delays: number[] = [];
    const client = new HttpClient({ ...base, fetch, sleep: async (ms) => void delays.push(ms) });
    await expect(client.request({ method: 'GET', path: '/x' })).resolves.toEqual({ ok: true });
    expect(delays).toEqual([2000, 2000]);
  });

  it('does not retry client errors and does not leak headers', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 401, body: { msg: 'bad key' } }));
    const client = new HttpClient({
      ...base,
      fetch,
      sleep: noSleep,
      signer: (r) => ({ ...r, headers: { ...r.headers, 'X-KEY': 'super-secret-key' } }),
    });
    const error = await client.request({ method: 'GET', path: '/x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(error) + String((error as Error).message)).not.toContain('super-secret-key');
  });

  it('retries when the body signals a rate limit', async () => {
    let n = 0;
    const { fetch } = fakeFetch(() => ({ body: { code: ++n === 1 ? 'SLOW' : 'OK' } }));
    const client = new HttpClient({ ...base, fetch, sleep: noSleep, isRetryableBody: (b) => (b as { code: string }).code === 'SLOW' });
    await expect(client.request({ method: 'GET', path: '/x' })).resolves.toEqual({ code: 'OK' });
  });

  it('gives up after maxAttempts', async () => {
    const { fetch, calls } = fakeFetch(() => ({ status: 503 }));
    const client = new HttpClient({ ...base, fetch, sleep: noSleep, retry: { maxAttempts: 3 } });
    await expect(client.request({ method: 'GET', path: '/x' })).rejects.toThrow(/Gave up after 3/);
    expect(calls).toHaveLength(3);
  });

  it('spaces throttled requests', async () => {
    let clock = 0;
    const waits: number[] = [];
    const { fetch } = fakeFetch(() => ({ body: {} }));
    const client = new HttpClient({ ...base, fetch, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
    await client.request({ method: 'GET', path: '/x', throttleKey: 'k', minIntervalMs: 1000 });
    await client.request({ method: 'GET', path: '/x', throttleKey: 'k', minIntervalMs: 1000 });
    expect(waits).toEqual([1000]);
  });
});
