import { expect, test } from '@playwright/test';
import en from '../../apps/web/messages/en.json' with { type: 'json' };
import pl from '../../apps/web/messages/pl.json' with { type: 'json' };

test('keeps the tax year between sections and asks to sign in again when the session ends', async ({
  page,
  baseURL,
}, testInfo) => {
  const messages = testInfo.project.name === 'pl' ? pl : en;
  const origin = new URL(baseURL!).origin;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  let session = true;
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/v1/setup') return route.fulfill({ json: { required: false } });
    if (!session) return route.fulfill({ status: 401, json: { code: 'NOT_AUTHENTICATED' } });
    if (pathname === '/api/v1/me') return route.fulfill({ json: {} });
    if (pathname === '/api/v1/accounts') return route.fulfill({ json: [] });
    if (pathname === '/api/v1/events') return route.fulfill({ json: { total: 0, items: [] } });
    return route.fulfill({ status: 503, json: {} });
  });

  await page.goto('/operations?year=2024');
  await expect(page.getByText(messages.operations.empty, { exact: true })).toBeVisible();
  const section = (name: string) =>
    page.getByRole('navigation', { name: messages.nav.label }).getByRole('link', { name, exact: true });
  await expect(section(messages.nav.operations)).toHaveAttribute('aria-current', 'page');
  await section(messages.nav.finance).click();
  await expect(page.getByRole('heading', { name: messages.finance.title })).toBeVisible();
  // A screen that could not load says so and offers to try again.
  await expect(page.getByRole('button', { name: messages.app.retry })).toBeVisible();
  await section(messages.nav.accounts).click();
  await expect(page).toHaveURL(/\/accounts\?year=2024$/);
  await expect(page.getByText(messages.accounts.empty, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  session = false;
  await section(messages.nav.operations).click();
  await expect(page.getByRole('heading', { name: messages.login.title })).toBeVisible();
  await expect(section(messages.nav.operations)).toHaveCount(0);
});
