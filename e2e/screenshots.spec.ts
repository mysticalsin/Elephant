import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { ADMIN_STATE, expect, signInThroughUi, test, uniqueEmail } from './fixtures';

// Review screenshots of the foundation UI. Not part of the normal run:
//   SCREENSHOTS=1 npm run e2e -- screenshots --project=chromium
const OUT = 'apps/web/screenshots/task-18';
test.skip(!process.env['SCREENSHOTS'], 'set SCREENSHOTS=1 to refresh the review screenshots');
mkdirSync(OUT, { recursive: true });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 86 });

test.describe('sign-in', () => {
  for (const [label, size] of [
    ['desktop', DESKTOP],
    ['mobile', MOBILE],
  ] as const) {
    test(`sign-in ${label}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/sign-in');
      await expect(page.getByRole('heading', { name: 'Sign in to Vision' })).toBeVisible();
      await shot(page, `sign-in-email-${label}`);

      await page.getByLabel('Work email').fill(uniqueEmail());
      await page.getByRole('button', { name: 'Send code' }).click();
      await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
      await page.getByLabel('Digit 1 of 6').click();
      await page.keyboard.type('4829');
      await page.waitForTimeout(150); // let the focus ring settle
      await shot(page, `sign-in-code-${label}`);
    });
  }
});

test.describe('shell', () => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const [label, size] of [
      ['desktop', DESKTOP],
      ['mobile', MOBILE],
    ] as const) {
      test(`shell ${scheme} ${label}`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({
          baseURL: baseURL ?? '',
          storageState: ADMIN_STATE,
          colorScheme: scheme,
          reducedMotion: 'reduce',
          viewport: size,
          ignoreHTTPSErrors: true,
        });
        const page = await context.newPage();
        await page.goto('/');
        await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
        await shot(page, `shell-${scheme}-${label}`);
        if (label === 'mobile' && scheme === 'light') {
          await page.getByRole('button', { name: 'Open navigation' }).click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await shot(page, 'shell-light-mobile-nav');
        }
        if (label === 'desktop' && scheme === 'dark') {
          await page.getByRole('button', { name: /Account menu/ }).click();
          await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
          await shot(page, 'shell-dark-desktop-menu');
        }
        await context.close();
      });
    }
  }
});

test('member shell', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await signInThroughUi(page, uniqueEmail());
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  await shot(page, 'shell-member-light-desktop');
});
