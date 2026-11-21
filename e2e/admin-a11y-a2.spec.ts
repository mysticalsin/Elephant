import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { ADMIN_STATE, expect, test } from './fixtures';

test.use({ storageState: ADMIN_STATE });

/** Page overflow: the document itself, not a region inside it. */
const pageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('the audit log does not widen the page at 320 or 640', async ({
  page,
  playwright,
  baseURL,
}) => {
  const api = await playwright.request.newContext({
    baseURL: baseURL ?? '',
    ignoreHTTPSErrors: true,
    storageState: ADMIN_STATE,
    extraHTTPHeaders: {
      'X-Vision-Request': '1',
      Origin: baseURL ?? '',
      'CF-Connecting-IP': '10.248.248.1',
    },
  });
  try {
    const domain = `a2${randomBytes(3).toString('hex')}.invalid`;
    const created = await api.post('/api/admin/allowed-domains', { data: { domain } });
    expect(created.status(), await created.text()).toBe(201);
  } finally {
    await api.dispose();
  }

  for (const width of [320, 640]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/admin/audit');
    await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    const scroller = page.getByRole('region', { name: 'Audit entries' });
    await expect(scroller).toBeVisible();
    // The table stays wider than the viewport; only its scroller may scroll.
    const inner = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(inner, `scroller at ${width}`).toBeGreaterThan(1);
    const overflow = await pageOverflow(page);
    expect(overflow, `document at ${width}`).toBeLessThanOrEqual(1);
  }
});

// The 320px analytics overflow is handled in PR #72 (fix/ux-polish-sweep11).
// This assertion is a real test so a run on main can show the failure; mark it
// test.fixme only after that failure is confirmed. analytics.tsx is not edited here.
test('admin analytics does not widen the page at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/admin/analytics');
  await expect(page.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();
  await expect(page.getByText('Published videos')).toBeVisible();
  const overflow = await pageOverflow(page);
  expect(overflow).toBeLessThanOrEqual(1);
});
