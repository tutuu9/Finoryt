/** Which exchange answers mean that the API key itself no longer works (#50). */
import { describe, expect, it } from 'vitest';
import { BybitEuClient, BYBIT_EU_TAX_PATHS } from '../src/bybit-eu/client.js';
import { HttpError } from '../src/core/http.js';
import { isKeyRejected } from '../src/key-errors.js';
import { MexcClient } from '../src/mexc/client.js';
import { OkxEuClient } from '../src/okx-eu/client.js';
import { fakeFetch, noSleep } from './helpers.js';

const credentials = { apiKey: 'test-key', apiSecret: 'test-secret', passphrase: 'test-pass' };

const CALL = {
  OKX_EU: (fetch: ReturnType<typeof fakeFetch>['fetch']) => new OkxEuClient({ credentials, fetch, sleep: noSleep }).get('/api/v5/account/config', {}, 0),
  BYBIT_EU: (fetch: ReturnType<typeof fakeFetch>['fetch']) => new BybitEuClient({ credentials, fetch, sleep: noSleep }).call(BYBIT_EU_TAX_PATHS.registerTime, {}),
  MEXC: (fetch: ReturnType<typeof fakeFetch>['fetch']) => new MexcClient({ credentials, fetch, sleep: noSleep }).get('/api/v3/account'),
};

/** The error a real client throws for this answer. */
async function errorFor(source: keyof typeof CALL, status: number, body: unknown): Promise<unknown> {
  const { fetch } = fakeFetch(() => ({ status, body }));
  return CALL[source](fetch).then(
    () => {
      throw new Error('expected the request to fail');
    },
    (error: unknown) => error,
  );
}

describe('isKeyRejected', () => {
  it.each([
    ['OKX_EU', 401, { code: '50111', msg: 'Invalid OK-ACCESS-KEY', data: [] }],
    ['OKX_EU', 401, { msg: 'Your IP is not included in your API key IP whitelist.', code: '50110' }],
    ['OKX_EU', 200, { code: '50119', msg: "API key doesn't exist", data: [] }],
    ['BYBIT_EU', 200, { retCode: 10003, retMsg: 'API key is invalid.', result: {} }],
    ['BYBIT_EU', 200, { retCode: 33004, retMsg: 'Your api key has expired', result: {} }],
    ['BYBIT_EU', 401, {}],
    ['MEXC', 400, { code: 10072, msg: 'invalid access key' }],
    ['MEXC', 400, { code: 700006, msg: 'IP non white list' }],
    ['MEXC', 401, { code: 401, msg: 'No authority' }],
  ] as const)('%s: HTTP %i %o is a rejected key', async (source, status, body) => {
    expect(isKeyRejected(source, await errorFor(source, status, body))).toBe(true);
  });

  it.each([
    ['OKX_EU', 401, { code: '50102', msg: 'Timestamp request expired.', data: [] }],
    ['OKX_EU', 200, { code: '50011', msg: 'Too Many Requests', data: [] }],
    ['BYBIT_EU', 200, { retCode: 10006, retMsg: 'Too many visits', result: {} }],
    ['BYBIT_EU', 403, {}],
    ['MEXC', 400, { code: 700003, msg: 'Timestamp for this request is outside of the recvWindow' }],
    ['MEXC', 400, { code: 10007, msg: 'bad symbol' }], // the same number means "authentication failed" on Bybit
    ['MEXC', 429, { code: 429, msg: 'Too Many Requests' }],
    ['MEXC', 503, {}],
  ] as const)('%s: HTTP %i %o is not', async (source, status, body) => {
    expect(isKeyRejected(source, await errorFor(source, status, body))).toBe(false);
  });

  it('network and unknown errors are not', () => {
    expect(isKeyRejected('MEXC', new HttpError('Network error after 6 attempts: reset', undefined, '/api/v3/account', undefined))).toBe(false);
    expect(isKeyRejected('MEXC', new Error('10072'))).toBe(false);
  });
});
