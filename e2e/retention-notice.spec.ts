import { mkdirSync } from 'node:fs';
import { ADMIN_STATE, expect, test } from './fixtures';

test.use({ storageState: ADMIN_STATE });

test('the retention tab states the daily purge and an empty run', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/admin/privacy-security?part=retention');
  await expect(
    page.getByText(
      'Buyer room data older than 90 days is purged by a daily scheduled job at 00:00 BRT (03:00 UTC).',
    ),
  ).toBeVisible();
  await expect(page.getByText('No retention run recorded yet.')).toBeVisible();
  await expect(page.getByText(/Not automated yet/)).toHaveCount(0);
  await expect(page.getByText(/cloudflare/i)).toHaveCount(0);

  const shoot = async (mode: 'light' | 'dark', width: number) => {
    await page.evaluate((value) => localStorage.setItem('vision-theme', value), mode);
    await page.emulateMedia({ colorScheme: mode });
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.reload();
    const recorded = page.getByText('No retention run recorded yet.');
    await expect(recorded).toBeVisible();
    await recorded.scrollIntoViewIfNeeded();
    if (process.env['QA_SHOTS'] === '1') {
      mkdirSync('/opt/cursor/artifacts', { recursive: true });
      await page.screenshot({ path: `/opt/cursor/artifacts/retention-${mode}-${width}.png` });
    }
    if (width === 375) {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }
  };
  await shoot('light', 1440);
  await shoot('dark', 1440);
  await shoot('light', 375);
});
