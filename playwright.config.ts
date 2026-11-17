import { execFileSync } from 'node:child_process';
import { defineConfig, devices } from '@playwright/test';

// Browsers are cached inside the repo (the home cache is not writable in the sandbox):
//   PLAYWRIGHT_BROWSERS_PATH=.cache/ms-playwright npx playwright install chromium webkit
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= new URL(
  './.cache/ms-playwright',
  import.meta.url,
).pathname;

// One server and database per browser, so tests in the two projects never see each other's data. The hosts differ
// (localhost, 127.0.0.1) so the two session cookies fit in one saved storage state (auth.setup.ts).
const SERVERS = {
  chromium: { host: 'localhost', port: 8788 },
  webkit: { host: '127.0.0.1', port: 8789 },
} as const;
const origin = ({ host, port }: { host: string; port: number }) => `https://${host}:${port}`;

/**
 * gst-libav's avdec_h264 aborts the WebKit process on some seeks: `gst_ffmpegviddec_video_frame`
 * asserts the decoded width matches the negotiated caps, and the web process bails out. The next
 * Playwright call then sees a closed page. openh264dec plays the same H.264 High stream. Rank
 * avdec_h264 unused only when that decoder is registered, so a host whose only H.264 decoder is
 * libav still plays.
 */
function webkitLaunchEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  let openh264 = false;
  try {
    execFileSync('gst-inspect-1.0', ['openh264dec'], { stdio: 'ignore' });
    openh264 = true;
  } catch {
    openh264 = false;
  }
  if (!openh264) return env;
  const extra = env['GST_PLUGIN_FEATURE_RANK'];
  env['GST_PLUGIN_FEATURE_RANK'] = extra ? `${extra},avdec_h264:NONE` : 'avdec_h264:NONE';
  return env;
}

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  // Two browsers, two wrangler servers, and playback tests that decode video in real time share one machine: more
  // workers than this makes the video stall and the pages slow, which shows up as timeouts, not as failures of the app.
  workers: process.env['E2E_WORKERS'] ? Number(process.env['E2E_WORKERS']) : 2,
  // A page that is loading its lazy chunks on a busy machine needs more than the 5 s default to show its heading.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env['CI'],
  // Never: a retry would hide exactly the flakiness the suite is gated on.
  retries: 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    // wrangler serves a self-signed certificate locally.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    // Entrance animations would otherwise be caught mid-fade by the contrast checks and the screenshots.
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/, use: { baseURL: origin(SERVERS.chromium) } },
    {
      name: 'chromium',
      // helpers/*.test.ts are vitest checks, not browser specs.
      testIgnore: [/auth\.setup\.ts/, /helpers\/.*\.test\.ts/],
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], baseURL: origin(SERVERS.chromium) },
    },
    {
      name: 'webkit',
      testIgnore: [/auth\.setup\.ts/, /helpers\/.*\.test\.ts/],
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Safari'],
        baseURL: origin(SERVERS.webkit),
        launchOptions: { env: webkitLaunchEnv() },
      },
    },
  ],
  // Started one after the other: the first builds the SPA, the second reuses that build.
  webServer: (['chromium', 'webkit'] as const).map((name, i) => ({
    command: 'node scripts/e2e-server.mjs',
    env: {
      E2E_PORT: String(SERVERS[name].port),
      E2E_HOST: SERVERS[name].host,
      E2E_SKIP_BUILD: i === 0 ? '0' : '1',
    },
    url: `${origin(SERVERS[name])}/`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: !process.env['CI'],
    timeout: 240_000,
    stdout: process.env['E2E_SERVER_LOGS'] ? ('pipe' as const) : ('ignore' as const),
    stderr: 'pipe' as const,
  })),
});
