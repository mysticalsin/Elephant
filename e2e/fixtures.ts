import { randomBytes } from 'node:crypto';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';

/** BOOTSTRAP_ADMIN_EMAIL of the e2e server (scripts/e2e-server.mjs): this address is created as an admin. */
export const ADMIN_EMAIL = 'admin@mantu.com';
/** Saved admin session, written by auth.setup.ts. */
export const ADMIN_STATE = 'e2e/.auth/admin.json';

const tag = () => randomBytes(4).toString('hex');
/** A fresh allowed-domain address: sign-in is limited to 5 codes per address. */
export const uniqueEmail = (prefix = 'member') => `${prefix}.${tag()}@mantu.com`;

interface OutboxMessage {
  to: string;
  subject: string;
  text: string;
  createdAt: number;
}

/** The newest sign-in code mailed to `email`, read from the dev outbox (e2e and development only). */
export async function readCode(request: APIRequestContext, email: string): Promise<string> {
  let code: string | undefined;
  await expect(async () => {
    const res = await request.get('/api/dev/outbox');
    expect(res.ok()).toBe(true);
    const messages = (await res.json()) as OutboxMessage[];
    const mail = messages.find((m) => m.to === email);
    code = mail ? /\b(\d{6})\b/.exec(mail.text)?.[1] : undefined;
    expect(code, `a code mailed to ${email}`).toBeDefined();
  }).toPass({ timeout: 10_000 });
  return code as string;
}

/** Signs in through the real UI: email, then the six code boxes (typed, which also exercises auto-advance). */
export async function signInThroughUi(page: Page, email: string, next?: string): Promise<void> {
  await page.goto(next ? `/sign-in?next=${encodeURIComponent(next)}` : '/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const code = await readCode(page.request, email);
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(code);
}

/**
 * Every test comes from its own network as far as the rate limiter can tell: it buckets sign-in codes
 * by CF-Connecting-IP (/24), which Cloudflare sets in production and a local dev server leaves to the client.
 * Without this, all tests share one bucket and the suite runs into the 20-codes-per-15-minutes limit.
 */
export const test = base.extend({
  // Playwright requires the destructuring pattern, even when no fixture is used.
  // eslint-disable-next-line no-empty-pattern
  extraHTTPHeaders: async ({}, use) => {
    const octet = () => 1 + Math.floor(Math.random() * 253);
    await use({ 'CF-Connecting-IP': `10.${octet()}.${octet()}.${octet()}` });
  },
});

export { expect };
