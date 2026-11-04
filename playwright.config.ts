import { defineConfig, devices } from '@playwright/test';

// Browsers are cached inside the repo (the home cache is not writable in the sandbox):
//   PLAYWRIGHT_BROWSERS_PATH=.cache/ms-playwright npx playwright install chromium webkit
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= new URL(
  './.cache/ms-playwright',
  import.meta.url,
).pathname;

const PORT = 8788;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `https://localhost:${PORT}`,
    // wrangler serves a self-signed certificate locally.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    // Entrance animations would otherwise be caught mid-fade by the contrast checks and the screenshots.
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      testIgnore: /auth\.setup\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'webkit',
      testIgnore: /auth\.setup\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: {
    command: 'node scripts/e2e-server.mjs',
    url: `https://localhost:${PORT}/`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: !process.env['CI'],
    timeout: 240_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
