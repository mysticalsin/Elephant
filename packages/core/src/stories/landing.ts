/**
 * Customer landing pages. Stories come from Spotlight Rev when a client is connected.
 * This environment has no Spotlight Rev client and no credentials. Pass a client in;
 * otherwise the local sample (Amaris and Montu) is used.
 */

export const LANDING_TRACK_COOKIE = 'vision_landing_track';
export const LANDING_REFUSAL_KEY = 'vision-landing-refused';
export const LANDING_TRACK_MAX_AGE = 60 * 60 * 24 * 180;

export type LandingChoice = 'pending' | 'accepted' | 'refused';
export type StoryOrigin = 'local-sample' | 'spotlight-rev';

export interface LandingVideo {
  src: string;
  title: string;
  poster?: string;
}

export interface LandingStory {
  id: string;
  title: string;
  summary: string;
  outcome: string;
}

export interface CustomerLanding {
  origin: StoryOrigin;
  slug: string;
  name: string;
  headline: string;
  lede: string;
  work: readonly string[];
  story: LandingStory;
  video: LandingVideo;
}

/** A success-story record as Spotlight Rev would return it. No host and no token live here. */
export interface SpotlightStory {
  id: string;
  title: string;
  summary: string;
  outcome: string;
  work: readonly string[];
  video: LandingVideo;
}

/**
 * The seam. A real client calls Spotlight Rev. Nothing in this repo constructs one,
 * because no credential was supplied.
 */
export interface SpotlightRevClient {
  successStories(customer: string): Promise<readonly SpotlightStory[]>;
}

export interface SuccessStorySource {
  readonly id: StoryOrigin;
  /** A page known without a request, null when the customer is absent, undefined when the source must be asked. */
  peek(customer: string): CustomerLanding | null | undefined;
  landing(customer: string): Promise<CustomerLanding | null>;
}

export interface LandingOpen {
  customer: string;
  at: number;
}

const NAMES: Readonly<Record<string, string>> = {
  amaris: 'Amaris',
  montu: 'Montu',
};

function customerKey(customer: string): string {
  return customer.trim().toLowerCase();
}

export function landingChoice(cookieHeader: string, refusal: string | null): LandingChoice {
  if (hasTrackingCookie(cookieHeader)) return 'accepted';
  if (refusal === 'refused') return 'refused';
  return 'pending';
}

export function hasTrackingCookie(cookieHeader: string): boolean {
  return cookieHeader.split(';').some((part) => {
    const [name, value] = part.trim().split('=');
    return name === LANDING_TRACK_COOKIE && typeof value === 'string' && value.length > 0;
  });
}

/** The document.cookie assignment for Accept. Secure only on https, so a plain local page can still store it. */
export function trackingCookieAssignment(secure: boolean): string {
  const base = `${LANDING_TRACK_COOKIE}=accepted; Path=/; SameSite=Lax; Max-Age=${LANDING_TRACK_MAX_AGE}`;
  return secure ? `${base}; Secure` : base;
}

/** An open is recorded only after Accept. Pending and Refuse produce nothing. */
export function landingOpenEvent(
  customer: string,
  choice: LandingChoice,
  at: number,
): LandingOpen | null {
  const slug = customerKey(customer);
  if (choice !== 'accepted' || slug === '') return null;
  return { customer: slug, at };
}

function videoOf(video: LandingVideo): LandingVideo {
  if (!video.poster) return { src: video.src, title: video.title };
  return { src: video.src, title: video.title, poster: video.poster };
}

function pageFromStory(
  origin: StoryOrigin,
  slug: string,
  story: SpotlightStory,
): CustomerLanding | null {
  if (story.video.src.trim() === '' || story.title.trim() === '') return null;
  const name = NAMES[slug] ?? slug;
  return {
    origin,
    slug,
    name,
    headline: story.title,
    lede: story.summary,
    work: story.work,
    story: {
      id: story.id,
      title: story.title,
      summary: story.summary,
      outcome: story.outcome,
    },
    video: videoOf(story.video),
  };
}

const AMARIS: CustomerLanding = {
  origin: 'local-sample',
  slug: 'amaris',
  name: 'Amaris',
  headline: 'The film stays in the room.',
  lede: 'Amaris teams were mailing finished explainers. The work put those films on a page the customer can open, with the file kept off the attachment.',
  work: [
    'A screening room for the Talk to Data explainer, with chapters and no download.',
    'Amaris stays off the customer list when a film names the firm itself.',
    'This page, so the account team can send the film before the meeting.',
  ],
  story: {
    id: 'amaris-room',
    title: 'Customer films stay in the room',
    summary:
      'The account team needed one place to show the work already done with Amaris, and a film the customer could watch without a file transfer.',
    outcome: 'They send this page. Who opened it is recorded only after the person accepts.',
  },
  video: {
    src: '/landings/amaris.mp4',
    poster: '/landings/amaris.jpg',
    title: 'Talk to Data, embedded for Amaris',
  },
};

const MONTU: CustomerLanding = {
  origin: 'local-sample',
  slug: 'montu',
  name: 'Montu',
  headline: 'Watch the operations review before the bid.',
  lede: 'Montu asked for the warehouse story in the room, not as a slide of a link. The film is on this page, next to the work already done.',
  work: [
    'A short operations film cut for the review.',
    'The written scope beside the film: one region, the delivery plan, the open questions.',
    'A page that stays readable on a phone in the corridor before the meeting.',
  ],
  story: {
    id: 'montu-review',
    title: 'The operations review, watched before the bid',
    summary:
      "Montu's operations lead wanted the film in hand before the proposal meeting. An attachment kept going missing in the thread.",
    outcome:
      'The review starts from the film on this page. The proposal that follows cites the page.',
  },
  video: {
    src: '/landings/montu.mp4',
    poster: '/landings/montu.jpg',
    title: 'Operations review, embedded for Montu',
  },
};

const LOCAL: Readonly<Record<string, CustomerLanding>> = {
  amaris: AMARIS,
  montu: MONTU,
};

export const localSampleSource: SuccessStorySource = {
  id: 'local-sample',
  peek(customer) {
    return LOCAL[customerKey(customer)] ?? null;
  },
  landing(customer) {
    return Promise.resolve(LOCAL[customerKey(customer)] ?? null);
  },
};

export function spotlightRevSource(client: SpotlightRevClient): SuccessStorySource {
  return {
    id: 'spotlight-rev',
    peek() {
      return undefined;
    },
    async landing(customer) {
      const slug = customerKey(customer);
      const stories = await client.successStories(slug);
      const first = stories.find(
        (story) => story.video.src.trim() !== '' && story.title.trim() !== '',
      );
      if (!first) return null;
      return pageFromStory('spotlight-rev', slug, first);
    },
  };
}

/** Spotlight Rev when a client is connected. The local Amaris and Montu sample otherwise. */
export function storySource(client: SpotlightRevClient | null): SuccessStorySource {
  return client ? spotlightRevSource(client) : localSampleSource;
}
