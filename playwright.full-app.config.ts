import { defineConfig, devices } from '@playwright/test';

// Same browser cache as playwright.config.ts. Set before Playwright resolves its default cache.
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= new URL(
  './.cache/ms-playwright',
  import.meta.url,
).pathname;

const baseURL = 'https://localhost:8788';

/**
 * Headed full-app projects. The server is started by scripts/full-app-e2e.mjs, one fresh database
 * per browser, so this config does not start wrangler itself.
 */
export default defineConfig({
  testDir: './e2e/full-app',
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  retries: 0,
  reporter: [['list'], ['./e2e/full-app/known-fail-summary.mjs']],
  outputDir: 'test-results/full-app',
  use: {
    baseURL,
    headless: false,
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
