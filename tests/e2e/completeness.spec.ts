import { expect, test } from '@playwright/test';
import en from '../../apps/web/messages/en.json' with { type: 'json' };
import pl from '../../apps/web/messages/pl.json' with { type: 'json' };

test('every blocker and data gap leads to a place where it can be resolved', async ({ page, baseURL }, testInfo) => {
  const messages = testInfo.project.name === 'pl' ? pl : en;
  const origin = new URL(baseURL!).origin;
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route(
    (url) => url.origin !== origin,
    (route) => route.abort(),
  );
  const zero = '0.00';
  const snapshot = {
    id: 'synthetic',
    status: 'PRELIMINARY',
    stale: false,
    createdAt: '2026-01-10T10:00:00Z',
    result: {
      status: 'PRELIMINARY',
      fields: { revenue: zero, costsYear: zero, costsPrior: zero, income: zero, costsCarry: zero, taxBase: '0', tax: zero, taxDue: '0' },
      labelsPl: { revenue: 'Przychód', costsYear: 'Koszty', costsPrior: 'Koszty z lat ubiegłych', income: 'Dochód', costsCarry: 'Koszty do przeniesienia', taxBase: 'Podstawa', tax: 'Podatek', taxDue: 'Podatek należny' },
      blockers: [
        { code: 'RULE_SET_PROVISIONAL', message: 'synthetic' },
        ...Array.from({ length: 12 }, (_, i) => ({ code: 'NEEDS_REVIEW', message: 'synthetic', entryIds: [`synthetic-${i}:review`] })),
        { code: 'MISSING_RATE', message: 'Entry synthetic-buy:cost: no NBP rate for USD.', entryIds: ['synthetic-buy:cost'] },
        { code: 'CARRY_FORWARD_NOT_SELECTED', message: 'synthetic' },
      ],
    },
  };
  const completeness = {
    sourcesComplete: false,
    sources: [
      {
        accountId: 'mexc',
        label: 'Synthetic MEXC',
        source: 'MEXC',
        lastSyncAt: '2025-11-20T10:00:00Z',
        covered: [{ from: '2025-10-22', to: '2025-11-19' }],
        problems: [
          { code: 'TRADES_NOT_COVERED', ranges: [{ from: '2025-01-01', to: '2025-10-21' }] },
          { code: 'SYNC_OUTDATED', range: { from: '2025-11-20', to: '2025-12-31' } },
        ],
      },
    ],
    operationsToReview: 12,
    unknownAssets: [{ asset: 'USDT', operations: 7 }],
  };
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/summary')) return route.fulfill({ json: snapshot });
    if (pathname.endsWith('/completeness')) return route.fulfill({ json: completeness });
    if (pathname.endsWith('/calendar')) return route.fulfill({ json: [] });
    if (pathname === '/api/v1/review') return route.fulfill({ json: { total: 12, items: [] } });
    if (pathname === '/api/v1/events') return route.fulfill({ json: { total: 0, page: 1, pageSize: 50, items: [] } });
    if (pathname === '/api/v1/accounts') return route.fulfill({ json: [] });
    return route.fulfill({ json: { candidates: [], fromYear: 2024 } });
  });

  await page.goto('/?year=2025');
  await expect(page.getByText(messages.summary.dataMissing, { exact: true })).toBeVisible();

  await page.getByText(messages.summary.blockers + ' (15)', { exact: true }).click();
  const reason = (code: keyof typeof messages.blockers.reason) =>
    page.getByRole('listitem').filter({ has: page.getByText(messages.blockers.reason[code].replace('{count}', code === 'NEEDS_REVIEW' ? '12' : '1'), { exact: true }) });
  await expect(reason('RULE_SET_PROVISIONAL').getByRole('link')).toHaveAttribute('href', 'https://www.gov.pl/web/finanse/pit-38');
  const review = reason('NEEDS_REVIEW');
  await expect(review.getByRole('link', { name: messages.blockers.openReview, exact: true })).toHaveAttribute('href', '/review?year=2025');
  await expect(review.getByRole('link', { name: messages.blockers.more.replace('{count}', '2'), exact: true })).toHaveAttribute('href', '/review?year=2025');
  await expect(reason('MISSING_RATE').getByRole('link')).toHaveAttribute('href', '/operations/detail?id=synthetic-buy');
  await reason('CARRY_FORWARD_NOT_SELECTED').getByRole('button').click();
  await expect(page.locator('#carry-forward')).toHaveAttribute('open', '');

  await page.getByText(messages.completeness.title + ' · ' + messages.completeness.problems.replace('{count}', '3'), { exact: true }).click();
  await expect(page.getByRole('link', { name: messages.completeness.addOperation, exact: true })).toHaveAttribute('href', '/operations/new?year=2025');
  await expect(page.getByRole('link', { name: messages.completeness.sync, exact: true })).toHaveAttribute('href', '/accounts?year=2025');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.getByRole('link', { name: 'USDT · 7', exact: true }).click();
  await expect(page).toHaveURL(/\/operations\?year=2025&review=NEEDS_REVIEW&q=USDT$/);
  await expect(page.getByRole('combobox', { name: messages.operations.review, exact: true })).toHaveValue('NEEDS_REVIEW');
});
