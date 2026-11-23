import { type APIRequestContext, type Page } from '@playwright/test';
import { ADMIN_STATE, expect, readCode, signInNewMember, test, uniqueEmail } from './fixtures';
import { seedPublishedVideo, uniqueTitle } from './helpers/seed';

// A fresh viewer writes nothing the room would keep until they click Allow. No, thanks and Withdraw
// remove what was kept. The privacy notice already says this; this file is the end-to-end check.
test.describe.configure({ mode: 'serial' });

let admin: APIRequestContext;
let owner: APIRequestContext;
let baseURL = '';
let videoId = '';
const title = uniqueTitle('Storage before Allow');

test.beforeAll(async ({ playwright, baseURL: base }) => {
  test.setTimeout(300_000);
  baseURL = base ?? '';
  admin = await playwright.request.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    storageState: ADMIN_STATE,
    extraHTTPHeaders: {
      'X-Vision-Request': '1',
      Origin: baseURL,
      'CF-Connecting-IP': '10.250.249.9',
    },
  });
  owner = (await signInNewMember(playwright, baseURL, 'storage-sender')).context;
  videoId = await seedPublishedVideo(admin, { title, section: 'customers' });
});

test.afterAll(async () => {
  await owner.dispose();
  await admin.dispose();
});

async function createShare(): Promise<{ token: string; invited: string }> {
  const invited = uniqueEmail('customer');
  const res = await owner.post('/api/shares', {
    data: {
      videoIds: [videoId],
      recipients: [invited],
      title: uniqueTitle('Storage share'),
      message: 'Two minutes on how the work was delivered.',
      expiry: { kind: 'days', days: 30 },
      watermark: true,
      acknowledgeNamedCustomers: true,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as { url: string };
  return { token: body.url.split('/s/')[1] ?? '', invited };
}

async function requestCode(page: Page, email: string): Promise<string> {
  await page.getByLabel('Email address').fill(email);
  const since = Date.now();
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  return readCode(page.request, email, since);
}

async function typeCode(page: Page, code: string) {
  await page.getByLabel('Digit 1 of 6').click();
  await page.keyboard.type(code);
}

async function enterRoom(page: Page, token: string, email: string) {
  await page.goto(`/s/${token}`);
  await typeCode(page, await requestCode(page, email));
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole('group', { name: /video player/i })).toBeVisible();
}

/** `vision.watched` in this tab, and every localStorage key that starts with `vision.`. */
async function viewerStorage(page: Page) {
  return page.evaluate(() => ({
    watched: sessionStorage.getItem('vision.watched'),
    localVision: Object.keys(localStorage)
      .filter((key) => key.startsWith('vision.'))
      .sort(),
  }));
}

const empty = { watched: null, localVision: [] as string[] };

const play = async (page: Page) => {
  const button = page.getByRole('button', { name: 'Play', exact: true });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await button.click();
};

const time = (page: Page) => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime);

/** Play far enough that the room would record progress, then pause so that write has been attempted. */
async function playThenPause(page: Page, after = 0) {
  await play(page);
  await expect.poll(() => time(page), { timeout: 15_000 }).toBeGreaterThan(after);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
}

test('a fresh viewer writes nothing until Allow, and withdraw removes it', async ({ page }) => {
  test.setTimeout(120_000);
  const share = await createShare();

  await page.goto(`/s/${share.token}`);
  await expect(page.getByLabel('Email address')).toBeVisible();
  expect(await viewerStorage(page)).toEqual(empty);

  await typeCode(page, await requestCode(page, share.invited));
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  expect(await viewerStorage(page)).toEqual(empty);

  await playThenPause(page, 1);
  expect(await viewerStorage(page)).toEqual(empty);

  const ask = page.getByRole('region', { name: 'Share how you watch?' });
  await ask.getByRole('button', { name: 'Allow', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Withdraw' })).toBeVisible();

  // Progress already recorded in memory must move further, or the tab has nothing new to store.
  const mark = await time(page);
  await playThenPause(page, mark);
  await expect.poll(async () => (await viewerStorage(page)).watched).not.toBeNull();
  expect((await viewerStorage(page)).localVision).toEqual([]);

  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
  await expect.poll(() => viewerStorage(page)).toEqual(empty);
});

test('No thanks removes what the tab and the browser were keeping', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    sessionStorage.setItem('vision.watched', '{"seed":{"ratio":1,"done":true}}');
    localStorage.setItem('vision.uploads', '{}');
  });
  const share = await createShare();
  await enterRoom(page, share.token, share.invited);
  await expect.poll(async () => (await viewerStorage(page)).watched).toContain('seed');
  expect((await viewerStorage(page)).localVision).toEqual(['vision.uploads']);

  await page.getByRole('button', { name: 'No, thanks' }).click();
  await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
  await expect.poll(() => viewerStorage(page)).toEqual(empty);
});
