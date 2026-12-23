import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import en from '../../apps/web/messages/en.json' with { type: 'json' };
import pl from '../../apps/web/messages/pl.json' with { type: 'json' };
import { Dec } from '../../packages/shared/src/decimal.js';

const year = 2025;
const home = '/?year=2025';
const accountLabel = '=Synthetic OKX';
const reviewReason = 'Synthetic payment evidence supports this cost.';
const api = '/api/v1';

const finalFields = {
  revenue: '850.00',
  costsYear: '457.75',
  costsPrior: '0.00',
  income: '392.25',
  excessCosts: '0.00',
  taxBase: '392',
  rate: '0.19',
  tax: '74.48',
  foreignTax: '0.00',
  taxDue: '74',
};

const positions = {
  revenue: '36',
  costsYear: '37',
  costsPrior: '38',
  income: '39',
  excessCosts: '40',
  taxBase: '41',
  rate: '42',
  tax: '43',
  foreignTax: '44',
  taxDue: '45',
};

type Field = keyof typeof finalFields;

interface Snapshot {
  status: string;
  result: {
    fields: Record<Field, string>;
    fieldNumbers: Record<Field, string | null>;
    blockers: { code: string }[];
    explanations: Record<Field, { entryIds: string[] }>;
  };
}

interface SyncRun {
  id: string;
  status: string;
  stats: {
    rawFetched: number;
    rawInserted: number;
    rawDuplicates: number;
    eventsInserted: number;
    eventsExisting: number;
    needsReview: number;
    issues: Record<string, number>;
  };
}

async function sync(page: Page, button: Locator, accountId: string, status: 'PARTIAL' | 'SUCCEEDED'): Promise<SyncRun> {
  const [started] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === api + '/accounts/' + accountId + '/sync' &&
        response.request().method() === 'POST',
    ),
    button.click(),
  ]);
  expect(started.status()).toBe(202);
  const { id } = (await started.json()) as SyncRun;

  const readRun = async (): Promise<SyncRun> => {
    const response = await page.request.get(api + '/sync-runs/' + encodeURIComponent(id));
    expect(response.ok()).toBe(true);
    return (await response.json()) as SyncRun;
  };
  await expect.poll(async () => (await readRun()).status, { timeout: 45_000 }).toBe(status);
  return readRun();
}

async function calculate(page: Page, label: string, taxYear = year): Promise<Snapshot> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (result) =>
        new URL(result.url()).pathname === api + '/tax-years/' + taxYear + '/calculate' &&
        result.request().method() === 'POST',
    ),
    page.getByRole('button', { name: label, exact: true }).click(),
  ]);
  expect(response.status()).toBe(201);
  return (await response.json()) as Snapshot;
}

async function downloadCsv(page: Page, linkText: string, kind: 'summary' | 'detail'): Promise<string[][]> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: linkText, exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    new RegExp('^finoryt-pit38-2025-' + kind + '-\\d{4}-\\d{2}-\\d{2}\\.csv$'),
  );
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv.endsWith('\r\n')).toBe(true);

  // The fixture uses single-line values that can include commas and escaped quotes.
  return csv
    .slice(1, -2)
    .split('\r\n')
    .map((line) =>
      [...(line + ',').matchAll(/(?:"((?:[^"]|"")*)"|([^,]*)),/g)].map(
        (match) => match[1]?.replaceAll('""', '"') ?? match[2] ?? '',
      ),
    );
}

