import { randomBytes } from 'node:crypto';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';

/** BOOTSTRAP_ADMIN_EMAIL of the e2e server (scripts/e2e-server.mjs): this address is created as an admin. */
export const ADMIN_EMAIL = 'admin@mantu.com';
/** Saved admin session, written by auth.setup.ts. */
export const ADMIN_STATE = 'e2e/.auth/admin.json';

const tag = () => randomBytes(4).toString('hex');
/** A fresh allowed-domain address: sign-in is limited to 5 codes per address. */
export const uniqueEmail = (prefix = 'member') => `${prefix}.${tag()}@mantu.com`;

export interface OutboxMessage {
  to: string;
  subject: string;
  text: string;
  createdAt: number;
}

/** The paragraph of its own that holds a sign-in code in the staff and viewer emails (never a number in a title). */
const CODE_LINE = /^(\d{6})$/m;

/**
 * The newest message mailed to exactly `email` since `since` (epoch ms, captured just before the action that sends it)
 * that satisfies `accept`, read from the dev outbox (e2e and development only). The server filters by address and time,
 * so the answer never depends on how many other messages parallel tests have queued, and a message from an earlier
 * request is never mistaken for this one. Polls until one arrives.
 */
export async function readMail(
  request: APIRequestContext,
  email: string,
  since: number,
  accept: (message: OutboxMessage) => boolean = () => true,
): Promise<OutboxMessage> {
  let mail: OutboxMessage | undefined;
  await expect(async () => {
    const res = await request.get(`/api/dev/outbox?to=${encodeURIComponent(email)}&since=${since}`);
    expect(res.ok(), `dev outbox answered ${res.status()}`).toBe(true);
    mail = ((await res.json()) as OutboxMessage[]).find(accept);
    expect(mail, `a matching message mailed to ${email} since ${since}`).toBeDefined();
  }).toPass({ timeout: 15_000, intervals: [100, 250, 500, 1000] });
  return mail as OutboxMessage;
}

/** The six-digit sign-in code in the newest code email to `email` since `since` (see readMail). */
export async function readCode(
  request: APIRequestContext,
  email: string,
  since: number,
): Promise<string> {
  const { text } = await readMail(request, email, since, (m) => CODE_LINE.test(m.text));
  return CODE_LINE.exec(text)?.[1] as string;
}

/**
 * A toast's visible text. Radix mirrors every toast into a hidden live region, so a bare getByText finds the message
 * twice; the notifications region holds the one on screen.
 */
export const toastText = (page: Page, text: string | RegExp) =>
  page.getByRole('region', { name: /^Notifications/ }).getByText(text);

/** Signs in through the real UI: email, then the six code boxes (typed, which also exercises auto-advance). */
export async function signInThroughUi(page: Page, email: string, next?: string): Promise<void> {
  // A second sign-in on top of a live staff session rotates it and logs the other tab out: members always
  // sign in from an isolated context with empty storage state.
  const held = (await page.context().cookies()).some((c) => c.name === '__Host-vision_session');
  expect(held, 'signInThroughUi needs a context with an empty storageState').toBe(false);
  await page.goto(next ? `/sign-in?next=${encodeURIComponent(next)}` : '/sign-in');
  await page.getByLabel('Work email').fill(email);
  const since = Date.now();
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const code = await readCode(page.request, email, since);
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
