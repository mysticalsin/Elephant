/**
 * Headed full-app pass. Tests share one browser and one fresh database, in this order.
 * E2E-1 and E2E-2 are expected failures: the assertion is the behaviour we want, and test.fail()
 * marks the current product gap. When the product matches the assertion, the run fails until
 * the test.fail() line is removed.
 */
import { test } from '@playwright/test';
import { closeSession, openSession, type Session } from './helpers';
import {
  adminSettings,
  analyticsEmpty,
  analyticsSeeded,
  bidPipeline,
  knowledge,
  managerNav,
  memberRole,
  navigation,
  privacyErase,
  sharePlaybackRevoke,
  signInOut,
  signOutRoles,
  themes,
  videoUpload,
} from './journeys';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

let session: Session | undefined;

function current(): Session {
  if (!session) throw new Error('session was not opened');
  return session;
}

test.beforeAll(async ({ browser }, testInfo) => {
  const baseURL = testInfo.project.use.baseURL ?? 'https://localhost:8788';
  session = await openSession(browser, baseURL);
});

test.afterAll(async () => {
  if (session) await closeSession(session);
});

// Playwright requires this argument to be an object pattern.
// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, testInfo) => {
  if (!session || testInfo.status === testInfo.expectedStatus) return;
  const pages = [session.admin, session.manager, session.member, session.guest, session.forward];
  for (const [index, page] of pages.entries()) {
    if (!page) continue;
    await testInfo
      .attach(`page-${index}`, {
        body: await page.screenshot().catch(() => Buffer.from('')),
        contentType: 'image/png',
      })
      .catch(() => undefined);
  }
});

test('Sign in and sign out', async () => {
  await signInOut(current());
});

test('Navigation map', async () => {
  await navigation(current());
});

test('Analytics empty, ranges, filters, units, and error', async () => {
  await analyticsEmpty(current());
});

test('Video upload, review, and publish', async () => {
  await videoUpload(current());
});

test('Manager sign-in and navigation', async () => {
  await managerNav(current());
});

test('Member role, navigation, and sign-in', async () => {
  await memberRole(current(), () => {
    test.fail(
      true,
      'E2E-1: apps/web/src/router.tsx:18 staffPages() does not check the shares section. Remove test.fail() when a videos-only member no longer opens My screenings.',
    );
  });
});

test('Share, playback, and revoke', async () => {
  await sharePlaybackRevoke(current());
});

test('Analytics numbers against the seeded journey', async () => {
  await analyticsSeeded(current());
});

test('Knowledge upload, OCR, search, delete, and settings', async () => {
  await knowledge(current());
});

test('Bid pipeline company facts, generator, and send confirmation', async () => {
  await bidPipeline(current(), () => {
    test.fail(
      true,
      'E2E-2: apps/web/src/routes/bids.tsx:5 renders only the heading. Remove test.fail() when company facts, a generator, and send confirmation are on the page.',
    );
  });
});

test('Admin settings tabs', async () => {
  await adminSettings(current());
});

test('Privacy export and erase', async () => {
  await privacyErase(current());
});

test('Light and dark themes', async () => {
  await themes(current());
});

test('Manager and member sign out', async () => {
  await signOutRoles(current());
});
