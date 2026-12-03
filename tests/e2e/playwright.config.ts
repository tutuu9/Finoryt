import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  workers: 1,
  timeout: 120_000,
  reporter: 'line',
  use: {
    baseURL: process.env.FINORYT_E2E_BASE_URL,
    browserName: 'chromium',
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
  },
  projects: [
    { name: 'pl', use: { locale: 'pl-PL' } },
    { name: 'en', use: { locale: 'en-US' } },
  ],
});
