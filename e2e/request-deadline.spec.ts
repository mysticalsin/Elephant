import { ADMIN_STATE, expect, test } from './fixtures';

// A JSON call that never returns has to become the alert these pages already show.
// Without a deadline, sign-in stays on "Loading" and analytics stays on skeleton tiles.
const hang = () => new Promise<void>(() => undefined);

test.describe('hung /api/public/meta', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('sign-in shows the unavailable alert and Retry', async ({ page }) => {
    test.setTimeout(90_000);
    await page.route(/\/api\/public\/meta(?:\?|$)/, hang);
    await page.goto('/sign-in');
    const alert = page.getByRole('alert').filter({ hasText: 'Sign-in unavailable' });
    await expect(alert).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(page.getByText('Loading', { exact: true })).toHaveCount(0);
  });
});

test.describe('hung analytics', () => {
  test.use({ storageState: ADMIN_STATE });

  test('analytics replaces the skeleton tiles with its alert and Try again', async ({ page }) => {
    test.setTimeout(90_000);
    await page.route(/\/api\/admin\/analytics(?:\?|$)/, hang);
    await page.goto('/admin/analytics');
    const alert = page.getByRole('alert').filter({ hasText: 'Analytics could not be loaded' });
    await expect(alert).toBeVisible({ timeout: 30_000 });
    await expect(alert).toContainText('Could not reach Vision');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('Loading analytics')).toHaveCount(0);
  });
});
