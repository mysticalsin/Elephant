import { useEffect, useState } from 'react';
import {
  LANDING_REFUSAL_KEY,
  landingChoice,
  landingOpenEvent,
  storySource,
  type CustomerLanding as LandingModel,
  type LandingChoice,
  type LandingOpen,
  type SuccessStorySource,
} from '@vision/core';
import { rememberLandingOpen, writeTrackingCookie } from '@/lib/landing-track';

const defaultSource = storySource(null);

type Ready = { status: 'ready'; landing: LandingModel };
type LoadState = Ready | { status: 'loading' } | { status: 'missing' } | { status: 'error' };

function fromPeek(source: SuccessStorySource, slug: string): LoadState {
  const known = source.peek(slug);
  if (known === undefined) return { status: 'loading' };
  if (known === null) return { status: 'missing' };
  return { status: 'ready', landing: known };
}

function readChoice(): LandingChoice {
  try {
    return landingChoice(document.cookie, localStorage.getItem(LANDING_REFUSAL_KEY));
  } catch {
    return landingChoice(document.cookie, null);
  }
}

function CookieNotice({ onAccept, onRefuse }: { onAccept: () => void; onRefuse: () => void }) {
  return (
    <div
      className="story-cookie"
      role="dialog"
      aria-labelledby="landing-cookie-title"
      aria-describedby="landing-cookie-body"
      aria-modal="false"
    >
      <h2 id="landing-cookie-title">Accept tracking?</h2>
      <p id="landing-cookie-body">
        This page can record that you opened it. That happens only if you accept. Refuse, and no
        tracking cookie is stored.
      </p>
      <div className="story-cookie-actions">
        <button type="button" className="story-refuse" onClick={onRefuse}>
          Refuse
        </button>
        <button type="button" className="story-accept" onClick={onAccept}>
          Accept
        </button>
      </div>
    </div>
  );
}

function StoryPage({
  landing,
  choice,
  onAccept,
  onRefuse,
}: {
  landing: LandingModel;
  choice: LandingChoice;
  onAccept: () => void;
  onRefuse: () => void;
}) {
  const note =
    landing.origin === 'spotlight-rev'
      ? 'Stories on this page were pulled from Spotlight Rev.'
      : 'These stories are a local sample. Spotlight Rev is not connected, so nothing was pulled from it.';
  return (
    <div
      className="story-page"
      data-customer={landing.slug}
      data-choice={choice}
      data-tracked={choice === 'accepted' ? 'on' : 'off'}
    >
      <a className="story-skip" href="#story">
        Skip to the story
      </a>
      <header className="story-bar">
        <div className="story-wrap story-bar-inner">
          <p className="story-mark">{landing.name}</p>
          <p className="story-prepared">Prepared with Vision</p>
        </div>
      </header>
      <main id="story">
        <section className="story-wrap story-hero">
          <div>
            <p className="story-kicker">Work with {landing.name}</p>
            <h1 className="story-title">{landing.headline}</h1>
            <p className="story-lede">{landing.lede}</p>
          </div>
          <figure className="story-film">
            <video
              controls
              playsInline
              preload="metadata"
              poster={landing.video.poster}
              src={landing.video.src}
              aria-label={landing.video.title}
            />
            <figcaption>{landing.video.title}</figcaption>
          </figure>
        </section>
        <section className="story-wrap story-section" aria-labelledby="work-heading">
          <h2 id="work-heading">Work with {landing.name}</h2>
          <ol className="story-work">
            {landing.work.map((item, index) => (
              <li key={item}>
                <span className="story-index">{String(index + 1).padStart(2, '0')}</span>
                <p>{item}</p>
              </li>
            ))}
          </ol>
        </section>
        <section className="story-wrap story-section" aria-labelledby="story-heading">
          <p className="story-kicker">Success story</p>
          <h2 id="story-heading">{landing.story.title}</h2>
          <p className="story-summary">{landing.story.summary}</p>
          <p className="story-outcome">{landing.story.outcome}</p>
        </section>
        <p className="story-wrap story-note">{note}</p>
      </main>
      {choice === 'pending' ? <CookieNotice onAccept={onAccept} onRefuse={onRefuse} /> : null}
    </div>
  );
}

/** A branded page for one customer: the work, one success story, and an embedded film. */
export function CustomerLanding({
  slug,
  source = defaultSource,
  onTrack = rememberLandingOpen,
}: {
  slug: string;
  source?: SuccessStorySource;
  onTrack?: (event: LandingOpen) => void;
}) {
  const [state, setState] = useState<LoadState>(() => fromPeek(source, slug));
  const [choice, setChoice] = useState<LandingChoice>(readChoice);

  useEffect(() => {
    const known = source.peek(slug);
    if (known !== undefined) {
      setState(known ? { status: 'ready', landing: known } : { status: 'missing' });
      return;
    }
    let live = true;
    setState({ status: 'loading' });
    source.landing(slug).then(
      (landing) => {
        if (!live) return;
        setState(landing ? { status: 'ready', landing } : { status: 'missing' });
      },
      () => {
        if (live) setState({ status: 'error' });
      },
    );
    return () => {
      live = false;
    };
  }, [slug, source]);

  useEffect(() => {
    if (state.status !== 'ready') return;
    const previous = document.title;
    document.title = `${state.landing.name} · Vision`;
    return () => {
      document.title = previous;
    };
  }, [state]);

  useEffect(() => {
    const event = landingOpenEvent(slug, choice, Date.now());
    if (!event) return;
    onTrack(event);
  }, [slug, choice, onTrack]);

  const accept = () => {
    writeTrackingCookie();
    try {
      localStorage.removeItem(LANDING_REFUSAL_KEY);
    } catch {
      /* ignore */
    }
    setChoice('accepted');
  };

  const refuse = () => {
    try {
      localStorage.setItem(LANDING_REFUSAL_KEY, 'refused');
    } catch {
      /* ignore */
    }
    setChoice('refused');
  };

  if (state.status === 'loading') {
    return (
      <p className="story-status" role="status">
        Loading
      </p>
    );
  }
  if (state.status === 'missing') {
    return (
      <main className="story-status">
        <h1>This page is not available.</h1>
      </main>
    );
  }
  if (state.status === 'error') {
    return (
      <main className="story-status">
        <h1>Stories could not be loaded.</h1>
      </main>
    );
  }
  return <StoryPage landing={state.landing} choice={choice} onAccept={accept} onRefuse={refuse} />;
}
