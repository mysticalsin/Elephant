import { describe, expect, it } from 'vitest';
import { assembleProposal } from '../bids/assemble.js';
import {
  acceptLandingOpen,
  composePage,
  LANDING_TRACK_COOKIE,
  hasTrackingCookie,
  landingChoice,
  landingOpenEvent,
  localSampleSource,
  playableVideoSrc,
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
    expect(landingOpenEvent('Amaris', 'accepted', 22, 'Ada')).toEqual({
      customer: 'amaris',
      at: 22,
      label: 'Ada',
    });
    expect(
      acceptLandingOpen({ choice: 'refused', pageId: 'amaris', label: 'Ada', at: 22 }),
    ).toBeNull();
    expect(
      acceptLandingOpen({ choice: 'pending', pageId: 'amaris', label: 'Ada', at: 22 }),
    ).toBeNull();
    expect(
      acceptLandingOpen({ choice: 'accepted', pageId: 'amaris', label: 'Ada', at: 22 }),
    ).toEqual({
      pageId: 'amaris',
      label: 'Ada',
      at: 22,
    });
  });
});

describe('composePage', () => {
  it('serves Amaris and Montu from the local sample', () => {
    const amaris = composePage({ customer: 'Amaris', story: storySource(null) });
    const montu = composePage({ customer: 'Montu', story: storySource(null) });
    expect(amaris?.origin).toBe('local-sample');
    expect(amaris?.name).toBe('Amaris');
    expect(amaris?.headline).toBe('The film stays in the room.');
    expect(amaris?.sections.find((section) => section.kind === 'story')?.heading).toBe(
      'Customer films stay in the room',
    );
    expect(amaris?.videos[0]?.src).toBe('/landings/amaris.mp4');
    expect(montu?.name).toBe('Montu');
    expect(montu?.sections.find((section) => section.kind === 'story')?.heading).toBe(
      'The operations review, watched before the bid',
    );
    expect(montu?.videos[0]?.src).toBe('/landings/montu.mp4');
    expect(composePage({ customer: 'other', story: storySource(null) })).toBeNull();
  });

  it('puts a filled bid section on the same document and skips a null meeting and news source', () => {
    const page = composePage({
      customer: 'amaris',
      story: storySource(null),
      meeting: null,
      news: null,
      bid: assembleProposal({
        title: 'Harbour',
        company: 'mantu',
        fields: [
          { id: 'overview', label: 'Overview', status: 'filled', value: 'A warehouse film.' },
          { id: 'price', label: 'Pricing', status: 'empty', value: '' },
        ],
        media: [],
      }),
    });
    expect(page?.origin).toBe('local-sample');
    expect(page?.sections.find((section) => section.id === 'overview')?.body).toBe(
      'A warehouse film.',
    );
    expect(page?.sections.some((section) => section.id === 'price')).toBe(false);
    expect(page?.sections.some((section) => section.kind === 'meeting')).toBe(false);
    expect(page?.sections.some((section) => section.kind === 'news')).toBe(false);
    const connected = composePage({
      customer: 'amaris',
      story: storySource(null),
      meeting: { lines: () => null },
      news: { items: () => null },
    });
    expect(connected?.sections.some((section) => section.kind === 'meeting')).toBe(false);
    expect(connected?.sections.some((section) => section.kind === 'news')).toBe(false);
  });

  it('drops the customer name and a named video when the page is anonymized', () => {
    const page = composePage({
      customer: 'amaris',
      story: storySource(null),
      anonymized: true,
      videos: [
        {
          kind: 'asset',
          id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          title: 'Walkthrough',
          src: '/api/bids/01ARZ3NDEKTSV4RRFFQ69G5FAV/assets/01ARZ3NDEKTSV4RRFFQ69G5FB0',
        },
        { kind: 'library', id: '01ARZ3NDEKTSV4RRFFQ69G5FB1', title: 'Anonymised reel' },
        {
          kind: 'url',
          url: 'https://cdn.example/reel.mp4',
          title: 'External reel',
          anonymized: true,
        },
        { kind: 'url', url: 'https://cdn.example/named.mp4', title: 'Named external' },
      ],
      bid: assembleProposal({
        title: 'Harbour',
        company: 'mantu',
        fields: [
          {
            id: 'overview',
            label: 'Overview',
            status: 'filled',
            value: 'Amaris renewed the work.',
          },
          { id: 'scope', label: 'Scope', status: 'filled', value: 'One region.' },
          {
            id: 'client_claim',
            label: 'Client-specific claims',
            status: 'filled',
            value: 'A quiet claim.',
          },
        ],
        media: [],
      }),
    });
    expect(page?.name).toBe('');
    expect(page?.anonymized).toBe(true);
    expect(page?.lede).toBe('');
    expect(
      page?.sections.some((section) => /amaris/i.test(`${section.heading} ${section.body}`)),
    ).toBe(false);
    expect(page?.sections.some((section) => section.id === 'client_claim')).toBe(false);
    expect(page?.sections.find((section) => section.id === 'scope')?.body).toBe('One region.');
    expect(page?.videos.map((video) => video.kind).sort()).toEqual(['library', 'url']);
    expect(page?.videos.some((video) => video.title === 'Walkthrough')).toBe(false);
    expect(page?.videos.some((video) => video.src === '/landings/amaris.mp4')).toBe(false);
    expect(playableVideoSrc('javascript:alert(1)')).toBeNull();
    expect(playableVideoSrc('http://cdn.example/film.mp4')).toBeNull();
    expect(playableVideoSrc('https://user:pass@cdn.example/film.mp4')).toBeNull();
    expect(playableVideoSrc('https://cdn.example/film.mp4?token=secret')).toBeNull();
    expect(playableVideoSrc('https://cdn.example/chosen.mp4')).toBe(
      'https://cdn.example/chosen.mp4',
    );
    expect(playableVideoSrc('/landings/amaris.mp4')).toBe('/landings/amaris.mp4');
  });
});
