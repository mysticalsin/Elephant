import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Film, Globe, Sparkles } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api } from '@/lib/api';

interface SolutionSummary {
  industrySlug: string;
  industryLabel: string;
  useCaseSlug: string;
  useCaseLabel: string;
  path: string;
  headline: string;
  metaDescription: string;
  storyCount: number;
}

interface SolutionDetail {
  industryLabel: string;
  useCaseLabel: string;
  headline: string;
  metaDescription: string;
  stories: Array<{
    id: string;
    title: string;
    summary: string | null;
    durationSeconds: number | null;
    anonymized: boolean;
  }>;
  facts: Array<{ id: string; label: string; value: string; category: string }>;
  jsonLd: Record<string, unknown>;
}

interface FirmographicContext {
  matched: boolean;
  companyName: string | null;
  industry: string;
  persona: string;
  headline: string;
  subheadline: string;
  ctaLabel: string;
  recommendedLandingSlug: string | null;
}

/**
 * Programmatic SEO Proof Hub (#3) with live Dynamic Firmographic Edge Personalization (#2)
 * and Schema.org VideoObject JSON-LD injection.
 */
export default function SolutionsHubPage() {
  const { industry, useCase } = useParams();
  const [search] = useSearchParams();
  const domain = search.get('domain') ?? '';
  const company = search.get('company') ?? '';
  const isDetail = Boolean(industry && useCase);

  const personalization = useQuery({
    queryKey: ['public-gtm', 'personalize', domain, company, industry],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (domain) qs.set('domain', domain);
      if (company) qs.set('company', company);
      if (industry) qs.set('industry', industry);
      return api<{ context: FirmographicContext }>(`/api/public/gtm/personalize?${qs.toString()}`);
    },
  });

  const hubList = useQuery({
    queryKey: ['public-gtm', 'solutions'],
    enabled: !isDetail,
    queryFn: () => api<{ pages: SolutionSummary[] }>('/api/public/gtm/solutions'),
  });

  const detail = useQuery({
    queryKey: ['public-gtm', 'solution-detail', industry, useCase],
    enabled: isDetail,
    queryFn: () =>
      api<{ page: SolutionDetail }>(`/api/public/gtm/solutions/${industry}/${useCase}`),
  });

  // Inject valid Schema.org JSON-LD into <head> for search engines & AI answer engines.
  useEffect(() => {
    const ld = detail.data?.page.jsonLd;
    if (!ld) return;
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.dataset.elephantJsonLd = '1';
    script.textContent = JSON.stringify(ld);
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [detail.data]);

  const ctx = personalization.data?.context;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-6 py-12 space-y-10">
        <header className="rounded-3xl border border-border bg-card/80 p-8 shadow-sm space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            <Globe className="h-3.5 w-3.5" />
            Elephant Verified Proof Hub
            {ctx?.matched ? ` · Tailored for ${ctx.companyName ?? ctx.industry}` : ''}
          </div>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            {isDetail
              ? (detail.data?.page.headline ?? 'Customer Proof')
              : (ctx?.headline ?? 'Verified Customer Outcomes by Industry')}
          </h1>
          <p className="max-w-3xl text-base text-muted-foreground">
            {isDetail
              ? detail.data?.page.metaDescription
              : (ctx?.subheadline ??
                'Explore verified customer stories, measurable facts, and consent-first deal rooms organized by sector and use case.')}
          </p>
          {ctx?.recommendedLandingSlug && (
            <div className="pt-2">
              <Link
                to={`/p/${ctx.recommendedLandingSlug}`}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
              >
                <Sparkles className="h-4 w-4" />
                {ctx.ctaLabel}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          )}
        </header>

        {isDetail ? (
          detail.data?.page ? (
            <div className="grid gap-8 lg:grid-cols-[2fr,1fr]">
              <section className="space-y-4">
                <h2 className="text-lg font-semibold">Verified Customer Stories</h2>
                <div className="grid gap-4">
                  {detail.data.page.stories.map((story) => (
                    <article
                      key={story.id}
                      id={`story-${story.id}`}
                      className="rounded-2xl border border-border bg-card p-6 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="text-lg font-medium flex items-center gap-2">
                          <Film className="h-4 w-4 text-primary" />
                          {story.title}
                        </h3>
                        {story.durationSeconds ? (
                          <span className="text-xs text-muted-foreground">
                            {Math.max(1, Math.round(story.durationSeconds / 60))} min
                          </span>
                        ) : null}
                      </div>
                      {story.summary && (
                        <p className="text-sm text-muted-foreground">{story.summary}</p>
                      )}
                    </article>
                  ))}
                </div>
              </section>
              <aside className="space-y-4">
                <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
                  <h2 className="text-base font-semibold">Verified Benchmarks</h2>
                  {detail.data.page.facts.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Published facts appear here automatically.
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {detail.data.page.facts.map((fact) => (
                        <li key={fact.id} className="flex items-start gap-2 text-sm">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                          <div>
                            <div className="font-medium">{fact.label}</div>
                            <div className="text-muted-foreground line-clamp-2">{fact.value}</div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <Link
                  to="/solutions"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                >
                  ← All industry proof pages
                </Link>
              </aside>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Loading solution proof…</p>
          )
        ) : (
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(hubList.data?.pages ?? []).length === 0 ? (
              <div className="col-span-full rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
                Publish customer stories in the Library to automatically generate programmatic SEO
                solution pages here.
              </div>
            ) : (
              (hubList.data?.pages ?? []).map((page) => (
                <Link
                  key={page.path}
                  to={page.path}
                  className="group rounded-2xl border border-border bg-card p-6 transition hover:border-primary/50 hover:shadow-md flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="text-xs font-medium uppercase tracking-wide text-primary">
                      {page.industryLabel}
                    </div>
                    <h2 className="text-lg font-semibold group-hover:text-primary">
                      {page.useCaseLabel}
                    </h2>
                    <p className="text-sm text-muted-foreground line-clamp-3">
                      {page.metaDescription}
                    </p>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {page.storyCount} verified {page.storyCount === 1 ? 'story' : 'stories'}
                    </span>
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </div>
                </Link>
              ))
            )}
          </section>
        )}
      </div>
    </div>
  );
}
