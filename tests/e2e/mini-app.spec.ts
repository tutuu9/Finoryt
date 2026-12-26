import { expect, test } from '@playwright/test';
import en from '../../apps/web/messages/en.json' with { type: 'json' };
import pl from '../../apps/web/messages/pl.json' with { type: 'json' };
import { formatDay } from '../../apps/web/lib/format.js';

test('navigates a long review queue in a narrow Telegram viewport', async ({ page, baseURL }, testInfo) => {
  const messages = testInfo.project.name === 'pl' ? pl : en;
  const origin = new URL(baseURL!).origin;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  await page.addInitScript(() => {
    const callbacks = new Set<() => void>();
    Object.assign(window, {
      Telegram: {
        WebApp: {
          initData: 'synthetic',
          ready() {
            document.documentElement.style.setProperty('--tg-theme-bg-color', '#101112');
            document.documentElement.style.setProperty('--tg-viewport-stable-height', '600px');
          },
          expand() {},
          isVersionAtLeast: () => true,
          BackButton: {
            onClick: (callback: () => void) => callbacks.add(callback),
            offClick: (callback: () => void) => callbacks.delete(callback),
            show: () => document.documentElement.setAttribute('data-back', 'visible'),
            hide: () => document.documentElement.removeAttribute('data-back'),
          },
        },
      },
    });
    window.addEventListener('synthetic-back', () => {
      if (callbacks.size !== 1) throw new Error('Expected exactly one back handler');
      callbacks.forEach((callback) => callback());
    });
  });
  let total = 101;
  await page.route('**/api/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/v1/review') {
      const size = Number(searchParams.get('pageSize'));
      const offset = (Number(searchParams.get('page') ?? '1') - 1) * size;
      const items = Array.from({ length: Math.min(size, total - offset) }, (_, index) => ({
        id: String(offset + index),
        type: 'UNKNOWN',
        legs: [],
        accountLabel: 'Synthetic ' + (offset + index + 1),
        occurredAt: '2024-12-31T23:30:00Z',
        localDate: '2025-01-01',
      }));
      return route.fulfill({ json: { total, items } });
    }
    if (pathname === '/api/v1/events/100/classification') {
      expect(route.request().postDataJSON()).toEqual({ kind: 'FIAT_EXCHANGE', reason: 'Synthetic FX' });
      total--;
      return route.fulfill({ json: {} });
    }
    if (pathname.endsWith('/summary')) return route.fulfill({ status: 404, json: {} });
    if (pathname.endsWith('/calendar')) return route.fulfill({ json: [] });
    if (pathname.endsWith('/completeness')) return route.fulfill({ json: { sourcesComplete: true, sources: [], operationsToReview: total, unknownAssets: [] } });
    return route.fulfill({ json: { candidates: [], fromYear: 2024 } });
  });
  await page.goto('/review?year=2025');
  await expect(page.locator('html')).toHaveAttribute('data-back', 'visible');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(16, 17, 18)');
  await expect(page.locator('body')).toHaveCSS('min-height', '600px');
  const next = page.getByRole('button', { name: messages.operations.next, exact: false });
  await next.click();
  await next.click();
  const last = page.getByRole('article').filter({ hasText: 'Synthetic 101' });
  await expect(last).toContainText(formatDay('2025-01-01', testInfo.project.name));
  await last.getByRole('combobox', { name: messages.review.kind }).selectOption('FIAT_EXCHANGE');
  await last.getByPlaceholder(messages.review.reason).fill('Synthetic FX');
  await last.getByRole('button', { name: messages.review.save, exact: true }).click();
  await expect(page.getByText(/Synthetic 100$/)).toBeVisible();
  await expect(next).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.evaluate(() => window.dispatchEvent(new Event('synthetic-back')));
  await expect(page).toHaveURL(/\/\?year=2025$/);
  await expect(page.locator('html')).not.toHaveAttribute('data-back', 'visible');
});
