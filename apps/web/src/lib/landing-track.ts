import { trackingCookieAssignment, type LandingOpen } from '@vision/core';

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

export function readLandingOpens(): LandingOpen[] {
  try {
    const prior = sessionStorage.getItem(OPENS_KEY);
    return prior ? (JSON.parse(prior) as LandingOpen[]) : [];
  } catch {
    return [];
  }
}
