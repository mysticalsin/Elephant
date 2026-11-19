import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN_STATE, expect, test } from './fixtures';
import { isolatedClientIp } from './helpers/client-ip';
import { seedPublishedVideo } from './helpers/seed';

// Review screenshots of the admin portal. Not part of the normal run:
//   SCREENSHOTS=1 npm run e2e -- screenshots-admin --project=chromium
const OUT = 'apps/web/screenshots/task-23';
test.skip(!process.env['SCREENSHOTS'], 'set SCREENSHOTS=1 to refresh the review screenshots');
mkdirSync(OUT, { recursive: true });

const DESKTOP = { width: 1440, height: 900 };
const MAX_BYTES = 150_000;

test.use({ storageState: ADMIN_STATE, colorScheme: 'light', viewport: DESKTOP });
test.describe.configure({ mode: 'serial' });

/** JPEG, the highest quality that stays under 150 KB. "Full page" grows the viewport to the page (capped). */
async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForLoadState('networkidle');
  if (fullPage) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: DESKTOP.width, height: Math.min(height, 1700) });
  }
  await page.waitForTimeout(300);
  for (const quality of [84, 76, 68, 60, 52, 44, 36]) {
    const buffer = await page.screenshot({ type: 'jpeg', quality });
    if (buffer.byteLength < MAX_BYTES || quality === 36) {
      await page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality });
      expect(buffer.byteLength, `${name} size`).toBeLessThan(MAX_BYTES);
      break;
    }
  }
  if (fullPage) await page.setViewportSize(DESKTOP);
}

let admin: APIRequestContext;
const ids = { published: '', anonymised: '', review: '', queued: '' };

test.beforeAll(async ({ playwright, baseURL }) => {
  test.setTimeout(300_000);
  admin = await playwright.request.newContext({
    baseURL: baseURL ?? '',
    ignoreHTTPSErrors: true,
    storageState: ADMIN_STATE,
    extraHTTPHeaders: {
      'X-Vision-Request': '1',
      Origin: baseURL ?? '',
      'CF-Connecting-IP': isolatedClientIp(),
    },
  });
  ids.published = await seedPublishedVideo(admin, {
    title: 'How ACME automated invoice matching',
    section: 'customers',
    language: 'en',
  });
  ids.anonymised = await seedPublishedVideo(admin, {
    title: 'Supplier onboarding in two weeks',
    section: 'anonymised',
    language: 'en',
  });
  ids.review = await seedPublishedVideo(admin, {
    title: 'Warehouse automation: lessons from the first year',
    section: 'anonymised',
    publish: false,
  });
  ids.queued = await seedPublishedVideo(admin, {
    title: 'Cloud migration playbook, explained',
    section: 'anonymised',
    publish: false,
  });
});
test.afterAll(async () => {
  await admin.dispose();
});

test('upload in progress', async ({ page }) => {
  test.setTimeout(180_000);
  // Three parts (140 MiB); the last one is held back so the screenshot catches the upload part-way.
  await page.route('**/api/admin/uploads/*/parts/3', () => new Promise(() => undefined));
  await page.goto('/admin/upload');
  // A buffer over 50 MB cannot be passed to the browser: write it to a file instead.
  const dir = mkdtempSync(join(tmpdir(), 'vision-upload-'));
  const file = join(dir, 'Customer story, Q4 launch.mp4');
  writeFileSync(file, Buffer.alloc(140 * 1024 * 1024, 1));
  await page.locator('input[type=file]').setInputFiles(file);
  const card = page.getByRole('listitem').filter({ hasText: 'Customer story, Q4 launch.mp4' });
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^(6\d|7\d)$/, {
    timeout: 60_000,
  });
  await expect(card.getByRole('button', { name: /^Pause/ })).toBeVisible();
  await shot(page, 'upload-in-progress');
  await card.getByRole('button', { name: /^Cancel/ }).click();
  rmSync(dir, { recursive: true, force: true });
});

test('videos list with states', async ({ page }) => {
  // The fake pipeline finishes at once, so a processing and a failed row are added to the real list for the picture.
  await page.route('**/api/admin/videos?*', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { items: Record<string, unknown>[]; nextCursor: null };
    const now = Date.now();
    const base = { description: null, section: null, publishedVersionId: null, publishedAt: null };
    body.items.unshift(
      {
        ...base,
        id: '01JDEMO00000000000000PROC0',
        title: 'Quarterly results, executive cut',
        status: 'processing',
        currentVersionId: '01JDEMO00000000000000PROV0',
        createdAt: now - 120_000,
        updatedAt: now,
        currentVersion: { number: 1, status: 'processing', error: null },
        pendingDetections: 0,
      },
      {
        ...base,
        id: '01JDEMO00000000000000FAIL0',
        title: 'Customer panel recording',
        status: 'processing',
        currentVersionId: '01JDEMO00000000000000FAIV0',
        createdAt: now - 3_600_000,
        updatedAt: now,
        currentVersion: {
          number: 1,
          status: 'failed',
          error: 'The video has no audio track Vision can read.',
        },
        pendingDetections: 0,
      },
    );
    await route.fulfill({ response, json: body });
  });
  await page.goto('/admin/videos');
  await expect(
    page.getByRole('heading', { name: 'Quarterly results, executive cut' }),
  ).toBeVisible();
  await expect(page.getByText('Processing', { exact: true }).first()).toBeVisible();
  await shot(page, 'videos-list-states', true);
});

test('review screen with detections', async ({ page }) => {
  await page.goto(`/admin/review/${ids.review}`);
  const detection = page.getByTestId('detection').first();
  await expect(detection.getByRole('img').first()).toBeVisible();
  await expect
    .poll(() =>
      detection
        .getByRole('img')
        .first()
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    )
    .toBe(true);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await shot(page, 'review-detections', true);
});

test('confirm customer dialog', async ({ page }) => {
  await page.goto(`/admin/review/${ids.review}`);
  await page
    .getByTestId('detection')
    .first()
    .getByRole('button', { name: /^Confirm customer/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Confirm customer' });
  await dialog.getByRole('radio', { name: 'A new customer' }).check();
  await expect(dialog.getByLabel('Customer name')).toBeVisible();
  await shot(page, 'confirm-customer-dialog');
});

test('publish panel blocked, then ready', async ({ page }) => {
  await page.goto(`/admin/review/${ids.queued}`);
  await expect(page.getByTestId('detection').first()).toBeVisible();
  await page.getByRole('radio', { name: /^Anonymised/ }).check();
  await expect(page.getByText('Not ready to publish')).toBeVisible();
  const panel = page.getByRole('region', { name: 'Publish' });
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'publish-blocked');

  // Decide every detection, then the panel is ready.
  const review = (await (await admin.get(`/api/admin/videos/${ids.queued}/review`)).json()) as {
    detections: { id: string }[];
  };
  for (const d of review.detections) {
    await admin.post(`/api/admin/detections/${d.id}/resolve`, {
      data: { action: 'dismiss', reason: 'A partner company, not a customer.' },
    });
  }
  await page.reload();
  await page.getByRole('radio', { name: /^Anonymised/ }).check();
  await page.getByRole('checkbox', { name: 'I confirm this video names no customer' }).check();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'publish-ready');
});

test('video edit', async ({ page }) => {
  await page.goto(`/admin/videos/${ids.published}`);
  await expect(page.getByRole('heading', { name: 'Source files' })).toBeVisible();
  await shot(page, 'video-edit', true);
});

test('dashboard', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Recent activity' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Needs review/ })).toContainText(/\d/);
  await shot(page, 'dashboard', true);
});
