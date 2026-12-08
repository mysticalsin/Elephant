import {
  visitorLabelFromLink,
  type ComposedPage,
  type PersonalizedLandingSpec,
} from '@vision/core';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { PersonalizedLanding } from '@/components/landings/PersonalizedLanding';
import { StudioLandingRenderer } from '@/components/landings/StudioLandingRenderer';
import { ApiError, api } from '@/lib/api';
import type { StudioLandingRecord } from '@/lib/lm-studio';
import '@/styles/landings.css';

interface PublicPersonalizedResponse {
  slug: string;
  spec: PersonalizedLandingSpec;
  page: ComposedPage;
}

type RouteState =
  | { kind: 'loading' }
  | { kind: 'studio'; data: StudioLandingRecord }
  | { kind: 'ready'; data: PublicPersonalizedResponse }
  | { kind: 'missing' }
  | { kind: 'error' };

const PUBLIC_SLUG_RE = /^[a-z0-9-]{3,80}$/;

function isValidSlug(raw: string): boolean {
  const slug = raw.trim().toLowerCase();
  return PUBLIC_SLUG_RE.test(slug) && !slug.includes('montu');
}

function isStudioLandingPayload(raw: unknown): raw is StudioLandingRecord {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.slug === 'string' &&
    typeof obj.headline === 'string' &&
    Array.isArray(obj.sections)
  );
}

/** Public view wrapper for published Studio Landing pages (`/p/:slug`). */
export function StudioLandingView({ landing }: { landing: StudioLandingRecord }) {
  useEffect(() => {
    const previous = document.title;
    document.title = `${landing.title} · Rain`;
    return () => {
      document.title = previous;
    };
  }, [landing.title]);

  return (
    <div className="vx-full-surface min-h-dvh w-full">
      <StudioLandingRenderer landing={landing} mode="public" />
    </div>
  );
}

/**
 * Public landing page route (`/p/:slug`). Opens with no sign-in.
 * Checks published Studio Landings (`/api/public/studio-landings/:slug`) first and seamlessly
 * falls back to personalized briefings (`/api/public/p/:slug`).
 */
export default function PersonalizedLandingRoute() {
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<RouteState>(() =>
    isValidSlug(slug) ? { kind: 'loading' } : { kind: 'missing' },
  );

  const retry = useCallback(() => {
    setAttempt((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const cleanSlug = slug.trim().toLowerCase();
    if (!isValidSlug(cleanSlug)) {
      setState({ kind: 'missing' });
      return;
    }

    const controller = new AbortController();
    setState({ kind: 'loading' });

    const encodedSlug = encodeURIComponent(cleanSlug);

    const load = async () => {
      // 1. Check published Studio Landings first
      try {
        const studioData = await api<StudioLandingRecord>(
          `/api/public/studio-landings/${encodedSlug}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (isStudioLandingPayload(studioData)) {
          setState({ kind: 'studio', data: studioData });
          return;
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        // On 404, 503 (unconfigured), or other fallback cases, proceed to check /api/public/p/:slug
        void err;
      }

      // 2. Fall back to legacy personalized briefing route (`/api/public/p/:slug`)
      try {
        const data = await api<PublicPersonalizedResponse>(
          `/api/public/p/${encodedSlug}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setState({ kind: 'ready', data });
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 404) {
          setState({ kind: 'missing' });
          return;
        }
        setState({ kind: 'error' });
      }
    };

    void load();

    return () => {
      controller.abort();
    };
  }, [attempt, slug]);

  if (state.kind === 'loading') {
    return (
      <main className="story-status">
        <p role="status">Loading</p>
      </main>
    );
  }

  if (state.kind === 'missing') {
    return (
      <main className="story-status">
        <h1>This page is not available.</h1>
        <p>This briefing link may be unpublished, removed, or mistyped.</p>
      </main>
    );
  }

  if (state.kind === 'error') {
    return (
      <main className="story-status" role="alert">
        <h1>Could not load this briefing.</h1>
        <p>Check your connection and try again.</p>
        <p>
          <button
            type="button"
            className="story-accept mt-4 rounded-full border border-current px-5 py-2.5 text-sm font-medium"
            onClick={retry}
          >
            Try again
          </button>
        </p>
      </main>
    );
  }

  if (state.kind === 'studio') {
    return <StudioLandingView landing={state.data} />;
  }

  const { data } = state;
  const encodedSlug = encodeURIComponent(data.slug);

  return (
    <PersonalizedLanding
      key={data.slug}
      spec={data.spec}
      slug={data.slug}
      mode="public"
      visitorLabel={visitorLabelFromLink(params.get('as'))}
      grantEndpoint={(videoId) =>
        `/api/public/p/${encodedSlug}/videos/${encodeURIComponent(videoId)}/playback-grant`
      }
      posterEndpoint={(videoId) =>
        `/api/public/p/${encodedSlug}/videos/${encodeURIComponent(videoId)}/poster`
      }
    />
  );
}
