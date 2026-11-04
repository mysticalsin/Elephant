import { expect, type PlaywrightWorkerArgs } from '@playwright/test';
import { readCode } from '../fixtures';

export interface ViewerEvent {
  videoId: string;
  type: 'open' | 'play' | 'progress' | 'complete';
  positionMs: number;
  watchedDeltaMs: number;
}

/** The common sequence of a viewer who opens a video, presses play and watches `watchedMs` of it. */
export const viewing = (videoId: string, watchedMs: number, finished = false): ViewerEvent[] => [
  { videoId, type: 'open', positionMs: 0, watchedDeltaMs: 0 },
  { videoId, type: 'play', positionMs: 0, watchedDeltaMs: 0 },
  { videoId, type: 'progress', positionMs: watchedMs, watchedDeltaMs: watchedMs },
  ...(finished
    ? [{ videoId, type: 'complete' as const, positionMs: watchedMs, watchedDeltaMs: 0 }]
    : []),
];

/**
 * A viewer's side of a screening through the public API (request a code, read it from the dev outbox, verify, post
 * events), for tests that need analytics before the viewer interface exists. `events` empty = verify only.
 */
export async function watchThroughApi(
  playwright: PlaywrightWorkerArgs['playwright'],
  baseURL: string,
  token: string,
  email: string,
  events: readonly ViewerEvent[],
): Promise<void> {
  const octet = () => 1 + Math.floor(Math.random() * 253);
  const viewer = await playwright.request.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: {
      'X-Vision-Request': '1',
      Origin: baseURL,
      'CF-Connecting-IP': `10.${octet()}.${octet()}.7`,
    },
  });
  const since = Date.now();
  const asked = await viewer.post(`/api/public/s/${token}/otp/request`, { data: { email } });
  expect(asked.status()).toBe(202);
  const code = await readCode(viewer, email, since);
  const verified = await viewer.post(`/api/public/s/${token}/otp/verify`, {
    data: { email, code },
  });
  expect(verified.ok(), await verified.text()).toBe(true);
  for (const event of events) {
    const res = await viewer.post(`/api/public/s/${token}/events`, { data: event });
    expect(res.status(), await res.text()).toBe(204);
  }
  await viewer.dispose();
}