test('syncs synthetic OKX data, resolves review, and exports a reconciled PIT-38', async ({
  context,
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(150_000);
  const configuredLocale = testInfo.project.use.locale;
  expect(configuredLocale).toMatch(/^(pl|en)(-|$)/);
  const language = configuredLocale?.startsWith('pl') ? 'pl' : 'en';
  const messages = language === 'pl' ? pl : en;
  const fieldLabels = page.locator('dt, details[id^="pit38-field-"] > summary');
  const token = process.env.FINORYT_E2E_SETUP_TOKEN;
  if (!baseURL || !token) throw new Error('Run this scenario with the Compose E2E runner and a fresh setup token.');
  const origin = new URL(baseURL).origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort());

  await test.step('create the owner in the localized browser', async () => {
    const response = await page.goto(home);
    expect(response?.ok()).toBe(true);
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await expect(page.getByRole('heading', { name: messages.setup.title })).toBeVisible();
    await page.getByPlaceholder(messages.setup.token).fill(token);
    await page.getByPlaceholder(messages.setup.name, { exact: true }).fill('Synthetic Owner');
    await page.getByPlaceholder(messages.setup.email).fill('finoryt-e2e-owner@example.test');
    await page.getByPlaceholder(messages.setup.password).fill('synthetic-only-owner-password');
    const form = page.locator('form').filter({ has: page.getByPlaceholder(messages.setup.token) });
    const invalid = await form.locator('input:invalid').evaluateAll((fields) =>
      fields.map((field) => field.getAttribute('name')),
    );
    expect(invalid, 'invalid setup form fields').toEqual([]);
    const isSetupPost = (request: Request) =>
      new URL(request.url()).pathname === api + '/setup' && request.method() === 'POST';
    const setupResponse = page
      .waitForResponse((response) => isSetupPost(response.request()), { timeout: 25_000 })
      .catch(() => undefined);
    const signIn = page
      .waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/auth/sign-in/email' && response.request().method() === 'POST',
        { timeout: 30_000 },
      )
      .catch(() => undefined);
    const [submitted] = await Promise.all([
      page.waitForRequest(isSetupPost, { timeout: 10_000 }),
      form.getByRole('button', { name: messages.setup.submit }).click({ timeout: 10_000 }),
    ]);
    const created = await setupResponse;
    expect(created?.status(), submitted.failure()?.errorText ?? 'owner setup response').toBe(201);
    expect((await signIn)?.status(), 'owner sign-in response').toBe(200);
    await expect(
      page.getByRole('heading', { name: messages.summary.title.replace('{year}', String(year)) }),
    ).toBeVisible({ timeout: 15_000 });
  });

  await test.step('verify a read-only key and sync the account twice', async () => {
    await page.getByRole('link', { name: messages.summary.accounts, exact: true }).click();
    await expect(page.getByRole('heading', { name: messages.accounts.title })).toBeVisible();
    await page.locator('select[name="source"]').selectOption('OKX_EU');
    await page.getByPlaceholder(messages.accounts.label).fill(accountLabel);
    const [created] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === api + '/accounts' && response.request().method() === 'POST',
      ),
      page.getByRole('button', { name: messages.accounts.add, exact: true }).click(),
    ]);
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const account = page.getByRole('article').filter({ hasText: accountLabel });
    await account.getByPlaceholder('API key').fill('synthetic-first-scenario-key');
    await account.getByPlaceholder('API secret').fill('synthetic-first-scenario-secret');
    await account.getByPlaceholder('Passphrase').fill('synthetic-first-scenario-passphrase');
    await account.getByRole('button', { name: messages.accounts.saveKeys }).click();
    await expect(account.getByText(messages.accounts.readOnlyVerified, { exact: false })).toBeVisible();

    const autoSync = account.getByRole('checkbox');
    await expect(autoSync).toBeChecked();
    await autoSync.click();
    await expect(account.getByText(messages.accounts.autoSyncOff, { exact: true })).toBeVisible();
    await autoSync.click();
    await expect(autoSync).toBeChecked();

    const syncButton = account.getByRole('button', { name: messages.accounts.sync, exact: true });
    const first = await sync(page, syncButton, id, 'PARTIAL');
    expect(first.stats).toMatchObject({
      rawFetched: 6,
      rawInserted: 6,
      rawDuplicates: 0,
      eventsInserted: 5,
      needsReview: 1,
    });
    expect(first.stats.issues).toEqual({ 'spot-fills: missing fillSz': 1 });
    await expect(account.getByText(/PARTIAL.*\+6/)).toBeVisible();

    const second = await sync(page, syncButton, id, 'SUCCEEDED');
    expect(second.stats).toMatchObject({
      rawFetched: 1,
      rawInserted: 0,
      rawDuplicates: 1,
      eventsInserted: 0,
      eventsExisting: 1,
    });
    await expect(account.getByText(/SUCCEEDED.*\+0/)).toBeVisible();
    await account.getByText(messages.accounts.coverage, { exact: true }).click();
    const fills = account.getByRole('listitem').filter({ hasText: 'spot-fills' });
    await expect(fills).toContainText(messages.accounts.records.replace('{count}', '3'));
    await expect(fills).toContainText(new Date('2025-03-10T10:00:00Z').toLocaleDateString(language, { timeZone: 'Europe/Warsaw' }));
  });

  await test.step('calculate a preliminary report and inspect normalized source records', async () => {
    await page.goto(home);
    await expect(page.getByText(messages.summary.review.replace('{count}', '1'), { exact: true })).toBeVisible();
    const preliminary = await calculate(page, messages.summary.recalculate);
    expect(preliminary.status).toBe('PRELIMINARY');
    expect(preliminary.result.fields).toMatchObject({
      revenue: '850.00',
      costsYear: '437.75',
      income: '412.25',
      taxDue: '78',
    });
    expect(preliminary.result.blockers.map((blocker) => blocker.code)).toEqual(['NEEDS_REVIEW']);
    await expect(page.getByText(messages.summary.preliminary, { exact: true })).toBeVisible();
    await page.getByText(messages.summary.blockers + ' (1)', { exact: true }).click();
    await expect(page.getByText(messages.blockers.reason.NEEDS_REVIEW.replace('{count}', '1'), { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: messages.blockers.openReview, exact: true })).toHaveAttribute('href', '/review?year=' + year);
    await page.getByRole('link', { name: messages.summary.openOperation, exact: true }).click();
    await expect(page.getByRole('heading', { name: /UNKNOWN · P2P/ })).toBeVisible();
    await page.goto(home);

    await page.getByRole('link', { name: messages.summary.operations, exact: true }).click();
    await expect(
      page.getByRole('heading', { name: messages.operations.title.replace('{year}', String(year)) }),
    ).toBeVisible();
    await expect(page.getByText(messages.operations.count.replace('{count}', '4'), { exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: messages.operations.account, exact: true }).selectOption({ index: 1 });
    const type = page.getByRole('combobox', { name: messages.operations.type, exact: true });
    await type.selectOption('FEE');
    await expect(page.getByText(messages.operations.count.replace('{count}', '0'), { exact: true })).toBeVisible();
    await type.selectOption('TRADE');
    await expect(page.getByText(messages.operations.count.replace('{count}', '2'), { exact: true })).toBeVisible();
    await page.getByRole('link').filter({ hasText: 'VC_BUY (AUTO)' }).click();
    await page.getByText(messages.detail.raw + ' (1)', { exact: true }).click();
    await expect(page.getByText('spot-fills · synthetic-buy', { exact: false })).toBeVisible();
    await expect(page.getByText(/20250307\/A\/NBP\/SYN, 2025-03-07/).first()).toBeVisible();

    await page.getByRole('link', { name: '← ' + messages.detail.back, exact: true }).click();
    await page.getByRole('link').filter({ hasText: 'VC_SELL (AUTO)' }).click();
    await page.getByText(messages.detail.raw + ' (1)', { exact: true }).click();
    await expect(page.getByText('spot-fills · synthetic-sell', { exact: false })).toBeVisible();
    await expect(page.getByText(/20250310\/A\/NBP\/SYN, 2025-03-10/).first()).toBeVisible();

    await page.getByRole('link', { name: '← ' + messages.detail.back, exact: true }).click();
    await page.getByRole('link').filter({ hasText: 'OWN_TRANSFER (AUTO)' }).click();
    await expect(page.getByRole('heading', { name: /TRANSFER_IN/ })).toBeVisible();
    await page.getByText(messages.detail.raw + ' (1)', { exact: true }).click();
    await expect(page.getByText('deposits · synthetic-deposit', { exact: false })).toBeVisible();
    await expect(page.getByText(messages.detail.noConversion, { exact: true })).toBeVisible();
  });

  await test.step('resolve the review in the browser and recalculate', async () => {
    await page.goto(home);
    await page.getByRole('link', { name: messages.summary.openReview + ' →', exact: true }).click();
    await expect(page.getByRole('heading', { name: messages.review.title })).toBeVisible();
    const review = page.getByRole('article').filter({ hasText: 'UNKNOWN · P2P' });
    const detailUrl = await review
      .getByRole('link', { name: messages.review.details + ' →', exact: true })
      .getAttribute('href');
    if (!detailUrl) throw new Error('Missing reviewed operation link.');
    await review.getByRole('combobox', { name: messages.review.kind }).selectOption('MANUAL_ADJUSTMENT');
    await review.getByRole('combobox', { name: messages.review.lineKind }).selectOption('VC_ACQUISITION_COST');
    await review.getByPlaceholder(messages.review.amount).fill('20.00');
    await review.getByPlaceholder(messages.review.reason).fill(reviewReason);
    await review.getByRole('button', { name: messages.review.save, exact: true }).click();
    await expect(page.getByText(messages.review.empty, { exact: true })).toBeVisible();

    await page.goto(detailUrl);
    await expect(page.getByText('MANUAL_ADJUSTMENT (MANUAL)', { exact: true })).toBeVisible();
    await expect(page.getByText(messages.detail.superseded, { exact: true })).toBeVisible();
    await expect(page.getByText(reviewReason, { exact: false })).toBeVisible();
    await page.getByText(messages.detail.raw + ' (1)', { exact: true }).click();
    await expect(page.getByText('funding-bills · synthetic-review', { exact: false })).toBeVisible();

    await page.goto(home);
    await expect(page.getByText(messages.summary.stale, { exact: true })).toBeVisible();
    const final = await calculate(page, messages.summary.recalculate);
    expect(final.status).toBe('FINAL');
    expect(final.result.fields).toEqual(finalFields);
    expect(final.result.fieldNumbers).toEqual(positions);
    expect(final.result.blockers).toEqual([]);
    await expect(page.getByText(messages.summary.final, { exact: true })).toBeVisible();
    await expect(fieldLabels.filter({ hasText: /^poz\. 36\b/ })).toContainText('Przychód');
    const costField = fieldLabels.filter({ hasText: /^poz\. 37\b/ }).locator('..');
    const costAmount = language === 'pl' ? '457,75 zł' : '457.75 zł';
    await expect(costField.getByText(costAmount, { exact: true }).filter({ visible: true })).toBeVisible();

    const summary = await downloadCsv(page, messages.summary.exportSummary, 'summary');
    const [header, ...detail] = await downloadCsv(page, messages.summary.exportDetail, 'detail');
    if (!header) throw new Error('Missing detail CSV header.');
    expect(detail.every((row) => row.length === header.length)).toBe(true);
    const column = (name: string) => {
      const index = header.indexOf(name);
      expect(index).toBeGreaterThanOrEqual(0);
      return index;
    };
    const detailsFor = (field: Field) =>
      detail.filter((row) => row[column('field')] === field && row[column('included')] === 'yes');
    for (const field of Object.keys(positions) as Field[]) {
      const row = summary.find((cells) => cells[0] === 'field' && cells[1] === field);
      expect(row?.[2]).toBe(positions[field]);
      expect(row?.[4]).toBe(finalFields[field]);
    }
    expect(summary.find((row) => row[0] === 'meta' && row[1] === 'status')?.[4]).toBe('FINAL');
    for (const field of ['revenue', 'costsYear'] as const) {
      const entries = detailsFor(field);
      const total = entries.reduce((sum, row) => sum.plus(row[column('pln')]!), new Dec(0));
      expect(total.toFixed(2)).toBe(finalFields[field]);
      expect(entries.map((row) => row[column('entry_id')]).sort()).toEqual(
        [...final.result.explanations[field].entryIds].sort(),
      );
    }
    expect(detail).toHaveLength(5);
    expect(detail.every((row) => row[column('account')] === "'" + accountLabel + ' (OKX_EU)')).toBe(true);

    await costField.locator('summary').click();
    await costField.getByRole('link').filter({ hasText: language === 'pl' ? '20,00 zł' : '20.00 zł' }).click();
    await expect(page.getByText(reviewReason, { exact: true })).toBeVisible();
    const decision = page.locator('details').filter({ hasText: messages.review.change });
    await decision.locator('summary').click();
    await decision.getByRole('combobox', { name: messages.review.kind }).selectOption('MANUAL_ADJUSTMENT');
    await decision.getByPlaceholder(messages.review.amount).fill('18,25');
    await decision.getByRole('button', { name: messages.review.addLine, exact: false }).click();
    await decision.getByPlaceholder(messages.review.amount).last().fill('1.75');
    await decision.getByPlaceholder(messages.review.reason).fill('Synthetic split into two costs.');
    await decision.getByRole('button', { name: messages.review.save, exact: true }).click();
    await expect(page.getByText(messages.review.saved, { exact: true })).toBeVisible();
    await expect(page.getByText(messages.detail.superseded, { exact: true })).toHaveCount(2);
    await expect(page.getByText('VC_ACQUISITION_COST 18.25 PLN · VC_DISPOSAL_COST 1.75 PLN')).toBeVisible();
    await page.goto(home);
    await expect(page.getByText(messages.summary.stale, { exact: true })).toBeVisible();
    expect((await calculate(page, messages.summary.recalculate)).result.fields).toEqual(finalFields);
  });

  await test.step('keep the 2026 report provisional and show that a rate is missing', async () => {
    await page.goto('/operations/new');
    await expect(page.getByRole('heading', { name: messages.manual.title })).toBeVisible();
    await page.getByLabel(messages.manual.date).fill('2026-03-10T12:00');
    await page.getByPlaceholder(messages.manual.amount).fill('10.00');
    await page.getByLabel(messages.manual.currency).fill('USD');
    await page.getByPlaceholder(messages.manual.reason).fill('Synthetic cost with no USD exchange rate.');
    await page.getByRole('button', { name: messages.manual.save, exact: true }).click();
    await expect(page).toHaveURL(/\/operations\/detail\?id=/);

    await page.goto('/?year=2026');
    await expect(page.getByText(messages.summary.none, { exact: true })).toBeVisible();
    const provisional = await calculate(page, messages.summary.recalculate, 2026);
    expect(provisional.status).toBe('PRELIMINARY');
    expect(provisional.result.fieldNumbers).toEqual(
      Object.fromEntries(Object.keys(positions).map((field) => [field, null])),
    );
    expect(provisional.result.blockers.map((blocker) => blocker.code)).toEqual(
      expect.arrayContaining(['RULE_SET_PROVISIONAL', 'MISSING_RATE']),
    );
    await expect(page.getByText(messages.summary.preliminary, { exact: true })).toBeVisible();
    await expect(fieldLabels.filter({ hasText: /^Przychód/ })).toBeVisible();
    await expect(fieldLabels.filter({ hasText: /poz\.\s+\d/ })).toHaveCount(0);
    await page
      .getByText(messages.summary.blockers + ' (' + provisional.result.blockers.length + ')', { exact: true })
      .click();
    await expect(page.getByText('no NBP rate for USD', { exact: false })).toBeVisible();
  });
});
