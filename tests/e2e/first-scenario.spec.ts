import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import en from '../../apps/web/messages/en.json' with { type: 'json' };
import pl from '../../apps/web/messages/pl.json' with { type: 'json' };
import { formatAmount, formatDay, formatMoney, formatNumber, formatPercent } from '../../apps/web/lib/format.js';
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
  const { codes } = messages;
  const amount = (value: string, asset = 'PLN') => formatAmount(value, asset, language);
  const unrecognized = codes.type.UNKNOWN + ' · P2P';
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
    await page.getByLabel(messages.setup.token, { exact: true }).fill(token);
    await page.getByLabel(messages.setup.name, { exact: true }).fill('Synthetic Owner');
    await page.getByLabel(messages.setup.email, { exact: true }).fill('finoryt-e2e-owner@example.test');
    await page.getByLabel(messages.setup.password, { exact: true }).fill('synthetic-only-owner-password');
    const form = page.locator('form').filter({ has: page.getByLabel(messages.setup.token, { exact: true }) });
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
    await page.getByRole('link', { name: messages.nav.accounts, exact: true }).click();
    await expect(page.getByRole('heading', { name: messages.accounts.title })).toBeVisible();
    await page.locator('select[name="source"]').selectOption('OKX_EU');
    await page.getByLabel(messages.accounts.label, { exact: true }).fill(accountLabel);
    const [created] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === api + '/accounts' && response.request().method() === 'POST',
      ),
      page.getByRole('button', { name: messages.accounts.add, exact: true }).click(),
    ]);
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const account = page.getByRole('article').filter({ hasText: accountLabel });
    await account.getByLabel('API key').fill('synthetic-first-scenario-key');
    await account.getByLabel('API secret').fill('synthetic-first-scenario-secret');
    await account.getByLabel('Passphrase').fill('synthetic-first-scenario-passphrase');
    await account.getByRole('button', { name: messages.accounts.saveKeys }).click();
    await expect(account.getByText(messages.accounts.readOnlyVerified, { exact: false })).toBeVisible();

    const autoSync = account.getByRole('checkbox');
    await expect(autoSync).toBeChecked();
    await autoSync.click();
    await expect(account.getByText(messages.accounts.autoSyncOff, { exact: true })).toBeVisible();
    await autoSync.click();
    await expect(autoSync).toBeChecked();

    const syncButton = account.getByRole('button', { name: messages.accounts.sync, exact: true });
    const lastRun = account.getByRole('listitem').first();
    const run = (status: keyof typeof codes.run, added: number) =>
      codes.run[status] + ' · ' + messages.accounts.added.replace('{count}', String(added));
    const first = await sync(page, syncButton, id, 'PARTIAL');
    expect(first.stats).toMatchObject({
      rawFetched: 6,
      rawInserted: 6,
      rawDuplicates: 0,
      eventsInserted: 5,
      needsReview: 1,
    });
    expect(first.stats.issues).toEqual({ 'spot-fills: missing fillSz': 1 });
    await expect(lastRun).toContainText(run('PARTIAL', 6));

    const second = await sync(page, syncButton, id, 'SUCCEEDED');
    expect(second.stats).toMatchObject({
      rawFetched: 1,
      rawInserted: 0,
      rawDuplicates: 1,
      eventsInserted: 0,
      eventsExisting: 1,
    });
    await expect(lastRun).toContainText(run('SUCCEEDED', 0));
    await account.getByText(messages.accounts.coverage, { exact: true }).click();
    const fills = account.getByRole('listitem').filter({ hasText: 'spot-fills' });
    await expect(fills).toContainText(messages.accounts.records.replace('{count}', '3'));
    await expect(fills).toContainText(formatDay('2025-03-10', language));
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
    await expect(page.getByRole('heading', { name: unrecognized })).toBeVisible();
    await page.goto(home);

    await page.getByRole('link', { name: messages.nav.operations, exact: true }).click();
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
    await page.getByRole('link').filter({ hasText: codes.kind.VC_BUY }).click();
    await page.getByText(messages.detail.raw + ' (1)', { exact: true }).click();
    await expect(page.getByText('spot-fills · synthetic-buy', { exact: false })).toBeVisible();
    await expect(page.getByText(/20250307\/A\/NBP\/SYN, 2025-03-07/).first()).toBeVisible();

    await page.getByRole('link', { name: '← ' + messages.detail.back, exact: true }).click();
    await page.getByRole('link').filter({ hasText: codes.kind.VC_SELL }).click();
    await page.getByText(messages.detail.raw + ' (1)', { exact: true }).click();
    await expect(page.getByText('spot-fills · synthetic-sell', { exact: false })).toBeVisible();
    await expect(page.getByText(/20250310\/A\/NBP\/SYN, 2025-03-10/).first()).toBeVisible();

    await page.getByRole('link', { name: '← ' + messages.detail.back, exact: true }).click();
    await page.getByRole('link').filter({ hasText: codes.kind.OWN_TRANSFER }).click();
    await expect(page.getByRole('heading', { name: codes.type.TRANSFER_IN })).toBeVisible();
    await page.getByText(messages.detail.raw + ' (1)', { exact: true }).click();
    await expect(page.getByText('deposits · synthetic-deposit', { exact: false })).toBeVisible();
    await expect(page.getByText(messages.detail.noConversion, { exact: true })).toBeVisible();
  });

  await test.step('resolve the review in the browser and recalculate', async () => {
    await page.goto(home);
    await page.getByRole('link', { name: messages.summary.openReview + ' →', exact: true }).click();
    await expect(page.getByRole('heading', { name: messages.review.title })).toBeVisible();
    const review = page.getByRole('article').filter({ hasText: unrecognized });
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
    const decided = page.getByRole('listitem').filter({ hasText: messages.detail.current });
    await expect(decided).toContainText(codes.kind.MANUAL_ADJUSTMENT);
    await expect(decided).toContainText(codes.status.MANUAL);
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
    const current = page.getByRole('listitem').filter({ hasText: messages.detail.current });
    await expect(current).toContainText(codes.amount.VC_ACQUISITION_COST + amount('18.25'));
    await expect(current).toContainText(codes.amount.VC_DISPOSAL_COST + amount('1.75'));
    await page.goto(home);
    await expect(page.getByText(messages.summary.stale, { exact: true })).toBeVisible();
    expect((await calculate(page, messages.summary.recalculate)).result.fields).toEqual(finalFields);
  });

  await test.step('keep the 2026 report provisional and show that a rate is missing', async () => {
    await page.goto('/operations/new');
    await expect(page.getByRole('heading', { name: messages.manual.title })).toBeVisible();
    await page.getByLabel(messages.manual.date).fill('2026-03-10T12:00');
    await page.getByLabel(messages.manual.amount, { exact: true }).fill('10.00');
    await page.getByLabel(messages.manual.currency).fill('USD');
    await page.getByLabel(messages.manual.reason, { exact: true }).fill('Synthetic cost with no USD exchange rate.');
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

  await test.step('import an XLSX wallet and inspect expenses and a scenario', async () => {
    const t = messages.finance;
    await page.goto('/accounts');
    await page.locator('select[name="source"]').selectOption('MBANK');
    await page.getByLabel(messages.accounts.label, { exact: true }).fill('Test bank');
    await page.getByRole('button', { name: messages.accounts.add, exact: true }).click();
    const card = page.getByRole('article').filter({ hasText: 'Test bank' });
    await card.getByText(t.upload, { exact: true }).click();
    await card.locator('input[type=file]').setInputFiles('tests/fixtures/synthetic/wallet.xlsx');
    await card.getByRole('button', { name: t.preview }).click();
    await card.getByRole('button', { name: t.confirm }).click();
    await expect(card.getByRole('status')).toContainText(t.done);
    await page.locator('select[name="source"]').selectOption('TRADING_212');
    await page.getByLabel(messages.accounts.label, { exact: true }).fill('Test broker');
    await page.getByRole('button', { name: messages.accounts.add, exact: true }).click();
    const broker = page.getByRole('article').filter({ hasText: 'Test broker' });
    await broker.getByLabel('API key').fill('synthetic-read-key');
    await broker.getByLabel('API secret').fill('synthetic-read-secret');
    await broker.getByRole('button', { name: messages.accounts.saveKeys }).click();
    await broker.getByRole('button', { name: t.positions }).click();
    await expect(broker.getByText(formatNumber('0.5', language) + ' × SYNTH')).toBeVisible();
    page.once('dialog', (d) => d.accept());
    await broker.getByRole('button', { name: t.fills }).click();
    await expect(broker.getByRole('status').filter({ hasText: t.skipped.replace('{count}', '0') })).toBeVisible();
    for(const source of ['REVOLUT','ZEN']){
      await page.locator('select[name="source"]').selectOption(source);
      await page.getByLabel(messages.accounts.label, { exact: true }).fill('Import '+source);
      await page.getByRole('button',{name:messages.accounts.add,exact:true}).click();
      const item=page.getByRole('article').filter({hasText:'Import '+source});
      await item.getByText(t.upload,{exact:true}).click();
      await item.locator('input[type=file]').setInputFiles('tests/fixtures/synthetic/exports/'+source.toLowerCase()+'.csv');
      await item.getByRole('button',{name:t.preview}).click();
      await item.getByRole('button',{name:t.confirm}).click();
      await expect(item.getByRole('status')).toContainText(t.done);
    }
    for(const [item,file] of [[card,'reconcile-bank.csv'],[broker,'reconcile-broker.csv']] as const){
      if(!await item.locator('input[type=file]').isVisible())await item.getByText(t.upload,{exact:true}).click();
      await item.locator('input[type=file]').setInputFiles('tests/fixtures/synthetic/'+file);
      await item.getByRole('button',{name:t.preview}).click();
      await item.getByRole('button',{name:t.confirm}).click();
      await expect(item.getByRole('status').filter({hasText:t.done})).toBeVisible();
    }
    await page.goto('/finance');
    await page.locator('input[type=month]').fill('2026-03');
    await expect(page.getByText(amount('2011'), { exact: true }).first()).toBeVisible();
    await expect(page.getByText(amount('0.5', 'ETF:SYNTH'), { exact: true })).toBeVisible();
    await page.locator('input[name=question]').fill(t.expenses);
    await page.getByRole('button', { name: t.send, exact: true }).click();
    await expect(page.getByText(t.expenses+' (2)', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: t.plans }).click();
    await page.locator('input[name=monthlyIncome]').fill('1000');
    await page.getByRole('button', { name: t.project }).click();
    await expect(page.getByText('2026-04', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: t.activity }).click();
    await expect(page.getByText('Synthetic purchase')).toBeVisible();
    await expect(page.getByText(t.pairAUTO)).toHaveCount(2);
    await page.getByText('Transfer to wallet',{exact:true}).click();
    await page.getByRole('button',{name:t.pairYes}).click();
    await expect(page.getByText(t.pairCONFIRMED)).toHaveCount(2);
    await page.getByRole('button',{name:t.pairNo}).click();
    await expect(page.locator('details[open]').getByText(t.pairRejected,{exact:false})).toBeVisible();
    await page.locator('input[type=month]').fill('2026-04');
    await page.getByRole('button',{name:t.reconcile,exact:true}).click();
    const group=(name:string)=>page.getByRole('article').filter({hasText:name});
    const dup=group(t.groupDUPLICATE), split=group(t.groupSPLIT);
    await expect(group(t.groupFX)).toContainText(formatNumber('3.85', language) + ' PLN');
    await dup.getByRole('button',{name:t.keep}).first().click();
    await expect(dup).toContainText(t.excluded);
    await split.getByRole('button',{name:t.groupYes}).click();
    await expect(split).toContainText(t.matchCONFIRMED);
    await dup.getByRole('button',{name:t.unlink}).click();
    await expect(dup).toContainText(t.matchREJECTED);
    await page.getByRole('button',{name:t.activity,exact:true}).click();
    await expect(page.getByText('Stock split',{exact:true})).toBeVisible();
  });

  await test.step('save a scenario, check stated balances and value the portfolio', async () => {
    const { finance, scenarios, balances, portfolio } = messages;
    const money = (value: string, signed = false) => formatMoney(value, 'PLN', language, signed);
    const button = (name: string) => page.getByRole('button', { name, exact: true });

    await button(finance.plans).click();
    await page.locator('input[name=monthlyIncome]').fill('1000');
    await button(finance.project).click();
    await page.locator('input[name=scenarioName]').fill('Synthetic half-year');
    await button(scenarios.save).click();
    const scenario = page.getByRole('article').filter({ hasText: 'Synthetic half-year' });
    await expect(scenario).toContainText(scenarios.result.replace('{month}', '2026-10'));
    await page.reload();
    await page.locator('input[type=month]').fill('2026-04');
    await button(finance.plans).click();
    await expect(scenario).toContainText(scenarios.result.replace('{month}', '2026-10'));

    // The two payments left apart above are one payment: the balance stated by the bank shows it.
    await button(finance.reconcile).click();
    await page.getByText(balances.add, { exact: true }).click();
    for (const [date, balance] of [['2026-03-31', '4000'], ['2026-04-30', '3836,40']] as const) {
      await page.locator('select[name=accountId]').selectOption({ label: 'Test bank' });
      await page.locator('input[name=date]').fill(date);
      await page.locator('input[name=balance]').fill(balance);
      await button(balances.save).click();
      await expect(page.getByRole('listitem').filter({ hasText: formatDay(date, language) }).first()).toBeVisible();
    }
    const difference = page.getByRole('listitem').filter({ hasText: balances.difference });
    await expect(difference).toContainText(money('47.6', true));
    await expect(difference).toContainText('Demo payment');
    await expect(difference).toContainText('Demo second reference');

    // 0.007 BTC at 15000 EUR and the NBP rate 4.25, two shares at 80 PLN, half a fund unit at 20 EUR.
    await button(finance.portfolio).click();
    await button(portfolio.update).click();
    await expect(page.getByRole('status').filter({ hasText: portfolio.updated.replace('{count}', '') })).toBeVisible();
    // The table under the chart repeats these amounts, so look at the holding and at the headline themselves.
    const [holding, headline] = [page.locator('b'), page.locator('p')];
    await expect(holding.filter({ hasText: money('446.25') })).toBeVisible();
    await expect(headline.filter({ hasText: money('648.75') })).toBeVisible();
    // Bitcoin: 199 EUR received for 102 EUR paid. Shares: 159 PLN received and 160 PLN left for 242 PLN paid.
    await expect(page.getByRole('row').filter({ hasText: portfolio.periods.ALL })).toContainText(money('489.25', true));
    await expect(page.getByRole('row').filter({ hasText: portfolio.periods.MONTH })).toContainText(
      formatPercent('10.54', language),
    );
    await expect(page.getByRole('slider', { name: portfolio.chart })).toBeVisible();
    await page.getByText(portfolio.prices, { exact: true }).click();
    await page.locator('select[name=asset]').selectOption('STOCK:XYZ');
    await page.locator('input[name=date]').fill('2026-04-30');
    await page.locator('input[name=price]').fill('100');
    await button(portfolio.savePrice).click();
    await expect(page.getByRole('status').filter({ hasText: portfolio.saved })).toBeVisible();
    await expect(headline.filter({ hasText: money('688.75') })).toBeVisible();
  });
});
