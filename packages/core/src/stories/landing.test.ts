import { describe, expect, it } from 'vitest';
import {
  LANDING_TRACK_COOKIE,
  hasTrackingCookie,
  landingChoice,
  landingOpenEvent,
  localSampleSource,
  storySource,
  trackingCookieAssignment,
  type SpotlightRevClient,
} from './landing.js';

describe('customer stories', () => {
  it('serves Amaris and Montu from the local sample when Spotlight Rev is not connected', async () => {
    const source = storySource(null);
    expect(source.id).toBe('local-sample');
    const amaris = await source.landing('amaris');
    const montu = await source.landing('Montu');
    expect(amaris?.name).toBe('Amaris');
    expect(amaris?.story.title).toBe('Customer films stay in the room');
    expect(amaris?.video.src).toBe('/landings/amaris.mp4');
    expect(montu?.name).toBe('Montu');
    expect(montu?.story.title).toBe('The operations review, watched before the bid');
    expect(montu?.video.src).toBe('/landings/montu.mp4');
    expect(amaris?.origin).toBe('local-sample');
    expect(await source.landing('other')).toBeNull();
  });

  it('uses Spotlight Rev stories when a client is connected', async () => {
    const client: SpotlightRevClient = {
      successStories: (customer) => {
        expect(customer).toBe('amaris');
        return Promise.resolve([
          {
            id: 'rev-1',
            title: 'From Spotlight Rev',
            summary: 'Pulled from the connected source.',
            outcome: 'The page shows this story.',
            work: ['The engagement Spotlight Rev returned.'],
            video: { src: '/from-spotlight.mp4', title: 'Spotlight film' },
          },
        ]);
      },
    };
    const source = storySource(client);
    expect(source.id).toBe('spotlight-rev');
    expect(source.peek('amaris')).toBeUndefined();
    const landing = await source.landing('amaris');
    expect(landing?.origin).toBe('spotlight-rev');
    expect(landing?.name).toBe('Amaris');
    expect(landing?.story.title).toBe('From Spotlight Rev');
    expect(landing?.video.src).toBe('/from-spotlight.mp4');
    expect(landing?.headline).not.toBe(localSampleSource.peek('amaris')?.headline);
  });
});

describe('landing cookie gate', () => {
  it('stays pending until a choice, and tracks only after Accept', () => {
    expect(landingChoice('', null)).toBe('pending');
    expect(landingOpenEvent('amaris', 'pending', 10)).toBeNull();
    expect(landingChoice('', 'refused')).toBe('refused');
    expect(landingOpenEvent('amaris', 'refused', 10)).toBeNull();
    expect(hasTrackingCookie('')).toBe(false);

    const assignment = trackingCookieAssignment(false);
    expect(assignment.startsWith(`${LANDING_TRACK_COOKIE}=accepted`)).toBe(true);
    expect(assignment).not.toContain('Secure');
    expect(trackingCookieAssignment(true)).toContain('Secure');

    const stored = `${LANDING_TRACK_COOKIE}=accepted`;
    expect(hasTrackingCookie(stored)).toBe(true);
    expect(landingChoice(stored, 'refused')).toBe('accepted');
    expect(landingOpenEvent('Amaris', 'accepted', 22)).toEqual({ customer: 'amaris', at: 22 });
  });
});
