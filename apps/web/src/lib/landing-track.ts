import { trackingCookieAssignment, type LandingOpen } from '@vision/core';
import { api } from './api';

const OPENS_KEY = 'vision-landing-opens';

/** Records an open that the cookie gate has already allowed. This is not a cookie. */
export function rememberLandingOpen(event: LandingOpen): void {
  try {
    const prior = sessionStorage.getItem(OPENS_KEY);
    const rows: LandingOpen[] = prior ? (JSON.parse(prior) as LandingOpen[]) : [];
    rows.push(event);
    sessionStorage.setItem(OPENS_KEY, JSON.stringify(rows));
  } catch {
    /* A private window can refuse storage. The cookie is the consent record. */
  }
}

export function writeTrackingCookie(): void {
  document.cookie = trackingCookieAssignment(window.location.protocol === 'https:');
}

/**
 * Posts one open the cookie gate has already allowed. A missing label does not post.
 * A reload does not call this: the page posts from the Accept action only.
 */
export function postLandingOpen(event: LandingOpen): Promise<void> {
  if (!event.label) return Promise.resolve();
  return api<unknown>('/api/landing-opens', {
    method: 'POST',
    body: { pageId: event.customer, at: event.at, label: event.label },
  }).then(() => undefined);
}

export function readLandingOpens(): LandingOpen[] {
  try {
    const prior = sessionStorage.getItem(OPENS_KEY);
    return prior ? (JSON.parse(prior) as LandingOpen[]) : [];
  } catch {
    return [];
  }
}
