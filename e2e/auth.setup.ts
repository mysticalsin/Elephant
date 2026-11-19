import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test as setup } from '@playwright/test';
import { ADMIN_EMAIL, ADMIN_STATE, readCode } from './fixtures';
import { isolatedClientIp } from './helpers/client-ip';

type Cookies = Awaited<
  ReturnType<import('@playwright/test').APIRequestContext['storageState']>
>['cookies'];

// Signs in the bootstrap admin once on each server (one per browser project, each with its own database) through the
// API, and saves both sessions in one storage state: the servers have different host names, so their cookies sit
// side by side and each browser sends the one for the server it talks to.
// Sign-in codes are limited per address, so admin tests reuse this session instead of signing in again.
setup('sign in as admin', async ({ playwright }, testInfo) => {
  const origins = new Set(
    testInfo.config.projects.flatMap((p) => (p.use.baseURL ? [p.use.baseURL] : [])),
  );
  const cookies: Cookies = [];
  for (const baseURL of origins) {
    const request = await playwright.request.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      extraHTTPHeaders: {
        'X-Vision-Request': '1',
        Origin: baseURL,
        'CF-Connecting-IP': isolatedClientIp(baseURL),
      },
    });
    const since = Date.now();
    const asked = await request.post('/api/auth/otp/request', { data: { email: ADMIN_EMAIL } });
    expect(asked.status(), `sign-in request to ${baseURL}`).toBe(202);
    const code = await readCode(request, ADMIN_EMAIL, since);
    const verified = await request.post('/api/auth/otp/verify', {
      data: { email: ADMIN_EMAIL, code },
    });
    expect(verified.ok(), `sign-in verification at ${baseURL}`).toBe(true);
    cookies.push(...(await request.storageState()).cookies);
    await request.dispose();
  }
  mkdirSync(dirname(ADMIN_STATE), { recursive: true });
  writeFileSync(ADMIN_STATE, JSON.stringify({ cookies, origins: [] }));
});
