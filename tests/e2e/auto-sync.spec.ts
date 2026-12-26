import { expect, test } from '@playwright/test';
import en from '../../apps/web/messages/en.json' with { type: 'json' };
import pl from '../../apps/web/messages/pl.json' with { type: 'json' };

test('explains a paused automatic sync and lets the user turn it off', async ({ page, baseURL }, testInfo) => {
  const language = testInfo.project.name;
  const messages = language === 'pl' ? pl : en;
  const origin = new URL(baseURL!).origin;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  const autoSync = { enabled: true, intervalDays: 1, paused: true };
  const account = {
    id: 'mexc',
    source: 'MEXC',
    label: 'Synthetic MEXC',
    credential: { maskedKey: 'synt…ic', verification: 'unverifiable', lastUsedAt: null },
    autoSync,
  };
  const run = { id: 'run', status: 'FAILED', trigger: 'SCHEDULE', startedAt: '2026-01-10T10:00:00Z', finishedAt: '2026-01-10T10:01:00Z', errorCode: 'KEY_REJECTED', stats: {} };
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === 'PATCH') {
      expect(pathname).toBe('/api/v1/accounts/mexc');
      autoSync.enabled = (request.postDataJSON() as { autoSync: boolean }).autoSync;
      return route.fulfill({ json: account });
    }
    if (pathname === '/api/v1/accounts') return route.fulfill({ json: [account] });
    if (pathname.endsWith('/sync-runs')) return route.fulfill({ json: [run] });
    if (pathname.endsWith('/telegram/link')) return route.fulfill({ json: { linked: true } });
    return route.fulfill({ json: {} });
  });

  await page.goto('/accounts?year=2026');
  const card = page.getByRole('article').filter({ hasText: 'Synthetic MEXC' });
  const checkbox = card.getByRole('checkbox', { name: language === 'pl' ? 'Automatyczna synchronizacja: codziennie' : 'Automatic sync: every day', exact: true });
  await expect(checkbox).toBeChecked();
  await expect(card.getByText(messages.accounts.autoSyncPaused, { exact: true })).toBeVisible();
  await expect(card.getByText(`${messages.accounts.scheduled} · ${messages.codes.run.FAILED} · ${messages.codes.error.KEY_REJECTED}`, { exact: false })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
  await expect(card.getByText(messages.accounts.autoSyncOff, { exact: true })).toBeVisible();
  await expect(card.getByText(messages.accounts.autoSyncPaused, { exact: true })).toHaveCount(0);
});
