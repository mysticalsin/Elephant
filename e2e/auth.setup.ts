import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test as setup } from '@playwright/test';
import { ADMIN_EMAIL, ADMIN_STATE, readCode } from './fixtures';

// Signs in the bootstrap admin once (this setup project runs once; chromium and webkit both reuse the saved
// session) through the API.
// Sign-in codes are limited per address, so admin tests reuse this session instead of signing in again.
setup('sign in as admin', async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext({
    baseURL: baseURL ?? '',
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: {
      'X-Vision-Request': '1',
      Origin: baseURL ?? '',
      'CF-Connecting-IP': '10.250.250.1',
    },
  });
  const asked = await request.post('/api/auth/otp/request', { data: { email: ADMIN_EMAIL } });
  expect(asked.status()).toBe(202);
  const code = await readCode(request, ADMIN_EMAIL);
  const verified = await request.post('/api/auth/otp/verify', {
    data: { email: ADMIN_EMAIL, code },
  });
  expect(verified.ok()).toBe(true);
  mkdirSync(dirname(ADMIN_STATE), { recursive: true });
  await request.storageState({ path: ADMIN_STATE });
  await request.dispose();
});
