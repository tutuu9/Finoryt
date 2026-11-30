/** Telegram Mini App sign-in (#55): initData validation and session creation on a real PostgreSQL. */
import { createHmac, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TelegramLinkService } from '../src/telegram/link.service.js';
import { validateInitData } from '../src/telegram/init-data.js';
import { dockerAvailable, startHarness, type Harness } from './harness.js';
import { TEST_ORIGIN } from './helpers.js';

// Random synthetic bot token per run (format only; not a real token).
const BOT_TOKEN = `${100000 + Math.floor(Math.random() * 900000)}:${randomBytes(27).toString('base64url')}`;

/** Independent reimplementation of the documented algorithm, used to build test vectors. */
function buildInitData(fields: Record<string, string>, token = BOT_TOKEN): string {
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(check).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
const now = () => Math.floor(Date.now() / 1000);
const fields = (tgId: number, authDate = now()) => ({ auth_date: String(authDate), query_id: 'AAsynthetic', user: JSON.stringify({ id: tgId, first_name: 'Synthetic' }) });

describe('validateInitData', () => {
  it('accepts a correctly signed payload', () => {
    expect(validateInitData(buildInitData(fields(4242)), BOT_TOKEN)).toMatchObject({ ok: true, telegramUserId: 4242n });
  });
  it('rejects tampering, wrong token, expiry and garbage', () => {
    const good = buildInitData(fields(4242));
    expect(validateInitData(good.replace('4242', '4243'), BOT_TOKEN)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(validateInitData(buildInitData(fields(4242), `1:${'x'.repeat(35)}`), BOT_TOKEN)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(validateInitData(buildInitData(fields(4242, now() - 7200)), BOT_TOKEN)).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(validateInitData('user=1', BOT_TOKEN)).toEqual({ ok: false, reason: 'MALFORMED' });
    expect(validateInitData('', BOT_TOKEN)).toEqual({ ok: false, reason: 'MALFORMED' });
  });
});

describe.skipIf(!dockerAvailable)('Mini App sign-in', { timeout: 180_000 }, () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness({ env: { TELEGRAM_BOT_TOKEN: BOT_TOKEN } });
    const links = new TelegramLinkService(h.prisma);
    await links.consume((await links.createCode(h.userId)).code, 4242n);
  }, 180_000);
  afterAll(async () => {
    await h?.stop();
  });

  it('a linked Telegram user gets a session cookie and can call the API', async () => {
    const agent = request.agent(h.app.getHttpServer());
    const res = await agent.post('/api/auth/sign-in/telegram').set('Origin', TEST_ORIGIN).send({ initData: buildInitData(fields(4242)) }).expect(200);
    expect(res.body.user.id).toBe(h.userId);
    expect(String(res.headers['set-cookie'])).toContain('finoryt.session_token=');
    expect((await agent.get('/api/v1/me').expect(200)).body.id).toBe(h.userId);
  });

  it('unlinked, tampered or expired initData is refused', async () => {
    const server = h.app.getHttpServer();
    for (const initData of [buildInitData(fields(9999)), buildInitData(fields(4242)).replace('Synthetic', 'Evil'), buildInitData(fields(4242, now() - 7200))]) {
      const res = await request(server).post('/api/auth/sign-in/telegram').set('Origin', TEST_ORIGIN).send({ initData });
      expect(res.status).toBe(401);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });
});
