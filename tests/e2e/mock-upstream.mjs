import { URL } from 'node:url';

const fetch = globalThis.fetch;
const fixtureHosts = new Set(['https://eea.okx.com', 'https://live.trading212.com', 'https://api.nbp.pl']);

globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.origin === 'http://127.0.0.1:3000' && url.pathname === '/api/v1/health') {
    return fetch(url, { ...init, redirect: 'error' });
  }
  if (!fixtureHosts.has(url.origin)) throw new Error(`Unexpected outbound host in browser tests: ${url.hostname}`);

  url.protocol = 'http:';
  url.host = 'mock-upstream:8080';
  return fetch(url, { ...init, redirect: 'error' });
};
