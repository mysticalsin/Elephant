import { expect, test } from '@playwright/test';

test('a missing script is a 404, and an app address is still the page', async ({ request }) => {
  const missing = await request.get('/assets/missing.js');
  expect(missing.status()).toBe(404);
  expect(missing.headers()['cache-control']).toContain('no-store');
  const body = await missing.text();
  expect(body).not.toContain('<html');
  expect(body.toLowerCase()).not.toContain('vision');

  const page = await request.get('/sign-in');
  expect(page.status()).toBe(200);
  expect(page.headers()['content-type'] ?? '').toContain('text/html');
  expect(await page.text()).toContain('Vision');
});
